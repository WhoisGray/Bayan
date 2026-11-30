// Audio-only ScreenCaptureKit stream in a child of the signed app. stdout carries mono f32 PCM.
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#import <CoreMedia/CoreMedia.h>
#import <unistd.h>

static void fail(NSString *message) {
    fprintf(stderr, "%s\n", message.UTF8String);
    exit(1);
}

API_AVAILABLE(macos(13.0))
@interface AudioOutput : NSObject <SCStreamOutput, SCStreamDelegate>
@end

@implementation AudioOutput
- (void)stream:(SCStream *)stream didStopWithError:(NSError *)error { fail(error.localizedDescription); }
- (void)stream:(SCStream *)stream didOutputSampleBuffer:(CMSampleBufferRef)sample ofType:(SCStreamOutputType)type {
    if (type != SCStreamOutputTypeAudio || !CMSampleBufferDataIsReady(sample)) return;
    const AudioStreamBasicDescription *fmt = CMAudioFormatDescriptionGetStreamBasicDescription(CMSampleBufferGetFormatDescription(sample));
    if (!fmt || fmt->mFormatID != kAudioFormatLinearPCM || !(fmt->mFormatFlags & kAudioFormatFlagIsFloat)
        || fmt->mBitsPerChannel != 32 || fmt->mChannelsPerFrame != 1 || fmt->mSampleRate != 16000)
        fail(@"Unexpected system audio format");
    AudioBufferList list;
    CMBlockBufferRef block = NULL;
    OSStatus result = CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(sample, NULL, &list, sizeof(list), NULL, NULL, 0, &block);
    if (result != noErr) fail(@"Cannot read the system audio buffer");
    if (list.mNumberBuffers && list.mBuffers[0].mDataByteSize) {
        AudioBuffer b = list.mBuffers[0];
        if (fwrite(b.mData, 1, b.mDataByteSize, stdout) != b.mDataByteSize) exit(1);
    }
    if (block) CFRelease(block);
}
@end

int sttban_capture_output(void) {
    @autoreleasepool {
        if (@available(macOS 13.0, *)) {
            static SCStream *stream;
            static AudioOutput *output;
            // The pipe closes if the parent exits while capture is waiting for permission or audio.
            dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
                char unused;
                while (read(STDIN_FILENO, &unused, 1) > 0) {}
                _exit(0);
            });
            setvbuf(stdout, NULL, _IONBF, 0);
            [SCShareableContent getShareableContentExcludingDesktopWindows:YES onScreenWindowsOnly:YES completionHandler:^(SCShareableContent *content, NSError *error) {
                if (!content.displays.count) fail(error.localizedDescription ?: @"Allow Screen & System Audio Recording for SttBan in System Settings.");
                SCContentFilter *filter = [[SCContentFilter alloc] initWithDisplay:content.displays.firstObject excludingWindows:@[]];
                SCStreamConfiguration *config = [SCStreamConfiguration new];
                config.capturesAudio = YES;
                config.excludesCurrentProcessAudio = YES;
                config.sampleRate = 16000;
                config.channelCount = 1;
                config.width = 2;
                config.height = 2;
                output = [AudioOutput new];
                stream = [[SCStream alloc] initWithFilter:filter configuration:config delegate:output];
                NSError *attachError = nil;
                if (![stream addStreamOutput:output type:SCStreamOutputTypeAudio sampleHandlerQueue:dispatch_queue_create("sttban.audio", DISPATCH_QUEUE_SERIAL) error:&attachError]) fail(attachError.localizedDescription);
                [stream startCaptureWithCompletionHandler:^(NSError *e) { if (e) fail(e.localizedDescription); }];
            }];
            [[NSRunLoop mainRunLoop] run];
        } else { fail(@"System audio captions require macOS 13 or later."); }
        return 0;
    }
}
