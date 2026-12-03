import json
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = ROOT / "fixtures"
INTEROP = ROOT / "packages" / "sdk" / "scripts" / "interop.mjs"
SDK_DIST = ROOT / "packages" / "sdk" / "dist" / "index.js"


def fixture(*parts: str) -> dict:
    return json.loads(FIXTURES.joinpath(*parts).read_text())


@pytest.fixture
def node_open():
    """Opens ciphertexts with the TypeScript SDK (needs Node and the built SDK)."""
    if not shutil.which("node") or not SDK_DIST.exists():
        pytest.skip("Node and the built TypeScript SDK are needed for this check")

    def run(command: str, payload: dict) -> str:
        r = subprocess.run(["node", str(INTEROP), command], input=json.dumps(payload), capture_output=True, text=True, timeout=120)
        assert r.returncode == 0, r.stderr
        return r.stdout

    return run
