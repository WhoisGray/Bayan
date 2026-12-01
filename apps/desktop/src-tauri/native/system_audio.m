#import <ScreenCaptureKit/ScreenCaptureKit.h>
#import <CoreMedia/CoreMedia.h>

// Stream ownership stays on lifecycle. The sample callback and Rust reader share the condition.
API_AVAILABLE(macos(13.0))
@interface AudioCapture : NSObject <SCStreamOutput, SCStreamDelegate> {
    dispatch_queue_t lifecycle;
    SCStream *stream;
    BOOL closed, running;
    NSCondition *condition;
    NSMutableData *pcm;
    NSString *failure;
}
- (void)start;
- (void)close;
- (NSInteger)readSamples:(float *)out capacity:(NSUInteger)capacity error:(char *)error errorSize:(NSUInteger)size;
@end

@implementation AudioCapture
- (instancetype)init {
    if ((self = [super init])) {
        lifecycle = dispatch_queue_create("sttban.capture", DISPATCH_QUEUE_SERIAL);
        condition = [NSCondition new];
        pcm = [NSMutableData new];
    }
    return self;
}

- (void)report:(NSString *)message {
    [condition lock];
    if (!failure) failure = [message copy] ?: @"System audio capture failed";
    [condition signal];
    [condition unlock];
}

- (void)stopStream {
    SCStream *active = stream;
    stream = nil;
    running = NO;
    [active stopCaptureWithCompletionHandler:nil];
}

- (void)start {
    [SCShareableContent getShareableContentExcludingDesktopWindows:YES onScreenWindowsOnly:YES completionHandler:^(SCShareableContent *content, NSError *error) {
        dispatch_async(self->lifecycle, ^{
            if (self->closed) return;
            if (!content.displays.count) {
                [self report:error.localizedDescription ?: @"Allow Screen & System Audio Recording for SttBan in System Settings."];
                return;
            }
            SCContentFilter *filter = [[SCContentFilter alloc] initWithDisplay:content.displays.firstObject excludingWindows:@[]];
            SCStreamConfiguration *config = [SCStreamConfiguration new];
            config.capturesAudio = YES;
            config.excludesCurrentProcessAudio = YES;
            config.sampleRate = 16000;
            config.channelCount = 1;
            config.width = 2;
            config.height = 2;
            self->stream = [[SCStream alloc] initWithFilter:filter configuration:config delegate:self];
            NSError *attachError = nil;
            if (![self->stream addStreamOutput:self type:SCStreamOutputTypeAudio sampleHandlerQueue:dispatch_queue_create("sttban.audio", DISPATCH_QUEUE_SERIAL) error:&attachError]) {
                self->stream = nil;
                [self report:attachError.localizedDescription];
                return;
            }
            [self->stream startCaptureWithCompletionHandler:^(NSError *startError) {
                dispatch_async(self->lifecycle, ^{
                    if (startError) {
                        self->stream = nil;
                        [self report:startError.localizedDescription];
                    } else {
                        self->running = YES;
                        if (self->closed) [self stopStream];
                    }
                });
            }];
        });
    }];
}

- (void)close {
    dispatch_async(lifecycle, ^{
        self->closed = YES;
        if (self->running) [self stopStream];
    });
}

- (void)stream:(SCStream *)stream didStopWithError:(NSError *)error {
    [self report:error.localizedDescription];
}

- (void)stream:(SCStream *)stream didOutputSampleBuffer:(CMSampleBufferRef)sample ofType:(SCStreamOutputType)type {
    if (type != SCStreamOutputTypeAudio || !CMSampleBufferDataIsReady(sample)) return;
    const AudioStreamBasicDescription *fmt = CMAudioFormatDescriptionGetStreamBasicDescription(CMSampleBufferGetFormatDescription(sample));
    if (!fmt || fmt->mFormatID != kAudioFormatLinearPCM || !(fmt->mFormatFlags & kAudioFormatFlagIsFloat)
        || fmt->mBitsPerChannel != 32 || fmt->mChannelsPerFrame != 1 || fmt->mSampleRate != 16000) {
        [self report:@"Unexpected system audio format"];
        return;
    }
    AudioBufferList list;
    CMBlockBufferRef block = NULL;
    OSStatus result = CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(sample, NULL, &list, sizeof(list), NULL, NULL, 0, &block);
    if (result != noErr) { [self report:@"Cannot read the system audio buffer"]; return; }
    if (list.mNumberBuffers && list.mBuffers[0].mDataByteSize) {
        AudioBuffer buf = list.mBuffers[0];
        [condition lock];
        if (!failure) {
            if (pcm.length + buf.mDataByteSize > 4 * 16000 * sizeof(float)) failure = @"System audio processing fell behind";
            else [pcm appendBytes:buf.mData length:buf.mDataByteSize];
        }
        [condition signal];
        [condition unlock];
    }
    if (block) CFRelease(block);
}

- (NSInteger)readSamples:(float *)out capacity:(NSUInteger)capacity error:(char *)error errorSize:(NSUInteger)size {
    [condition lock];
    if (!failure && !pcm.length) [condition waitUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.1]];
    NSInteger count = MIN(capacity, pcm.length / sizeof(float));
    if (failure) {
        snprintf(error, size, "%s", failure.UTF8String);
        count = -1;
    } else if (count > 0) {
        NSRange range = NSMakeRange(0, count * sizeof(float));
        [pcm getBytes:out range:range];
        [pcm replaceBytesInRange:range withBytes:NULL length:0];
    }
    [condition unlock];
    return count;
}
@end

void *sttban_capture_open(void) {
    @autoreleasepool {
        if (@available(macOS 13.0, *)) {
            AudioCapture *capture = [AudioCapture new];
            [capture start];
            return (__bridge_retained void *)capture;
        }
        return NULL;
    }
}

intptr_t sttban_capture_read(void *capture, float *out, size_t capacity, char *error, size_t size) {
    @autoreleasepool {
        if (@available(macOS 13.0, *)) {
            return [(__bridge AudioCapture *)capture readSamples:out capacity:capacity error:error errorSize:size];
        }
        return -1;
    }
}

void sttban_capture_close(void *capture) {
    @autoreleasepool {
        if (@available(macOS 13.0, *)) {
            AudioCapture *session = (__bridge_transfer AudioCapture *)capture;
            [session close];
        }
    }
}
