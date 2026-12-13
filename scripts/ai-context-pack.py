#!/usr/bin/env python3
"""Compatibility name for the legacy positional query interface."""

import runpy
from pathlib import Path


if __name__ == "__main__":
    runpy.run_path(str(Path(__file__).resolve().with_name("agent-context-pack.py")), run_name="__main__")
