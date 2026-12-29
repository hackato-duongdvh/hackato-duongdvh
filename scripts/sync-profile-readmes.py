#!/usr/bin/env python3
"""Generate the English profile README from PROFILE_README_SOURCE.md."""

from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "PROFILE_README_SOURCE.md"
OUTPUTS = {"en": ROOT / "README.en.md"}


def main() -> int:
    source = SOURCE.read_text(encoding="utf-8")
    blocks = {}

    for language in OUTPUTS:
        start_marker = f"<!-- README:{language}:start -->"
        end_marker = f"<!-- README:{language}:end -->"
        start = source.find(start_marker)
        end = source.find(end_marker, start + len(start_marker))
        if start < 0 or end < 0:
            print(f"Missing README source block: {language}", file=sys.stderr)
            return 1
        body_start = start + len(start_marker)
        blocks[language] = source[body_start:end].strip() + chr(10)

    for language, destination in OUTPUTS.items():
        destination.write_text(blocks[language], encoding="utf-8")
        print(f"Updated {destination.relative_to(ROOT)}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
