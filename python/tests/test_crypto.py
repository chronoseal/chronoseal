import hashlib
import json

import pytest

from chronoseal import ChronosealError
from chronoseal.sealed import delivery_public_key, generate_delivery_secret, open_sealed, seal_for_subscriber
from chronoseal.tlock import (
    OPEN_MARGIN_SECONDS,
    QUICKNET_GENESIS,
    TlockError,
    lock_round_for,
    lock_to_round,
    locked_round,
    open_with_signature,
    round_at_or_after,
    round_time,
    verify_beacon,
)

from .conftest import fixture

BEACON = fixture("tlock", "quicknet-beacon.json")


def test_beacon_fixture_is_authentic():
    assert verify_beacon(BEACON["round"], BEACON["signature"])
    assert not verify_beacon(BEACON["round"] + 1, BEACON["signature"])
    bad = bytearray(bytes.fromhex(BEACON["signature"]))
    bad[-1] ^= 1
    assert not verify_beacon(BEACON["round"], bad.hex())


def test_rounds_match_the_typescript_rules():
    now = 1_765_000_000
    r = lock_round_for(now, 3600)
    assert round_time(r) >= now + 3600 + OPEN_MARGIN_SECONDS > round_time(r) - 3
    assert round_at_or_after(QUICKNET_GENESIS) == 1
    assert round_at_or_after(QUICKNET_GENESIS + 3) == 2
    assert round_at_or_after(QUICKNET_GENESIS + 4) == 3


@pytest.mark.parametrize("case", fixture("tlock", "from-typescript.json")["cases"])
def test_opens_calls_time_locked_by_the_typescript_sdk(case):
    assert locked_round(case["ciphertext"]) == case["round"]
    assert open_with_signature(case["ciphertext"], BEACON["signature"]).decode() == case["plaintext"]


def test_time_locked_calls_round_trip_and_hide_their_content():
    plaintext = '{"assetId":"0x' + "e" * 64 + '","channelId":"12","probUpBps":7200,"salt":"0x' + "1" * 64 + '","v":1}'
    ct = lock_to_round(plaintext, BEACON["round"])
    assert ct.startswith("-----BEGIN AGE ENCRYPTED FILE-----\n") and ct.endswith("-----END AGE ENCRYPTED FILE-----\n")
    assert len(ct.encode()) <= 2048
    assert "probUpBps" not in ct
    assert locked_round(ct) == BEACON["round"]
    assert open_with_signature(ct, BEACON["signature"]).decode() == plaintext
    with pytest.raises(Exception):
        open_with_signature(lock_to_round("x", BEACON["round"] + 1), BEACON["signature"])
    with pytest.raises(TlockError):
        open_with_signature("garbage", BEACON["signature"])


def test_typescript_opens_calls_time_locked_in_python(node_open):
    for msg in ["from python", "y" * 3000, '{"probUpBps":7200}']:
        assert node_open("tlock-open", {"ciphertext": lock_to_round(msg, BEACON["round"]), "signature": BEACON["signature"]}) == msg


def fixture_secret(seed: str) -> str:
    return "0x" + hashlib.sha256(seed.encode()).hexdigest()


@pytest.mark.parametrize("case", fixture("sealed", "from-typescript.json")["cases"])
def test_opens_sealed_boxes_from_the_typescript_sdk(case):
    assert delivery_public_key(fixture_secret(case["seed"])) == case["publicKey"]
    assert open_sealed(fixture_secret(case["seed"]), case["ciphertext"]) == case["plaintext"]


def test_typescript_opens_sealed_boxes_from_python(node_open):
    seed = "sealed in python"
    ct = seal_for_subscriber(delivery_public_key(fixture_secret(seed)), "sealed in python")
    assert node_open("sealed-open", {"seed": seed, "ciphertext": ct}) == "sealed in python"


def test_sealed_boxes_only_open_with_the_right_secret():
    secret = generate_delivery_secret()
    ct = seal_for_subscriber(delivery_public_key(secret), "hello")
    assert open_sealed(secret, ct) == "hello"
    with pytest.raises(ChronosealError) as e:
        open_sealed(generate_delivery_secret(), ct)
    assert e.value.code == "DECRYPT_FAILED"
    with pytest.raises(ChronosealError) as e:
        open_sealed("0x12", ct)
    assert e.value.code == "INVALID_INPUT"


def test_fixture_files_are_json():
    json.dumps(BEACON)


@pytest.mark.skipif(not __import__("os").environ.get("NETWORK_TESTS"), reason="needs the drand network")
def test_opens_against_live_drand_relays():
    import time

    from chronoseal.drand import DrandOpener

    ct = lock_to_round("opened live", round_at_or_after(time.time()) - 2)
    assert DrandOpener().open(ct) == b"opened live"
    assert DrandOpener().open(lock_to_round("later", round_at_or_after(time.time()) + 10_000)) is None
