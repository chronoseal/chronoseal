from __future__ import annotations

import json
import os
from pathlib import Path


def default_journal_dir() -> Path:
    return Path.home() / ".chronoseal" / "journal"


class Journal:
    """Append-only JSON-lines file per channel, readable only by the owner. Same format as the
    TypeScript SDK, so either client can resolve calls the other committed."""

    def __init__(self, directory: str | os.PathLike | None = None):
        self.dir = Path(directory) if directory else default_journal_dir()

    def _file(self, channel_id: int | str) -> Path:
        return self.dir / f"{channel_id}.jsonl"

    def append(self, entry: dict) -> None:
        self.dir.mkdir(parents=True, exist_ok=True, mode=0o700)
        f = self._file(entry["channelId"])
        fd = os.open(f, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
        with os.fdopen(fd, "a", encoding="utf-8") as h:
            h.write(json.dumps(entry, separators=(",", ":")) + "\n")
            h.flush()
            os.fsync(h.fileno())

    def entries(self, channel_id: int | str) -> list[dict]:
        try:
            lines = self._file(channel_id).read_text(encoding="utf-8").splitlines()
        except FileNotFoundError:
            return []
        out = []
        for line in lines:
            if line.strip():
                try:
                    out.append(json.loads(line))
                except ValueError:
                    pass  # a torn last line after a crash is skipped
        return out

    def by_commitment(self, channel_id: int | str, commitment: str) -> dict | None:
        merged: dict = {}
        for e in self.entries(channel_id):
            if e.get("commitment", "").lower() == commitment.lower():
                merged.update(e)
        return merged or None
