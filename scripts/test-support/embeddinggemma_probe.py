"""Isolated image/text evaluation only. Never registered as a DAM worker."""
import base64
import contextlib
import io
import json
import math
from pathlib import Path
import socket
import sys
import threading
import time

PROMPT = "task: search result | query: "


def load_image_text(factory, root):
    model = factory(
        root, device="cpu", local_files_only=True, trust_remote_code=False,
        config_kwargs={"audio_config": None}, model_kwargs={"use_safetensors": True, "torch_dtype": "float32"},
    )
    parts = list(model.modules())
    encoders = [m for m in parts if type(m).__name__ == "EmbeddingGemma2Model"]
    if (len(encoders) != 1 or encoders[0].config.audio_config is not None
            or encoders[0].config.vision_config is None
            or any("audio" in type(module).__name__.lower() for module in parts)
            or model.prompts.get("SearchQuery") != PROMPT or model.default_prompt_name):
        raise ValueError("wrong encoder")
    return model


def checked(values):
    row = [float(x) for x in values]
    if (len(row) != 768 or not all(math.isfinite(x) for x in row)
            or abs(math.sqrt(sum(x*x for x in row)) - 1) > 0.002):
        raise ValueError("invalid embedding")
    return row


def embed_text(model, tokenizer, text):
    if not isinstance(text, str) or not text.strip() or len(text) > 4096:
        raise ValueError("invalid query")
    ids = tokenizer(PROMPT + text, add_special_tokens=True, truncation=False)["input_ids"]
    if len(ids) > 8192:
        raise ValueError("query too long")
    return checked(model.encode(text, prompt_name="SearchQuery", normalize_embeddings=True, show_progress_bar=False))


def embed_rgb(model, image):
    if getattr(image, "mode", None) != "RGB":
        raise ValueError("RGB required")
    return checked(model.encode({"image": image}, normalize_embeddings=True, show_progress_bar=False))


def blocked(*args, **kwargs):
    raise RuntimeError("offline evaluation")


def main():
    socket.socket.connect = socket.socket.connect_ex = socket.create_connection = blocked
    import psutil
    import torch
    from importlib.metadata import version
    from packaging.version import Version
    from PIL import Image, ImageOps
    from sentence_transformers import SentenceTransformer
    from transformers import AutoTokenizer
    if Version(version("sentence_transformers")) < Version("6.1.0"):
        raise ValueError("unsupported runtime")
    torch.set_num_threads(2)
    process = psutil.Process()
    root = str(Path(sys.argv[1]).resolve(strict=True))

    def metrics():
        stat = process.memory_info()
        peak = max(stat.rss, getattr(stat, "peak_wset", 0))
        if sys.platform != "win32":
            import resource
            high = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
            peak = max(peak, high * (1 if sys.platform == "darwin" else 1024))
        return {"rssBytes": stat.rss, "peakRamBytes": peak}

    def image_query(item):
        if not isinstance(item, str) or len(item) > 1024 * 1024:
            raise ValueError("invalid image")
        with Image.open(io.BytesIO(base64.b64decode(item, validate=True)), formats=["JPEG"]) as source:
            if source.width * source.height > 1024 * 1024 or getattr(source, "n_frames", 1) != 1:
                raise ValueError("invalid image")
            with ImageOps.exif_transpose(source).convert("RGB") as image:
                return embed_rgb(model, image)

    done = threading.Event()

    def observe():
        while not done.wait(1):
            emit(kind="metrics", metrics=metrics())

    monitor = threading.Thread(target=observe, daemon=True)
    monitor.start()
    try:
        start = time.monotonic()
        tokenizer = AutoTokenizer.from_pretrained(root, local_files_only=True, trust_remote_code=False)
        model = load_image_text(SentenceTransformer, root)
        emit(kind="loaded", metrics=metrics(), dimension=768, loadMs=round(1000*(time.monotonic()-start)))
        for line in sys.stdin.buffer:
            if len(line) > 4 * 1024 * 1024:
                raise ValueError("oversize input")
            request = json.loads(line)
            kind = request["kind"]
            if kind == "stop":
                return
            if kind not in ("texts", "images") or not isinstance(request[kind], list) or not 1 <= len(request[kind]) <= 4:
                raise ValueError("invalid modality")
            with torch.inference_mode():
                rows = [embed_text(model, tokenizer, v) if kind == "texts" else image_query(v) for v in request[kind]]
            emit(kind="result", id=request["id"], vectors=rows, metrics=metrics())
    finally:
        done.set()
        monitor.join()


if __name__ == "__main__":
    lock = threading.Lock()
    output = sys.stdout.buffer

    def emit(**payload):
        with lock:
            output.write((json.dumps(payload, allow_nan=False)+"\n").encode("utf8"))
            output.flush()

    with contextlib.redirect_stdout(sys.stderr):
        try:
            main()
        except Exception:
            emit(kind="failed")
            sys.exit(1)
