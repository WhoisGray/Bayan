# Decisions

- 2026-11-30: The user replaced Electron with Tauri 2. Keep audio processing and inference in Rust, with bounded worker queues and narrow Tauri commands. This avoids a separate inference process but also removes process-level crash isolation; validate model and media inputs and document residual risk.
- Treat installer size, memory and startup numbers as targets, not measured results. Do not claim hardware acceleration without measurements.
- Preserve raw transcript text, upstream word timing and join flags; normalization and user edits are separate representations.
