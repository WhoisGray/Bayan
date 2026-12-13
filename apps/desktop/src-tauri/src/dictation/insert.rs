//! Puts text into the focused input through the clipboard, then gives the old clipboard back.
use std::{thread, time::Duration};

/// How long the target application gets to read the clipboard after the paste keystroke.
const PASTE_SETTLE: Duration = Duration::from_millis(500);

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Outcome { Pasted, Copied }

pub trait Desktop {
    type Saved;
    /// False when the system would ignore a simulated keystroke.
    fn can_paste(&self) -> bool;
    fn save(&mut self) -> Result<Self::Saved, String>;
    /// `temporary` text will be replaced again shortly.
    fn set_text(&mut self, text: &str, temporary: bool) -> Result<(), String>;
    fn paste(&mut self) -> Result<(), String>;
    fn settle(&self) { thread::sleep(PASTE_SETTLE) }
    /// Must leave the clipboard alone when something else changed it after `set_text`.
    fn restore(&mut self, saved: Self::Saved);
}

/// The text is either pasted with the old clipboard restored, or left in the clipboard.
pub fn insert<D: Desktop>(desktop: &mut D, text: &str, allow_paste: bool) -> Result<Outcome, String> {
    if allow_paste && desktop.can_paste() {
        if let Ok(saved) = desktop.save() {
            if desktop.set_text(text, true).is_ok() && desktop.paste().is_ok() {
                desktop.settle();
                desktop.restore(saved);
                return Ok(Outcome::Pasted);
            }
        }
    }
    desktop.set_text(text, false).map(|()| Outcome::Copied)
}

#[cfg(target_os = "macos")]
mod system {
    use std::{ffi::{c_char, c_long, c_void}, thread, time::{Duration, Instant}};

    extern "C" {
        fn bayan_accessibility_trusted(prompt: bool) -> bool;
        fn bayan_clipboard_save() -> *mut c_void;
        fn bayan_clipboard_set(bytes: *const c_char, length: usize, temporary: bool) -> c_long;
        fn bayan_clipboard_restore(saved: *mut c_void, expected: c_long, write: bool);
        fn bayan_modifiers_down() -> bool;
        fn bayan_paste() -> bool;
    }

    pub fn accessibility(prompt: bool) -> bool { unsafe { bayan_accessibility_trusted(prompt) } }

    /// Owned clipboard copy. Dropping it without a restore frees it.
    pub struct Saved(*mut c_void);
    impl Drop for Saved { fn drop(&mut self) { if !self.0.is_null() { unsafe { bayan_clipboard_restore(self.0, 0, false) } } } }

