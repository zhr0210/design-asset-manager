# AI Service

This folder holds the Python workers that the packaged application starts itself.
There is no HTTP service: each worker reads requests from standard input and
answers on standard output.

- `tools/local_ocr_worker.py`: local text recognition (RapidOCR).
- `tools/managed_vision_worker.py` and `tools/retrieval_worker.py`: workers of the
  older managed vision and retrieval runtimes.
- `tools/retrieval_probe/`: public images that check a retrieval model before use.
- `tests/`: unit tests that need only the Python standard library.

`electron.vite.config.ts` copies these workers into the build, and
`scripts/build-identity.mjs` includes them in the build identity.

## Rules

- Load local files only. A missing model must fail; it must not start a download.
- Keep standard output for protocol messages. Do not print paths, recognised text or image content to logs.

## Tests

```bash
npm run test-python-unittest
```

The FastAPI service with CLIP, WD tagger, Florence, RAM and Qwen-VL tagging was
removed in December 2026. See [ADR 0501](../docs/adr/0501-remove-retired-runtime-code.md).
