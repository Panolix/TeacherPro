# TeacherPro v2.16.5

Follow-up hardening and polish release after v2.16.4.

## Fixed

- **Accessibility:** Settings and AI Lesson Draft dialogs now trap keyboard focus, focus the dialog on open, and restore focus to the trigger on close.
- **Knowledge-base picker:** tree rows keep their component identity across re-renders, so expanding folders no longer drops keyboard focus.
- **AI reliability:** duplicate request IDs are rejected instead of overwriting cancellation state; benchmark runs reserve the busy slot atomically; reranker removal no longer races with a concurrent ensure/download; hardware probes (`nvidia-smi`, `system_profiler`, `sysctl`) have hard timeouts and are pre-warmed on a background thread so the UI cannot freeze indefinitely.
- **OCR:** scanned PDFs are rendered in 10-page batches with cancellation checks and cleanup between batches, avoiding large temporary disk usage spikes.
- **Draft prompts:** English and German lesson-draft prompts now give the model equivalent instructions (opening/reflection arc, 5–8 phases, structure-only output).
- **Verification:** capability checker now covers dynamic/namespace fs-plugin imports and all capability files.

## Notes

- Windows installers are not code-signed, so SmartScreen may show an unknown-publisher warning. Download only from this repository's Releases page and verify the asset's SHA-256 hash against `SHA256SUMS.txt`.
