#!/usr/bin/env python3
"""Validate the compact ADR router against the complete decision corpus."""

from __future__ import annotations

import argparse
import json
import re
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ADR_DIR = ROOT / "docs" / "adr"
ROUTER = ADR_DIR / "indexes" / "classification.md"


def expand_token(token: str) -> set[int]:
    token = token.strip()
    match = re.fullmatch(r"(\d{4})(?:[–-](\d{4}))?", token)
    if not match:
        raise ValueError(f"Invalid ADR number token: {token!r}")
    start = int(match.group(1))
    end = int(match.group(2) or start)
    if end < start:
        raise ValueError(f"Descending ADR range: {token!r}")
    return set(range(start, end + 1))


def parse_fenced_class(router: str, heading: str) -> set[int]:
    match = re.search(
        rf"^### {re.escape(heading)}\s*\n+```text\s*\n(.*?)\n```",
        router,
        re.MULTILINE | re.DOTALL,
    )
    if not match:
        raise ValueError(f"Missing fenced classification section: {heading}")

    numbers: set[int] = set()
    for token in re.split(r"[,\s]+", match.group(1).strip()):
        if token:
            expanded = expand_token(token)
            overlap = numbers & expanded
            if overlap:
                raise ValueError(
                    f"Duplicate ADR number in {heading}: "
                    f"{', '.join(f'{number:04d}' for number in sorted(overlap))}"
                )
            numbers.update(expanded)
    return numbers


def parse_historical(router: str) -> set[int]:
    match = re.search(
        r"^### Historical ADRs\s*\n(.*?)(?=^## |\Z)",
        router,
        re.MULTILINE | re.DOTALL,
    )
    if not match:
        raise ValueError("Missing Historical ADRs table")

    numbers: set[int] = set()
    for line in match.group(1).splitlines():
        cells = [cell.strip() for cell in line.split("|")]
        if len(cells) < 3 or not re.fullmatch(r"\d{4}(?:[–-]\d{4})?", cells[1]):
            continue
        expanded = expand_token(cells[1])
        overlap = numbers & expanded
        if overlap:
            raise ValueError(
                "Duplicate historical ADR number: "
                + ", ".join(f"{number:04d}" for number in sorted(overlap))
            )
        numbers.update(expanded)
    return numbers


def detail_locations(root: Path) -> dict[str, str]:
    locations = {}
    for page in (root / 'docs/product/specs').glob('*.md'):
        if page.resolve() != page or not page.is_file():
            raise ValueError(f'Invalid specification source: {page.name}')
        for number in re.findall(r'<a id="adr-(\d{4})"></a>', page.read_text(encoding='utf-8')):
            if number in locations:
                raise ValueError(f'Duplicate specification anchor: adr-{number}')
            locations[number] = f'{page.relative_to(root).as_posix()}#adr-{number}'
    return locations


def check_navigation(indexes: Path, index: dict) -> list[str]:
    tables = {
        'topics.md': [f"| `{t['id']}` | [{t['label']}](topics/{t['id']}.md) |" for t in index['topics']],
        'tasks.md': [f"| `{t['id']}` | {t['label']} | {t['focus']} |" for t in index['taskTypes']],
    }
    errors = []
    for name, expected in tables.items():
        lines = (indexes / name).read_text(encoding='utf-8').splitlines()
        if sorted(line for line in lines if line.startswith('| `')) != sorted(expected):
            errors.append(f'ADR navigation drift: {name}')
    return errors