    #[derive(Default)]
    pub struct System { change: c_long }
    impl super::Desktop for System {
        type Saved = Saved;
        fn can_paste(&self) -> bool { accessibility(false) }
        fn save(&mut self) -> Result<Saved, String> { Ok(Saved(unsafe { bayan_clipboard_save() })) }
        fn set_text(&mut self, text: &str, temporary: bool) -> Result<(), String> {
            self.change = unsafe { bayan_clipboard_set(text.as_ptr().cast(), text.len(), temporary) };
            if self.change < 0 { Err("Could not write to the clipboard".into()) } else { Ok(()) }
        }
        fn paste(&mut self) -> Result<(), String> {
            // Keys still held from the shortcut would turn Command-V into another shortcut.
            let deadline = Instant::now() + Duration::from_secs(2);
            while unsafe { bayan_modifiers_down() } {
                if Instant::now() >= deadline { return Err("The shortcut keys are still held".into()); }
                thread::sleep(Duration::from_millis(15));
            }
            if unsafe { bayan_paste() } { Ok(()) } else { Err("Could not send the paste keystroke".into()) }
        }
        fn restore(&mut self, mut saved: Saved) {
            let items = std::mem::replace(&mut saved.0, std::ptr::null_mut());
            unsafe { bayan_clipboard_restore(items, self.change, true) }
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod system {
    use arboard::{Clipboard, Error, ImageData};
    use enigo::{Direction::{Click, Press, Release}, Enigo, Key, Keyboard, Settings};
    use std::path::PathBuf;

    pub fn accessibility(_prompt: bool) -> bool { true }

    pub enum Saved { Files(Vec<PathBuf>), Image(ImageData<'static>), Html(String, Option<String>), Text(String), Empty }

    /// Kept for the life of the app: on Linux the clipboard is served by the program that set it.
    #[derive(Default)]
    pub struct System { clipboard: Option<Clipboard>, text: String }
    impl System {
        fn clipboard(&mut self) -> Result<&mut Clipboard, String> {
            if self.clipboard.is_none() { self.clipboard = Some(Clipboard::new().map_err(|e| e.to_string())?); }
            self.clipboard.as_mut().ok_or_else(|| "Clipboard unavailable".into())
        }
    }
    fn found<T>(result: Result<T, Error>) -> Result<Option<T>, String> {
        match result {
            Ok(value) => Ok(Some(value)),
            Err(Error::ContentNotAvailable) => Ok(None),
            Err(error) => Err(error.to_string()),
        }
    }
    impl super::Desktop for System {
        type Saved = Saved;
        fn can_paste(&self) -> bool { !crate::dictation::wayland() }
        // shortcut: formats other than these four are lost, use the native clipboard APIs if that matters.
        fn save(&mut self) -> Result<Saved, String> {
            let clipboard = self.clipboard()?;
            if let Some(files) = found(clipboard.get().file_list())?.filter(|files| !files.is_empty()) { return Ok(Saved::Files(files)); }
            let text = found(clipboard.get_text())?;
            if let Some(html) = found(clipboard.get().html())? { return Ok(Saved::Html(html, text)); }
            if let Some(text) = text { return Ok(Saved::Text(text)); }
            Ok(found(clipboard.get_image())?.map_or(Saved::Empty, Saved::Image))
        }
        fn set_text(&mut self, text: &str, _temporary: bool) -> Result<(), String> {
            self.text = text.into();
            self.clipboard()?.set_text(text).map_err(|e| e.to_string())
        }
        fn paste(&mut self) -> Result<(), String> {
            let mut keyboard = Enigo::new(&Settings::default()).map_err(|e| e.to_string())?;
            // Keys still held from the shortcut would turn Ctrl+V into another shortcut.
            for key in [Key::Shift, Key::Alt, Key::Meta, Key::Control] { keyboard.key(key, Release).map_err(|e| e.to_string())?; }
            #[cfg(target_os = "windows")]
            let v = Key::Other(0x56); // VK_V: independent of the active keyboard layout.
            #[cfg(not(target_os = "windows"))]
            let v = Key::Unicode('v');
            keyboard.key(Key::Control, Press).map_err(|e| e.to_string())?;
            let pressed = keyboard.key(v, Click);
            // Always released, so a failure cannot leave Ctrl held down.
            let released = keyboard.key(Key::Control, Release);
            pressed.and(released).map_err(|e| e.to_string())
        }
        fn restore(&mut self, saved: Saved) {
            let text = std::mem::take(&mut self.text);
            let Ok(clipboard) = self.clipboard() else { return };
            if clipboard.get_text().ok().as_deref() != Some(text.as_str()) { return; }
            let _ = match saved {
                Saved::Files(files) => clipboard.set().file_list(&files),
                Saved::Image(image) => clipboard.set_image(image),
                Saved::Html(html, alternative) => clipboard.set().html(html, alternative),
                Saved::Text(text) => clipboard.set_text(text),
                Saved::Empty => clipboard.clear(),
            };
        }
    }
}
pub use system::{accessibility, System};

#[cfg(test)]
mod tests {
    use super::*;

    struct Fake { clipboard: String, trusted: bool, save_fails: bool, set_fails: usize, paste_fails: bool, copied_meanwhile: Option<&'static str>, pasted: Vec<String>, ours: String }
    fn fake() -> Fake { Fake { clipboard: "old".into(), trusted: true, save_fails: false, set_fails: 0, paste_fails: false, copied_meanwhile: None, pasted: vec![], ours: String::new() } }
    impl Desktop for Fake {
        type Saved = String;
        fn can_paste(&self) -> bool { self.trusted }
        fn save(&mut self) -> Result<String, String> { if self.save_fails { Err("busy".into()) } else { Ok(self.clipboard.clone()) } }
        fn set_text(&mut self, text: &str, _temporary: bool) -> Result<(), String> {
            if self.set_fails > 0 { self.set_fails -= 1; return Err("busy".into()); }
            self.clipboard = text.into(); self.ours = text.into(); Ok(())
        }
        fn paste(&mut self) -> Result<(), String> {
            if self.paste_fails { return Err("no".into()); }
            self.pasted.push(self.clipboard.clone());
            if let Some(text) = self.copied_meanwhile { self.clipboard = text.into(); }
            Ok(())
        }
        fn settle(&self) {}
        fn restore(&mut self, saved: String) { if self.clipboard == self.ours { self.clipboard = saved; } }
    }

    #[test]
    fn pastes_and_restores_the_clipboard() {
        let mut desktop = fake();
        assert_eq!(insert(&mut desktop, "new", true), Ok(Outcome::Pasted));
        assert_eq!((desktop.pasted, desktop.clipboard.as_str()), (vec!["new".to_string()], "old"));
    }

    #[test]
    fn leaves_the_text_in_the_clipboard_when_it_cannot_paste() {
        for (desktop, allowed) in [(Fake { trusted: false, ..fake() }, true), (Fake { paste_fails: true, ..fake() }, true),
            (Fake { save_fails: true, ..fake() }, true), (Fake { set_fails: 1, ..fake() }, true), (fake(), false)] {
            let mut desktop = desktop;
            assert_eq!(insert(&mut desktop, "new", allowed), Ok(Outcome::Copied));
            assert_eq!(desktop.clipboard, "new");
            assert!(desktop.pasted.is_empty());
        }
        assert!(insert(&mut Fake { set_fails: 2, ..fake() }, "new", true).is_err());
    }

    #[test]
    fn keeps_what_the_user_copied_in_the_meantime() {
        let mut desktop = Fake { copied_meanwhile: Some("theirs"), ..fake() };
        assert_eq!(insert(&mut desktop, "new", true), Ok(Outcome::Pasted));
        assert_eq!(desktop.clipboard, "theirs");
    }

    /// Replaces the real clipboard for a moment, so it only runs on request.
    #[cfg(target_os = "macos")]
    #[test]
    #[ignore]
    fn real_clipboard_round_trip() {
        let read = || String::from_utf8(std::process::Command::new("pbpaste").env("LC_ALL", "en_US.UTF-8").output().unwrap().stdout).unwrap();
        let mut system = System::default();
        let original = system.save().unwrap();
        let mut seen = Vec::new();
        for copied_meanwhile in [false, true] {
            system.set_text("پیشین", false).unwrap();
            let saved = system.save().unwrap();
            system.set_text("dictated", true).unwrap();
            seen.push(read());
            if copied_meanwhile { System::default().set_text("copied by the user", false).unwrap(); }
            system.restore(saved);
            seen.push(read());
        }
        system.set_text("last", false).unwrap();
        // Checked only now, so a failure cannot lose the real clipboard.
        system.restore(original);
        assert_eq!(seen, ["dictated", "پیشین", "dictated", "copied by the user"]);
    }

    /// Types into whichever input has focus, so it only runs on request with a test document in front.
    #[cfg(target_os = "macos")]
    #[test]
    #[ignore]
    fn real_paste_into_the_focused_input() {
        let mut system = System::default();
        assert!(system.can_paste(), "the test runner needs the Accessibility permission");
        assert_eq!(insert(&mut system, "سلام Bayan dictation", true), Ok(Outcome::Pasted));
    }
}
