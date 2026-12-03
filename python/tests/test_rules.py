import pytest

from chronoseal.rules import (
    CallPlaintext,
    asset_id_from_symbol,
    compute_commitment,
    decode_plaintext,
    encode_plaintext,
    full_pay_skill_from_brier,
    parse_units_strict,
    payout_fraction_wad,
    score_call,
    settlement_split,
)

from .conftest import fixture

STATUS = {2: "RESOLVED", 3: "VOID"}


@pytest.mark.parametrize("case", fixture("scoring", "calls.json")["cases"])
def test_call_scores_match_fixtures(case):
    r = score_call(case["probUpBps"], int(case["startAnswer"]), int(case["endAnswer"]))
    assert r.score == int(case["score"])
    assert r.status == STATUS[case["status"]]


@pytest.mark.parametrize("case", fixture("scoring", "payouts.json")["cases"])
def test_payouts_match_fixtures(case):
    q = payout_fraction_wad(case["n"], int(case["sumScore"]), case["fullPaySkill"], case["minCalls"])
    assert q == int(case["qWad"])
    s = settlement_split(int(case["price"]), q, case["feeBps"])
    assert (s.seller_net, s.fee, s.refund) == (int(case["sellerAmount"]), int(case["feeAmount"]), int(case["refundAmount"]))
    assert s.seller_net + s.fee + s.refund == int(case["price"])


@pytest.mark.parametrize("case", fixture("commitments", "commitments.json")["cases"])
def test_commitments_and_plaintexts_match_fixtures(case):
    assert asset_id_from_symbol(case["symbol"]) == case["assetId"]
    assert compute_commitment(case["chainId"], case["callBook"], int(case["channelId"]), case["assetId"], case["probUpBps"], case["salt"]) == case["commitment"]
    p = CallPlaintext(int(case["channelId"]), case["assetId"], case["probUpBps"], case["salt"])
    assert encode_plaintext(p) == case["plaintext"]
    assert decode_plaintext(case["plaintext"]) == p


@pytest.mark.parametrize(
    "text",
    [
        "not json",
        "[]",
        '{"assetId":"0x' + "a" * 64 + '","channelId":12,"probUpBps":7200,"salt":"0x' + "1" * 64 + '","v":1}',
        '{"assetId":"0x' + "a" * 64 + '","channelId":"12","probUpBps":99,"salt":"0x' + "1" * 64 + '","v":1}',
        '{"assetId":"0x' + "a" * 64 + '","channelId":"12","probUpBps":7200,"salt":"0x' + "1" * 64 + '","v":1,"x":1}',
        '{"assetId":"0x12","channelId":"12","probUpBps":7200,"salt":"0x' + "1" * 64 + '","v":1}',
    ],
)
def test_rejects_malformed_plaintexts(text):
    with pytest.raises(ValueError):
        decode_plaintext(text)


def test_units_and_thresholds():
    assert parse_units_strict("25", 6) == 25_000_000
    assert parse_units_strict("0.5", 6) == 500_000
    with pytest.raises(ValueError):
        parse_units_strict("1.0000001", 6)
    with pytest.raises(ValueError):
        parse_units_strict("-1", 6)
    assert full_pay_skill_from_brier(0.23) == 2_000_000
    with pytest.raises(ValueError):
        full_pay_skill_from_brier(0.249999)
