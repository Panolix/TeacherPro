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
Chat models are downloaded on demand from their pinned official/community
Hugging Face repositories and remain under their respective licenses. The
models in the in-app catalog are permissively licensed: Qwen3.5, Qwen3.8,
Qwen4, Gemma 4, Ministral 3, GPT-OSS 20B and SmolLM2 are Apache-2.0 (Gemma 4
uses the Apache-2.0 Gemma 4 license at
<https://ai.google.dev/gemma/docs/gemma_4_license>). No model weights are
bundled in this repository or in the installers.

## Engines & Libraries

### RapidAI PP-OCRv6 and ONNX Runtime

The desktop release includes the unmodified small text detector and medium
multilingual recognizer from [RapidAI/RapidOCR v3.10.0](https://www.modelscope.cn/models/RapidAI/RapidOCR),
based on [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR). Both weights
are published under Apache-2.0. Copyright belongs to the respective RapidOCR
and PaddleOCR contributors. Exact download URLs and SHA-256 digests are in
`resources/rapidocr/models.json`. The build fetches these weights; the app
does not fetch them at runtime. The installers include `RapidOCR-LICENSE.txt`
and `PaddleOCR-LICENSE.txt` in `resources/licenses/`.

TeacherPro implements the inference pipeline in Rust and uses the ONNX Runtime
already used by fastembed. The Python RapidOCR package is not bundled.
[Microsoft ONNX Runtime 1.31.0](https://github.com/microsoft/onnxruntime/tree/v1.31.0)
is MIT-licensed; `onnxruntime-LICENSE` and `onnxruntime-ThirdPartyNotices.txt`
are included alongside the component licenses. The Rust wrappers are listed in
`THIRD_PARTY_NOTICES.txt`.

### PDFium

TeacherPro ships [PDFium](https://pdfium.googlesource.com/pdfium/) build
8216 (BSD-style license) through the `pdfium-render` Rust bindings. The
unmodified native library and accompanying `BUILD_LICENSES` notices come from
the [pypdfium2 5.16.0 distributions](https://pypi.org/project/pypdfium2/5.16.0/).
The application does not require or ship the Python package. Build inputs and
SHA-256 digests for both archives and extracted binaries are recorded in
`src-tauri/resources/pdfium/builds.json`. The full upstream license collection
is included as `resources/pdfium/LICENSES.txt`.

### OCR language data and optional system tools

`resources/tessdata/` contains unmodified `deu.traineddata` and `eng.traineddata`
from [Tesseract tessdata_fast](https://github.com/tesseract-ocr/tessdata_fast/tree/87416418657359cb625c412a48b6e1d6d41c29bd),
licensed under Apache-2.0. The upstream `LICENSE` accompanies the files.
SHA-256 for this revision:

- `deu.traineddata`: `19d219bbb6672c869d20a9636c6816a81eb9a71796cb93ebe0cb1530e2cdb22d`
- `eng.traineddata`: `7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2`

TeacherPro invokes separately installed [Tesseract](https://github.com/tesseract-ocr/tesseract)
and [Poppler](https://poppler.freedesktop.org/) utilities for OCR. Their executables
and native dependencies are not distributed in the installers.

### llama.cpp / llama-server
- License: MIT — <https://github.com/ggml-org/llama.cpp/blob/master/LICENSE>
- Pinned build: `b13368` in `scripts/engine-config.json`.
- Distribution: pinned prebuilt binaries are fetched by CI
  (`npm run fetch:engines`) and bundled as app resources; no separate install.
- Optional Windows CUDA engine pack: the in-app engine installer downloads the
  llama.cpp CUDA 12.4 build and its `cudart` archive from the ggml-org release;
  those archives include NVIDIA CUDA runtime redistributables governed by the
  NVIDIA CUDA Toolkit EULA.
- License text bundled with the app: `resources/licenses/llama.cpp-LICENSE.txt`.

### Bundled fonts
- 12 font families (Inter, Lato, Nunito, Lexend, Atkinson Hyperlegible,
  Merriweather, Lora, Playfair Display, EB Garamond, Caveat, Patrick Hand,
  Shadows Into Light) are licensed under the SIL Open Font License 1.1.
- The full OFL 1.1 text with the per-family copyright notices is in
  `src/assets/fonts/LICENSE.txt` (also bundled as
  `resources/licenses/fonts-LICENSE.txt`).

### React Flow (`@xyflow/react`)
- License: MIT — <https://github.com/xyflow/xyflow/blob/main/LICENSE>
- Attribution is kept here rather than rendered as an inline canvas watermark in
  the offline desktop mindmap view.

### Rust / JavaScript dependencies
All Rust crates and npm packages are pinned in `src-tauri/Cargo.lock` and
`package-lock.json`. Their license metadata and license texts are collected by
`scripts/generate_third_party_notices.py` into `THIRD_PARTY_NOTICES.txt`
(regenerate after dependency updates) and bundled as
`resources/licenses/THIRD_PARTY_NOTICES.txt`.

## Bundled license files

The installer places these documents under `<install dir>\resources\licenses\`:
`LICENSE`, `NOTICE`, `COMMERCIAL.md`, `CLA.md`, `THIRD_PARTY_LICENSES.md`,
`THIRD_PARTY_NOTICES.txt`, `fonts-LICENSE.txt`, and `llama.cpp-LICENSE.txt`.