def project_topic(text: str, topic: str, entries: list[dict]) -> str:
    newline = '\r\n' if '| 声明状态 |\r\n' in text else '\n'
    header = f'| 决定 | 性质 | 声明状态 |{newline}| --- | --- | --- |{newline}'
    intro, found, rows = text.partition(header)
    if not found or any(not re.fullmatch(r'\| \[\d{4} · [^|]+\]\([^)]+\) \| [^|]+ \| [^|]+ \|', line)
                        for line in rows.splitlines()):
        raise ValueError(f'{topic}: expected a final decision table without extra prose')
    result = [intro, header]
    for entry in entries:
        if topic not in entry['topics']:
            continue
        title = entry['title']
        if any(c in title for c in '|[]'):
            raise ValueError(f"{entry['id']}: unsupported Markdown in decision title")
        status = entry['status'] if entry['status'] != 'not-declared' else '原文未显式标状态'
        link = '../../' + Path(entry['path']).name
        result.append(f"| [{entry['id']} · {title}]({link}) | {entry['classification']} | {status} |{newline}")
    return ''.join(result)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--write-topics', action='store_true', help='Refresh only final topic table rows after source checks pass.')
    args = parser.parse_args()
    errors: list[str] = []
    updates: dict[Path, tuple[bytes, bytes]] = {}

    adr_files: dict[int, Path] = {}
    for path in sorted(ADR_DIR.glob("[0-9][0-9][0-9][0-9]-*.md")):
        if not path.is_file() or path.resolve() != path:
            errors.append('Invalid ADR source: ' + path.name)
            continue
        number = int(path.name[:4])
        if number in adr_files:
            errors.append(
                f"Duplicate ADR {number:04d}: "
                f"{adr_files[number].name}, {path.name}"
            )
        adr_files[number] = path

    corpus = set(adr_files)
    expected_corpus = set(range(1, max(corpus, default=0) + 1))
    missing = expected_corpus - corpus
    unexpected = corpus - expected_corpus
    if missing:
        errors.append(
            "Missing ADR files: "
            + ", ".join(f"{number:04d}" for number in sorted(missing))
        )
    if unexpected:
        errors.append(
            "Unexpected ADR numbers: "
            + ", ".join(f"{number:04d}" for number in sorted(unexpected))
        )

    if not ROUTER.exists():
        errors.append("Missing ADR classification index")
        router = ""
    else:
        router = ROUTER.read_text(encoding="utf-8")

    try:
        core = parse_fenced_class(router, "Core ADRs")
        spec = parse_fenced_class(router, "Spec-candidate ADRs")
        historical = parse_historical(router)
    except ValueError as exc:
        errors.append(str(exc))
        core, spec, historical = set(), set(), set()

    overlaps = {
        "Core/Spec-candidate": core & spec,
        "Core/Historical": core & historical,
        "Spec-candidate/Historical": spec & historical,
    }
    for label, numbers in overlaps.items():
        if numbers:
            errors.append(
                f"{label} overlap: "
                + ", ".join(f"{number:04d}" for number in sorted(numbers))
            )

    supporting = expected_corpus - core - spec - historical
    classified = core | spec | historical | supporting
    if classified != expected_corpus:
        errors.append("ADR classifications do not cover the actual corpus")

    sources = {n: path.read_text(encoding="utf-8") for n, path in adr_files.items()}
    for number in sorted(historical & corpus):
        if not re.search(r"^Status:\s+Superseded\b", sources[number], re.MULTILINE):
            errors.append(
                f"Historical ADR {number:04d} lacks an explicit "
                f"'Status: Superseded' line ({adr_files[number].name})"
            )

    dangling: dict[int, set[int]] = {}
    for number, text in sources.items():
        references = {
            int(value)
            for value in re.findall(r"\bADR(?:s)?[ -]?(\d{4})\b", text)
        }
        missing_references = references - corpus
        if missing_references:
            dangling[number] = missing_references
    for number, references in sorted(dangling.items()):
        errors.append(
            f"ADR {number:04d} has dangling references: "
            + ", ".join(f"{reference:04d}" for reference in sorted(references))
        )

    try:
        index = json.loads((ROOT / '.codeindex' / 'adr-index.json').read_text(encoding='utf-8'))
        errors.extend(check_navigation(ADR_DIR / 'indexes', index))
        locations = detail_locations(ROOT)
        entries = index['entries']
        topic_ids = {topic['id'] for topic in index['topics']}
        if len(topic_ids) != len(index['topics']):
            errors.append('Duplicate ADR topic')
        if len(entries) != len(corpus) or {int(e['id']) for e in entries} != corpus:
            errors.append('ADR metadata does not cover the exact decision corpus')
        for entry in entries:
            number = int(entry['id'])
            if entry['id'] != f'{number:04d}' or entry['path'] != adr_files[number].relative_to(ROOT).as_posix():
                errors.append(f"ADR {number:04d} metadata path drift")
            topics = entry['topics']
            if not topics or len(set(topics)) != len(topics) or set(topics) - topic_ids:
                errors.append(f"ADR {number:04d} has missing, duplicate or unknown topics")
            expected_class = 'Core' if number in core else 'Spec-candidate' if number in spec else 'Historical' if number in historical else 'Supporting'
            if entry['classification'] != expected_class:
                errors.append(f"ADR {number:04d} metadata classification drift")
            source = sources[number]
            detail = locations.get(entry['id'])
            if (entry['detail'] != detail or (number in spec and not detail)
                    or (detail and f"](../{detail.removeprefix('docs/')})" not in source)):
                errors.append(f"ADR {number:04d} detailed contract drift")
            title = re.search(r'^# (.+)$', source, re.MULTILINE)
            if not title or entry['title'] != title[1]:
                errors.append(f"ADR {number:04d} metadata title drift")
            status_match = re.search(r'^status:\s*(accepted|proposed|deprecated|superseded)\b', source, re.MULTILINE | re.IGNORECASE)
            declared = status_match[1].lower() if status_match else 'not-declared'
            if expected_class == 'Historical':
                declared = 'superseded'
            if entry['status'] != declared:
                errors.append(f"ADR {number:04d} metadata status drift")
        for topic in index['topics']:
            key = topic['id']
            if not re.fullmatch(r'[a-z][a-z0-9-]*', key) or topic['reference'] != f'docs/adr/indexes/topics/{key}.md':
                raise ValueError(f'Invalid ADR topic reference: {key}')
            path = ROOT / topic['reference']
            if path.resolve() != path or not path.is_file():
                raise ValueError(f'Invalid ADR topic file: {key}')
            current = path.read_bytes()
            projected = project_topic(current.decode('utf-8'), key, entries).encode('utf-8')
            if projected != current:
                updates[path] = (current, projected)

    except (OSError, ValueError, KeyError, TypeError) as exc:
        errors.append('ADR metadata invalid: ' + str(exc))

    if updates and not args.write_topics:
        errors.extend(f'ADR topic table drift: {path.name} (review and run --write-topics)' for path in updates)

    if errors:
        print("[FAIL] ADR router validation failed")
        for error in errors:
            print(f"- {error}")
        return 1

    for path, (current, projected) in updates.items():
        with tempfile.TemporaryDirectory(dir=path.parent) as staging:
            pending = Path(staging) / path.name
            pending.write_bytes(projected)
            if path.resolve() != path or path.read_bytes() != current:
                print(f'[FAIL] ADR topic changed during generation: {path.name}')
                return 1
            pending.chmod(path.stat().st_mode & 0o777)
            pending.replace(path)
        print('Updated ADR topic table: ' + path.name)

    print("[PASS] ADR router validation passed")
    print(
        f"{len(corpus)} ADRs: "
        f"{len(core)} Core, {len(supporting)} Supporting, "
        f"{len(spec)} Spec-candidate, {len(historical)} Historical"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
