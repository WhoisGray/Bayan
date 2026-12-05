# React migration contract

The main and caption windows each mount one React root. The native backend owns capture and inference; the main webview owns the current transcript and playback state. A separate caption webview receives snapshots over Tauri events.

`packages/transcript-utils` defines transcript, segment and word types, including original text, timing and join flags. `store.ts` retains the shared session, settings, playback and commands; refs expose `.value`, and mutable settings/audio objects are observed through the external-store subscription. Components call `useStoreRevision()` before reading shared state. They do not maintain a second transcript. `view.value` selects the current route. Localization uses `t`, `formatNumber`, `statusMessage` and `stateLabel` from `i18n.ts`.

The shell starts the native event adapter in an effect and stops it in cleanup. Async registrations must release their listener if cleanup happens before registration completes. Components that own listeners, timers or observers clean them up on unmount. Native errors remain visible through the existing status and notice fields. Actions invoke only existing commands. React views are lazy-loaded and shared components preserve their existing props.
