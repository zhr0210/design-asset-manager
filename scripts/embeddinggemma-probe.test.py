"""No model imports, downloads or real environment required."""
from pathlib import Path
from types import SimpleNamespace
import importlib.util
import unittest

SPEC = importlib.util.spec_from_file_location("probe", Path(__file__).parent / "test-support" / "embeddinggemma_probe.py")
probe = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(probe)


class FakeModel:
    def __init__(self, root, **kwargs):
        self.args = kwargs
        self.prompts = {"SearchQuery": "task: search result | query: "}
        self.default_prompt_name = None
        self.seen = []

    def modules(self):
        return [type("EmbeddingGemma2Model", (), {"config": SimpleNamespace(audio_config=None, vision_config={})})()]

    def encode(self, value, **kwargs):
        self.seen.append((value, kwargs))
        return [1.0] + [0.0] * 767


class Contract(unittest.TestCase):
    def load(self, model=FakeModel):
        return probe.load_image_text(model, "isolated")

    def test_only_offline_cpu_image_and_text(self):
        model = self.load()
        self.assertEqual(model.args["config_kwargs"], {"audio_config": None})
        self.assertFalse(model.args["trust_remote_code"])
        self.assertTrue(model.args["local_files_only"])
        self.assertTrue(model.args["model_kwargs"]["use_safetensors"])
        self.assertEqual(model.args["device"], "cpu")
        bad = FakeModel("bad")
        bad.modules = lambda: []
        with self.assertRaises(ValueError):
            self.load(lambda *a, **k: bad)
        audio = FakeModel("audio")
        audio.modules = lambda: [type("EmbeddingGemma2Model", (), {"config": SimpleNamespace(audio_config={}, vision_config={})})()]
        with self.assertRaises(ValueError):
            self.load(lambda *a, **k: audio)

    def test_prompt_once_and_no_auto_truncation(self):
        m = self.load()
        tokens = []
        def tokenize(text, **kwargs):
            tokens.append((text, kwargs))
            return {"input_ids": range(8193 if "overflow" in text else 8192)}
        text = "猫在海边 original TEXT"
        probe.embed_text(m, tokenize, text)
        self.assertEqual(tokens[0][0], m.prompts["SearchQuery"] + text)
        self.assertFalse(tokens[0][1]["truncation"])
        self.assertEqual(m.seen[0][0], text)
        self.assertEqual(m.seen[0][1]["prompt_name"], "SearchQuery")
        self.assertTrue(m.seen[0][1]["normalize_embeddings"])
        with self.assertRaises(ValueError):
            probe.embed_text(m, tokenize, "overflow")
        self.assertEqual(len(m.seen), 1)
        m.prompts["SearchQuery"] = "new"
        with self.assertRaises(ValueError):
            self.load(lambda *a, **k: m)

    def test_rgb_only_no_text_prompt_and_finite_unit_vectors(self):
        m = self.load()
        image = SimpleNamespace(mode="RGB")
        vector = probe.embed_rgb(m, image)
        self.assertEqual(m.seen[0][0], {"image": image})
        self.assertNotIn("prompt_name", m.seen[0][1])
        self.assertEqual(len(vector), 768)
        for item in [None, "URL", {"audio": "data"}, SimpleNamespace(mode="RGBA")]:
            with self.assertRaises(ValueError):
                probe.embed_rgb(m, item)
        for row in [[0.0]*768, [1.0]*768, [1.0]+[0.0]*766, [float("nan")]*768]:
            m.encode = lambda *a, **k: row
            with self.assertRaises(ValueError):
                probe.embed_rgb(m, image)


if __name__ == "__main__":
    unittest.main()
