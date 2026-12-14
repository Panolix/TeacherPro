# TeacherPro v2.14.7

A maintenance release built from the post-v2.14.6 audit: backend model selection and deletion are hardened, PDF embedding no longer blocks chat retrieval for the whole document, document recents and calendar reordering are made consistent, and modal/polling/drag lifecycles clean up properly.

## Fixed

- **CUDA pack selection:** the optional CUDA engine pack is only attempted when the detected GPU vendor is NVIDIA, so AMD/Intel machines fall through to their bundled engine instead of trying a CUDA backend.
- **Linux hardware detection:** Intel Arc/discrete GPUs are no longer misclassified as unified-memory iGPUs, and Linux RAM is rounded to the nearest GiB so a nominal 16 GB machine keeps 16 GB model tiers.
- **Model downloads & deletion:** cancelling during the MTP draft-model step now reports `cancelled` instead of `failed`. Deleting a model, its legacy files, or the CUDA pack runs engine shutdown and multi-gigabyte file removal on the blocking pool rather than the UI thread.
- **Structured AI drafts:** JSON-schema drafts explicitly disable reasoning/thinking for thinking-capable models so the token budget is not spent before the grammar-constrained JSON.
- **Embedding throughput:** PDF chunks are embedded in batches of 32, releasing the global embedder lock between batches so chat RAG queries can interleave. Nested embedder/reranker lock acquisition is flattened.
- **Calendar reordering:** lesson files are checked, read, mutated, and written inside the serialized document write queue, preventing an in-flight autosave from being overwritten with stale content.
- **Recents:** stored `tp-recents` are validated as an array of well-formed entries; renaming a mindmap remaps its recent entries; renaming or moving Materials files no longer mutates unrelated mindmap recents.
- **Dialogs & polling:** Draft Generator re-seeds topic, grade, and knowledge-base scope when reopened and closes on Escape; Subject DB event listeners clean up safely on fast unmount; Settings download/pack polling timers are cleaned up on close, tab change, and unmount and resume active jobs on reopen.
- **Drag cleanup:** sidebar and calendar mouse drags remove floating ghost elements and document listeners on window blur and unmount.
- **Polish:** localized citation page labels (`p.` / `S.`), accessible month navigation labels, Escape/ARIA handling and localized overflow text for the custom table dialog, shared context-menu clamping, no duplicate context-menu divider, and removal of leading UTF-8 BOMs.

## Changed

- Added regression coverage for CUDA vendor gating, Linux Intel/RAM detection, MTP cancellation status, structured thinking controls, recents validation/remapping, and calendar reorder serialization.

## Notes

- No database schema changes; existing vaults remain compatible.
- Existing downloaded models and engine packs do not need to be reinstalled.

## Downloads

- **Windows:** `.msi` or `.exe` installer
