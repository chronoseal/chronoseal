import json
from pathlib import Path

import pytest

from chronoseal import PINNED_DEPLOYMENTS

RECORD = Path(__file__).resolve().parents[2] / "deployments" / "4663.json"


@pytest.mark.skipif(not RECORD.exists(), reason="runs inside the repository")
def test_pins_exactly_the_robinhood_chain_deployment_on_record():
    on_record = json.loads(RECORD.read_text())
    assert PINNED_DEPLOYMENTS[4663] == on_record
