"""EmbeddingGemma 2 text and image vectors for the DAM inference host, over private stdio. Offline."""
import base64
import contextlib
import io
import json
import math
from pathlib import Path
import socket
import sys

LIMIT = 4096


def blocked(*args, **kwargs):
    raise RuntimeError("offline")


def checked(values):
    row = [float(x) for x in values]
    length = math.sqrt(sum(x * x for x in row))
    if len(row) != 768 or not math.isfinite(length) or length < 1e-6:
        raise ValueError("invalid embedding")
    return [x / length for x in row]


def main():
    socket.socket.connect = socket.socket.connect_ex = socket.create_connection = blocked
    import torch
    from PIL import Image, ImageOps
    from sentence_transformers import SentenceTransformer

    device = sys.argv[2] if len(sys.argv) > 2 else ("mps" if torch.backends.mps.is_available() else "cpu")
    model = SentenceTransformer(
        str(Path(sys.argv[1]).resolve(strict=True)), device=device, local_files_only=True, trust_remote_code=False,
        config_kwargs={"audio_config": None}, model_kwargs={"use_safetensors": True, "torch_dtype": torch.float32},
    )
    if "SearchQuery" not in model.prompts:
        raise ValueError("wrong encoder")

    def encode(item):
        kind, value = item["type"], item["value"]
        if kind == "image":
            with Image.open(io.BytesIO(base64.b64decode(value, validate=True)), formats=["JPEG", "PNG", "WEBP"]) as source:
                if source.width * source.height > 16 * 1024 * 1024:
                    raise ValueError("image too large")
                picture = ImageOps.exif_transpose(source).convert("RGBA")
            canvas = Image.new("RGBA", picture.size, "white")
            canvas.alpha_composite(picture)
            return checked(model.encode({"image": canvas.convert("RGB")}, show_progress_bar=False))
        if len(value) > LIMIT or not value.strip():
            raise ValueError("invalid text")
        if kind == "query":
            return checked(model.encode(value, prompt_name="SearchQuery", show_progress_bar=False))
        return checked(model.encode(value, show_progress_bar=False))

    encode({"type": "query", "value": "warm up"})
    emit(kind="loaded", dimension=768, device=device)
    for line in sys.stdin.buffer:
        call = json.loads(line)
        try:
            with torch.inference_mode():
                emit(kind="result", id=call["id"], vectors=[encode(item) for item in call["items"]])
        except Exception:
            emit(kind="error", id=call["id"])


if __name__ == "__main__":
    output = sys.stdout.buffer

    def emit(**payload):
        output.write((json.dumps(payload, allow_nan=False) + "\n").encode("utf8"))
        output.flush()

    with contextlib.redirect_stdout(sys.stderr):
        main()
