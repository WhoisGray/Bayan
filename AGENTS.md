# Project instructions

Read PROGRESS.md, TASKS.md and docs/ARCHITECTURE.md before resuming. Record meaningful progress and verification. Preserve GPL licensing and the pinned upstream attribution. Never mark untested inference, packages, security or performance as complete. Do not publish releases without explicit authorization.

For graphify use the installed skill; see session instructions for the `/graphify` trigger.

## Rules for every task
- Read PROGRESS.md, TASKS.md and docs/ARCHITECTURE.md before coding.
- First give me a short plan and wait for my OK.
- Work on a new branch feat/<name>. Small commits. Do not push, tag or release.
- Keep GPL-3.0-or-later. Every new dependency and model must be GPL-compatible;
  record it in docs/LICENSE_AUDIT.md.
- Every new Tauri command must call authorize_command. Do not loosen the CSP:
  the webview makes no network requests; all network goes through Rust.
- Validate and bound every input (sizes, lengths, timeouts).
- All UI text in both Persian and English in i18n.ts; RTL must work.
- Add tests. Run `npm test`, `npm run build` and `cargo test --locked` for each
  touched crate.
- Update PROGRESS.md and TASKS.md honestly: what was tested, what was not.