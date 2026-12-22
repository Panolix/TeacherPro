# Third-Party Components & Licenses

TeacherPro itself is licensed under CC BY-NC-SA 4.0 (see `LICENSE`). The following
third-party components are used at runtime or are downloaded on demand.

## Models

### IBM Granite Embedding 311M Multilingual R2 (embedding model)
- Copyright © IBM
- License: Apache License 2.0 — <https://www.apache.org/licenses/LICENSE-2.0>
- Model page: <https://huggingface.co/ibm-granite/granite-embedding-311m-multilingual-r2>
- Note: the model's tokenizer is derived from the Gemma 3 tokenizer and is
  subject to the [Gemma Terms of Use](https://ai.google.dev/gemma/terms).
- Distribution: downloaded at runtime (`onnx/model_quint8_avx2.onnx` +
  tokenizer files) into the app data directory; not bundled in this repository.

### BAAI BGE-M3 (optional knowledge-base embedding model)
- Copyright © BAAI
- License: MIT — <https://github.com/FlagOpen/FlagEmbedding/blob/master/LICENSE>
- Model page: <https://huggingface.co/BAAI/bge-m3>
- ONNX build used: <https://huggingface.co/Xenova/bge-m3> (`onnx/model_int8.onnx`
  + tokenizer/config files), downloaded at runtime into the app data directory;
  not bundled in this repository.

### Qwen3-Embedding 0.6B (optional knowledge-base embedding model)
- Copyright © Alibaba Group
- License: Apache License 2.0 — <https://www.apache.org/licenses/LICENSE-2.0>
- Model page: <https://huggingface.co/Qwen/Qwen3-Embedding-0.6B>
- GGUF build used: <https://huggingface.co/Qwen/Qwen3-Embedding-0.6B-GGUF>
  (`Qwen3-Embedding-0.6B-Q8_0.gguf` + `tokenizer.json`), downloaded at runtime
  into the app data directory; not bundled in this repository.

### BAAI BGE Reranker v2 M3 (optional RAG reranker)
- Copyright © BAAI
- License: Apache License 2.0 — <https://www.apache.org/licenses/LICENSE-2.0>
- ONNX build: <https://huggingface.co/onnx-community/bge-reranker-v2-m3-ONNX>
- Distribution: optionally downloaded at runtime (`onnx/model_int8.onnx` +
  tokenizer files) into the app data directory when Enhanced RAG Reranker is
  enabled; not bundled in this repository.

### Chat / draft model GGUFs
Chat models are downloaded on demand from their official/community Hugging Face
repositories and remain under their respective licenses (e.g. Apache 2.0 for
Qwen, Gemma Terms for Gemma, Mistral Research/Commercial terms for Ministral).
The in-app model catalog lists each model with its source.

## Engines & Libraries

### llama.cpp / llama-server
- License: MIT — <https://github.com/ggml-org/llama.cpp/blob/master/LICENSE>
- Pinned build: `b12977` (`v1.1.1`) in `scripts/engine-config.json`.
- Distribution: pinned prebuilt binaries are fetched by CI
  (`npm run fetch:engines`) and bundled as app resources; no separate install.
- License text bundled with the app: `resources/licenses/llama.cpp-LICENSE.txt`.

### Bundled fonts
- 12 font families (Inter, Lato, Nunito, Lexend, Atkinson Hyperlegible,
  Merriweather, Lora, Playfair Display, EB Garamond, Caveat, Patrick Hand,
  Shadows Into Light) are licensed under the SIL Open Font License 1.1.
- See `src/assets/fonts/LICENSE.txt` (also bundled as
  `resources/licenses/fonts-LICENSE.txt`).

### Rust / JavaScript dependencies
All Rust crates and npm packages are pinned in `src-tauri/Cargo.lock` and
`package-lock.json`. Their licenses are listed in their respective package
metadata.

## Bundled license files

The installer places these documents under `<install dir>\resources\licenses\`:
`LICENSE`, `NOTICE`, `COMMERCIAL.md`, `CLA.md`, `THIRD_PARTY_LICENSES.md`,
`fonts-LICENSE.txt`, and `llama.cpp-LICENSE.txt`.
