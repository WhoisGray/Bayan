//! Pure, in-memory consent decisions for a future integration.
//!
//! This module performs no I/O, persists no preference, and does not guard the
//! low-level `HistoryStore` API. The host must authenticate user actions, apply
//! these decisions at every relevant boundary, and separately solve safe opening.

/// Storage is disabled unless the host receives an explicit enable action.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub enum StorageConsent {
    #[default]
    Disabled,
    Enabled,
}

impl StorageConsent {
    /// Changes the in-memory decision only; disabling does not delete history.
    pub fn set_enabled(&mut self, enabled: bool) {
        *self = if enabled {
            Self::Enabled
        } else {
            Self::Disabled
        };
    }

    pub fn permits_new_storage(self) -> bool {
        self == Self::Enabled
    }
}

/// A separate user action; storage consent is not deletion consent.
/// This value is not proof of consent and does not enforce single use.
/// The cutoff is a caller-supplied Unix timestamp in milliseconds. Records with
/// unknown creation times and records at the cutoff are retained by the store.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RetentionRequest {
    cutoff_ms: i64,
}

impl RetentionRequest {
    /// Call only in response to a distinct, explicitly confirmed user action.
    pub fn confirmed(cutoff_ms: i64) -> Self {
        Self { cutoff_ms }
    }

    pub fn cutoff_ms(self) -> i64 {
        self.cutoff_ms
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn storage_defaults_off_and_can_be_disabled_again() {
        let mut consent = StorageConsent::default();
        assert!(!consent.permits_new_storage());
        consent.set_enabled(true);
        assert!(consent.permits_new_storage());
        consent.set_enabled(false);
        assert!(!consent.permits_new_storage());
    }

    #[test]
    fn retention_is_separate_and_preserves_exact_cutoff() {
        let mut consent = StorageConsent::default();
        consent.set_enabled(true);
        // An enabled storage preference does not create a retention request.
        let request: Option<RetentionRequest> = None;
        assert!(request.is_none());
        consent.set_enabled(false);
        // A separately confirmed request is possible even with storage disabled.
        let request = RetentionRequest::confirmed(i64::MIN);
        assert!(!consent.permits_new_storage());
        assert_eq!(request.cutoff_ms(), i64::MIN);
        assert_eq!(RetentionRequest::confirmed(i64::MAX).cutoff_ms(), i64::MAX);
    }
}
