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

// The process whose window has the keyboard, or 0 when it is unknown.
int bayan_front_app(void) {
    @autoreleasepool { return NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier; }
}

// Types text as keystrokes that carry the characters themselves, so the keyboard layout does not matter.
bool bayan_type(const char *bytes, size_t length) {
    @autoreleasepool {
        NSString *text = [[NSString alloc] initWithBytes:bytes length:length encoding:NSUTF8StringEncoding];
        if (!text) return false;
        CGEventSourceRef source = CGEventSourceCreate(kCGEventSourceStatePrivate);
        bool ok = true;
        for (NSUInteger start = 0, end; ok && start < text.length; start = end) {
            // One event carries at most 20 UTF-16 units; a letter and its marks stay together.
            end = MIN(start + 20, text.length);
            if (end < text.length) {
                NSUInteger whole = [text rangeOfComposedCharacterSequenceAtIndex:end].location;
                if (whole > start) end = whole;
            }
            unichar part[20];
            [text getCharacters:part range:NSMakeRange(start, end - start)];
            CGEventRef down = CGEventCreateKeyboardEvent(source, 0, true), up = CGEventCreateKeyboardEvent(source, 0, false);
            ok = down && up;
            if (ok) {
                CGEventKeyboardSetUnicodeString(down, end - start, part);
                CGEventKeyboardSetUnicodeString(up, end - start, part);
                // The shortcut may still be held, which would turn the text into other shortcuts.
                CGEventSetFlags(down, 0);
                CGEventSetFlags(up, 0);
                CGEventPost(kCGHIDEventTap, down);
                CGEventPost(kCGHIDEventTap, up);
                usleep(4000);
            }
            if (down) CFRelease(down);
            if (up) CFRelease(up);
        }
        if (source) CFRelease(source);
        return ok;
    }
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
