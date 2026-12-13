// Clipboard snapshot, Command-V and the Accessibility check for system-wide dictation.
#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>

bool bayan_accessibility_trusted(bool prompt) {
    @autoreleasepool {
        return AXIsProcessTrustedWithOptions((__bridge CFDictionaryRef)@{(__bridge NSString *)kAXTrustedCheckOptionPrompt: @(prompt)});
    }
}

// Returns a retained copy of every clipboard item in every format; release it with bayan_clipboard_restore.
void *bayan_clipboard_save(void) {
    @autoreleasepool {
        NSMutableArray<NSPasteboardItem *> *items = [NSMutableArray array];
        for (NSPasteboardItem *item in NSPasteboard.generalPasteboard.pasteboardItems) {
            NSPasteboardItem *copy = [NSPasteboardItem new];
            for (NSPasteboardType type in item.types) {
                NSData *data = [item dataForType:type];
                if (data) [copy setData:data forType:type];
            }
            [items addObject:copy];
        }
        return (void *)CFBridgingRetain(items);
    }
}

// Returns the clipboard's change count, or -1 when the text could not be set.
long bayan_clipboard_set(const char *bytes, size_t length, bool temporary) {
    @autoreleasepool {
        NSString *text = [[NSString alloc] initWithBytes:bytes length:length encoding:NSUTF8StringEncoding];
        if (!text) return -1;
        NSPasteboard *board = NSPasteboard.generalPasteboard;
        [board clearContents];
        if (![board setString:text forType:NSPasteboardTypeString]) return -1;
        // Asks clipboard managers not to record text that is about to be replaced.
        if (temporary) [board setData:[NSData data] forType:@"org.nspasteboard.TransientType"];
        return board.changeCount;
    }
}

// Puts the snapshot back only if nothing else changed the clipboard, and always releases it.
void bayan_clipboard_restore(void *saved, long expected, bool write) {
    @autoreleasepool {
        NSArray *items = CFBridgingRelease(saved);
        NSPasteboard *board = NSPasteboard.generalPasteboard;
        if (!write || board.changeCount != expected) return;
        [board clearContents];
        if (items.count) [board writeObjects:items];
    }
}

bool bayan_modifiers_down(void) {
    CGEventFlags held = kCGEventFlagMaskCommand | kCGEventFlagMaskShift | kCGEventFlagMaskControl | kCGEventFlagMaskAlternate;
    return (CGEventSourceFlagsState(kCGEventSourceStateHIDSystemState) & held) != 0;
}

bool bayan_paste(void) {
    const CGKeyCode v = 9; // kVK_ANSI_V: a key position, so it also works on a Persian layout.
    CGEventSourceRef source = CGEventSourceCreate(kCGEventSourceStatePrivate);
    CGEventRef down = CGEventCreateKeyboardEvent(source, v, true), up = CGEventCreateKeyboardEvent(source, v, false);
    bool ok = down && up;
    if (ok) {
        CGEventSetFlags(down, kCGEventFlagMaskCommand);
        CGEventSetFlags(up, kCGEventFlagMaskCommand);
        CGEventPost(kCGHIDEventTap, down);
        CGEventPost(kCGHIDEventTap, up);
    }
    if (down) CFRelease(down);
    if (up) CFRelease(up);
    if (source) CFRelease(source);
    return ok;
}
