//! Types text into the focused input while the user speaks. Where that is not possible, pastes it through the
//! clipboard at the end and gives the old clipboard back.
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
    /// The application or window with the keyboard. None where it cannot be known, so nothing is typed live.
    fn target(&self) -> Option<i64>;
    fn type_text(&mut self, text: &str) -> Result<(), String>;
    fn settle(&self) { thread::sleep(PASTE_SETTLE) }
    /// Must leave the clipboard alone when something else changed it after `set_text`.
    fn restore(&mut self, saved: Self::Saved);
}

/// Types each piece into the application that was in front at the start. After the first piece that cannot be
/// typed there, everything is kept in `rest`, so no text lands in another application or out of order.
pub struct Typist { target: Option<i64>, pub typed: bool, pub rest: String }
impl Typist {
    pub fn new<D: Desktop>(desktop: &D) -> Self {
        Self { target: if desktop.can_paste() { desktop.target() } else { None }, typed: false, rest: String::new() }
    }
    pub fn stop(&mut self) { self.target = None; }
    /// `join` continues the previous word.
    pub fn add<D: Desktop>(&mut self, desktop: &mut D, text: &str, join: bool) {
        let space = if join || !(self.typed || !self.rest.is_empty()) { "" } else { " " };
        // A line break could submit a form, and a tab could move to another field.
        let text = format!("{space}{}", text.replace(['\n', '\t'], " "));
        if self.target.is_some() && desktop.target() == self.target && desktop.type_text(&text).is_ok() { self.typed = true; return; }
        self.stop();
        self.rest.push_str(&text);
    }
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
        fn bayan_front_app() -> i32;
        fn bayan_type(bytes: *const c_char, length: usize) -> bool;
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
        fn target(&self) -> Option<i64> { Some(unsafe { bayan_front_app() }).filter(|id| *id > 0).map(i64::from) }
        fn type_text(&mut self, text: &str) -> Result<(), String> {
            if unsafe { bayan_type(text.as_ptr().cast(), text.len()) } { Ok(()) } else { Err("Could not type the text".into()) }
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
        #[cfg(target_os = "windows")]
        fn target(&self) -> Option<i64> {
            #[link(name = "user32")]
            extern "system" { fn GetForegroundWindow() -> isize; }
            Some(unsafe { GetForegroundWindow() } as i64).filter(|window| *window != 0)
        }
        // shortcut: Linux still inserts everything at the end, read _NET_ACTIVE_WINDOW on X11 to type live there.
        #[cfg(not(target_os = "windows"))]
        fn target(&self) -> Option<i64> { None }
        fn type_text(&mut self, text: &str) -> Result<(), String> {
            let mut keyboard = Enigo::new(&Settings::default()).map_err(|e| e.to_string())?;
            // Keys still held from the shortcut would turn the text into other shortcuts.
            for key in [Key::Shift, Key::Alt, Key::Meta, Key::Control] { keyboard.key(key, Release).map_err(|e| e.to_string())?; }
            keyboard.text(text).map_err(|e| e.to_string())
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

    struct Fake { clipboard: String, trusted: bool, save_fails: bool, set_fails: usize, paste_fails: bool, copied_meanwhile: Option<&'static str>, pasted: Vec<String>, ours: String, front: Option<i64>, written: String }
    fn fake() -> Fake { Fake { clipboard: "old".into(), trusted: true, save_fails: false, set_fails: 0, paste_fails: false, copied_meanwhile: None, pasted: vec![], ours: String::new(), front: Some(1), written: String::new() } }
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
        fn target(&self) -> Option<i64> { self.front }
        fn type_text(&mut self, text: &str) -> Result<(), String> { self.written.push_str(text); Ok(()) }
        fn settle(&self) {}
        fn restore(&mut self, saved: String) { if self.clipboard == self.ours { self.clipboard = saved; } }
    }

    #[test]
    fn types_each_piece_until_the_target_changes() {
        let mut desktop = fake();
        let mut typist = Typist::new(&desktop);
        for (text, join) in [("Hello,\nthis", false), ("is live.", false), ("ly", true)] { typist.add(&mut desktop, text, join); }
        assert_eq!((desktop.written.as_str(), typist.rest.as_str(), typist.typed), ("Hello, this is live.ly", "", true));
        desktop.front = Some(2);
        typist.add(&mut desktop, "private", false);
        // Coming back does not resume, because the kept part would be missing from the middle.
        desktop.front = Some(1);
        typist.add(&mut desktop, "words", false);
        assert_eq!((desktop.written.as_str(), typist.rest.trim()), ("Hello, this is live.ly", "private words"));
    }

    #[test]
    fn keeps_everything_when_it_cannot_type_live() {
        for desktop in [Fake { trusted: false, ..fake() }, Fake { front: None, ..fake() }] {
            let mut desktop = desktop;
            let mut typist = Typist::new(&desktop);
            for text in ["one", "two"] { typist.add(&mut desktop, text, false); }
            assert_eq!((desktop.written.as_str(), typist.rest.as_str(), typist.typed), ("", "one two", false));
        }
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
    fn real_typing_into_the_focused_input() {
        let mut system = System::default();
        let mut typist = Typist::new(&system);
        for text in ["سلام، این یک آزمایش است.", "Bayan types while you speak, 👩‍👩‍👧 too."] { typist.add(&mut system, text, false); }
        assert!(typist.typed && typist.rest.is_empty(), "the test runner needs the Accessibility permission");
    }

    /// Pastes into whichever input has focus, so it only runs on request with a test document in front.
    #[cfg(target_os = "macos")]
    #[test]
    #[ignore]
    fn real_paste_into_the_focused_input() {
        let mut system = System::default();
        assert!(system.can_paste(), "the test runner needs the Accessibility permission");
        assert_eq!(insert(&mut system, "سلام Bayan dictation", true), Ok(Outcome::Pasted));
    }
}
