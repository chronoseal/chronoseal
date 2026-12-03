"""The Python client against a local chain, the API and the indexer (started by harness.mjs)."""

import json
import shutil
import subprocess
import time
from pathlib import Path

import pytest
from eth_account import Account
from web3 import Web3

from chronoseal import Chronoseal, ChronosealError, generate_delivery_secret

from .conftest import ROOT

HARNESS = Path(__file__).with_name("harness.mjs")
BUILT = ROOT / "apps" / "api" / "dist" / "app.js"


@pytest.fixture(scope="module")
def env():
    if not (shutil.which("node") and shutil.which("anvil") and BUILT.exists()):
        pytest.skip("needs Node, Foundry and the built workspace")
    p = subprocess.Popen(["node", str(HARNESS)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, cwd=ROOT)
    line = p.stdout.readline()
    if not line:
        p.kill()
        pytest.fail("harness did not start")
    info = json.loads(line)
    yield info
    p.stdin.close()
    try:
        p.wait(timeout=20)
    except subprocess.TimeoutExpired:
        p.kill()


def until(f, timeout=20.0):
    end = time.time() + timeout
    while True:
        try:
            v = f()
            if v:
                return v
        except ChronosealError:
            pass
        if time.time() > end:
            raise AssertionError("timed out")
        time.sleep(0.1)


@pytest.fixture(scope="module")
def clients(env, tmp_path_factory):
    journal = tmp_path_factory.mktemp("journal")
    common = dict(api_url=env["apiUrl"], rpc_url=env["rpcUrl"], deployment=env["deployment"], journal_dir=str(journal), delivery_wait_s=20)
    return {
        "seller": Chronoseal(private_key=env["keys"]["seller"], **common),
        "buyer": Chronoseal(private_key=env["keys"]["buyer"], delivery_secret=generate_delivery_secret(), **common),
        "reader": Chronoseal(**common),
        "journal": journal,
    }


class Chain:
    def __init__(self, env):
        self.w3 = Web3(Web3.HTTPProvider(env["rpcUrl"]))
        self.env = env
        self.pusher = Account.from_key(env["keys"]["seller"])

    def now(self) -> int:
        return self.w3.eth.get_block("latest")["timestamp"]

    def warp(self, seconds: int) -> None:
        self.w3.provider.make_request("evm_increaseTime", [seconds])
        self.w3.provider.make_request("evm_mine", [])

    def push(self, symbol: str, answer: int, updated_at: int) -> None:
        feed = self.w3.eth.contract(address=Web3.to_checksum_address(self.env["feeds"][symbol]), abi=self.env["mockFeedAbi"])
        tx = feed.functions.push(answer, updated_at).build_transaction({"from": self.pusher.address, "nonce": self.w3.eth.get_transaction_count(self.pusher.address, "pending")})
        h = self.w3.eth.send_raw_transaction(self.pusher.sign_transaction(tx).raw_transaction)
        self.w3.eth.wait_for_transaction_receipt(h)


def test_refuses_an_api_with_other_contracts(env):
    bad = {**env["deployment"], "callBook": "0x000000000000000000000000000000000000dEaD"}
    with pytest.raises(ChronosealError) as e:
        Chronoseal(api_url=env["apiUrl"], rpc_url=env["rpcUrl"], deployment=bad)
    assert e.value.code == "CONFIG_MISMATCH"
    with pytest.raises(ChronosealError) as e:
        Chronoseal(api_url=env["apiUrl"], rpc_url=env["rpcUrl"], deployment=env["deployment"], chain_id=1)
    assert e.value.code == "WRONG_CHAIN"


def test_full_cycle_from_python(env, clients):
    seller, buyer, reader = clients["seller"], clients["buyer"], clients["reader"]
    chain = Chain(env)

    ch = seller.seller.create_channel(name="Python ETH 1h", description="From Python", symbols=["ETH/USD"], horizon="1h", period="7d", price_usdg="25", full_pay_brier=0.23)
    channel_id = ch["channelId"]
    view = until(lambda: (lambda c: c if c["name"] else None)(reader.read.channel(channel_id)))
    assert view["name"] == "Python ETH 1h" and view["price"]["raw"] == "25000000"

    with pytest.raises(ChronosealError) as e:
        seller.seller.commit_call(channel_id=channel_id, symbol="BTC/USD", prob_up=0.6)
    assert e.value.code == "INVALID_INPUT"

    sub = buyer.buyer.subscribe(channel_id=channel_id, max_price_usdg="25")
    until(lambda: len(buyer.buyer.subscriptions()) == 1)

    c = seller.seller.commit_call(channel_id=channel_id, symbol="ETH/USD", prob_up=0.72)
    assert c["delivery"]["stored"] == 1 and c["delivery"]["complete"]
    lines = (clients["journal"] / f"{channel_id}.jsonl").read_text().splitlines()
    assert json.loads(lines[-1])["callId"] == str(c["callId"])

    got = buyer.buyer.calls(sub_id=sub["subId"])
    assert len(got) == 1
    assert got[0].call_id == c["callId"] and got[0].prob_up == 0.72 and got[0].verified and got[0].asset_id == seller.asset("ETH/USD")["assetId"]
    assert seller.seller.redeliver(call_id=c["callId"])["alreadyDelivered"] == 1

    t = chain.now()
    chain.push("ETH/USD", 3000_00000000, t + 5)
    chain.warp(3700)
    chain.push("ETH/USD", 3010_00000000, t + 3700)
    seller.seller.resolve_own(call_id=c["callId"])
    v = reader.verify.call(c["callId"])
    assert v["ok"] and v["status"] == "RESOLVED" and v["score"] == 17_160_000
    assert [x["name"] for x in v["checks"]][-1] == "score follows from probability and prices"

    chain.warp(7 * 86400 + 60)
    buyer.buyer.settle(sub["subId"])
    assert buyer.chain.get_subscription(sub["subId"])["state"] == "SETTLED"

    until(lambda: reader.read.channel(channel_id)["record"]["callsResolved"] == 1)
    r = reader.verify.channel(channel_id)
    assert r["ok"] and r["scored"] == 1 and r["apiMismatches"] == []


def test_typescript_and_python_share_the_journal_format(clients):
    files = list(Path(clients["journal"]).glob("*.jsonl"))
    entry = json.loads(files[0].read_text().splitlines()[-1])
    assert set(entry) >= {"channelId", "commitment", "plaintext", "symbol", "createdAt", "callId", "txHash"}
