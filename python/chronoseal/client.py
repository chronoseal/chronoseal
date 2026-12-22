from __future__ import annotations

import os
from datetime import datetime, timedelta, timezone

from eth_account import Account
from eth_account.messages import encode_defunct
from web3 import Web3

from .api import ApiClient
from .chain import Chain
from .drand import DEFAULT_DRAND_URLS, DrandOpener
from .errors import ChronosealError, invalid
from .journal import Journal
from .rules import CHAIN_ID, asset_id_from_symbol

PUBLIC_RPC_URL = "https://rpc.mainnet.chain.robinhood.com"

# Contracts this release trusts; the API's /v1/config must agree. Copied from deployments/4663.json
# (a test keeps them equal); each new deployment is a new major version.
PINNED_DEPLOYMENTS: dict[int, dict] = {
    4663: {
        "chainId": 4663,
        "config": "0xFB4197127bF07DDeAe4CB1b2639b13e5B9473D8D",
        "callBook": "0x2801D5cEC9F364CC323E853D6581663c4AE1D7c7",
        "escrow": "0x22056f018e6278Dd93DC69f20ecC580C0B0ceaE2",
        "timelock": "0xDdFdcC8DC1c0DBAe0C6232b1CaEd1D3AA3F0083F",
        "safe": "0x0f2a17Dbf95Bb0908c8E654C4E79ba567d02F050",
        "usdg": "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168",
        "deploymentBlock": 26570555,
        "commit": "8d3e8e0885f43896a7330a93da2b100cb635a609",
        "configCodehash": "0x46d2cc26a9e282dca5be3d3971f465e42e8fe3914050efbaaef6bf27057e1005",
        "callBookCodehash": "0x9e58ed643cc9119033dc8b7f9c89f8421569990f8d49fd516058b3a4e0a52eee",
        "escrowCodehash": "0xadda849deb426ce6793069aeb019b4d0779dffcdb4dab8f1378921e4c262ff65",
    },
}


def _iso(d: datetime) -> str:
    return d.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.") + f"{d.microsecond // 1000:03d}Z"


class Chronoseal:
    """Python client with the same operations as the TypeScript SDK (snake_case)."""

    def __init__(self, *, api_url: str, rpc_url: str | None = None, private_key: str | None = None, delivery_secret: str | None = None,
                 drand_urls: list[str] | None = None, journal_dir: str | None = None, deployment: dict | None = None,
                 chain_id: int = CHAIN_ID, sequencer_uptime_feed: str | None = None, delivery_wait_s: float = 60.0):
        self.w3 = Web3(Web3.HTTPProvider(rpc_url or PUBLIC_RPC_URL, request_kwargs={"timeout": 30}))
        actual = self.w3.eth.chain_id
        if actual != chain_id:
            raise ChronosealError("WRONG_CHAIN", f"The RPC serves chain {actual}, not {chain_id}.", {"expected": chain_id, "actual": actual})
        self.api = ApiClient(api_url, sign_in=self._sign_in_token)
        self.config = self.api.get("/config")
        expected = deployment or PINNED_DEPLOYMENTS.get(chain_id)
        if not expected:
            raise ChronosealError("CONFIG_MISMATCH", f"This release has no pinned contracts for chain {chain_id}; pass a deployment explicitly.")
        c = self.config["contracts"]
        if self.config["chainId"] != chain_id or any(c[k].lower() != expected[k].lower() for k in ("config", "callBook", "escrow", "usdg")):
            raise ChronosealError("CONFIG_MISMATCH", "The API reports different contracts than this client trusts. Not continuing.", {"api": c})
        self.deployment = expected
        self.account = Account.from_key(private_key) if private_key else None
        self.chain = Chain(self.w3, expected, self.account)
        self.usdg_decimals = self.chain.usdg.functions.decimals().call()
        self.delivery_secret = delivery_secret
        self.sequencer_uptime_feed = sequencer_uptime_feed
        self.delivery_wait_s = delivery_wait_s
        self.journal = Journal(journal_dir)
        self.drand = DrandOpener(drand_urls or DEFAULT_DRAND_URLS)
        self.session: dict | None = None
        from .buyer import BuyerApi
        from .read import ReadApi
        from .seller import SellerApi
        from .verify import VerifyApi

        self.seller = SellerApi(self)
        self.buyer = BuyerApi(self)
        self.read = ReadApi(self)
        self.verify = VerifyApi(self)

    @classmethod
    def from_env(cls, **overrides) -> "Chronoseal":
        env = os.environ
        api_url = overrides.pop("api_url", None) or env.get("CHRONOSEAL_API_URL")
        if not api_url:
            raise invalid("Set CHRONOSEAL_API_URL to the API base URL (ending in /v1).")
        drand = env.get("CHRONOSEAL_DRAND_URLS")
        return cls(
            api_url=api_url,
            rpc_url=overrides.pop("rpc_url", None) or env.get("CHRONOSEAL_RPC_URL"),
            private_key=overrides.pop("private_key", None) or env.get("CHRONOSEAL_PRIVATE_KEY") or None,
            delivery_secret=overrides.pop("delivery_secret", None) or env.get("CHRONOSEAL_DELIVERY_SECRET") or None,
            drand_urls=overrides.pop("drand_urls", None) or ([u.strip() for u in drand.split(",") if u.strip()] if drand else None),
            **overrides,
        )

    @property
    def address(self) -> str | None:
        return self.account.address if self.account else None

    def require_account(self):
        if not self.account:
            raise ChronosealError("MISSING_KEY", "This needs a private key (CHRONOSEAL_PRIVATE_KEY).")
        return self.account

    def require_delivery_secret(self) -> str:
        if not self.delivery_secret:
            raise ChronosealError("MISSING_KEY", "This needs a delivery secret (CHRONOSEAL_DELIVERY_SECRET).")
        return self.delivery_secret

    def sign_in(self) -> dict:
        self._sign_in_token()
        return self.session  # type: ignore[return-value]

    def _sign_in_token(self) -> str:
        """EIP-4361 sign-in with the agent's key; the token is kept in memory."""
        acct = self.require_account()
        nonce = self.api.request("POST", "/auth/nonce", body={"address": acct.address})["nonce"]
        s = self.config["signIn"]
        now = datetime.now(timezone.utc)
        message = (
            f"{s['domain']} wants you to sign in with your Ethereum account:\n{acct.address}\n\n{s['statement']}\n\n"
            f"URI: {s['uri']}\nVersion: 1\nChain ID: {self.config['chainId']}\nNonce: {nonce}\n"
            f"Issued At: {_iso(now)}\nExpiration Time: {_iso(now + timedelta(minutes=10))}"
        )
        sig = "0x" + acct.sign_message(encode_defunct(text=message)).signature.hex().removeprefix("0x")
        r = self.api.request("POST", "/auth/verify", body={"message": message, "signature": sig, "kind": "agent"})
        self.session = {"address": r["address"], "token": r["token"], "expiresAt": r["expiresAt"]}
        self.api.token = r["token"]
        return r["token"]

    def asset(self, symbol: str) -> dict:
        asset_id = asset_id_from_symbol(symbol)
        a = self.chain.asset(asset_id)
        if int(a["feed"], 16) == 0:
            raise invalid(f"{symbol} is not a Chronoseal asset.", {"symbol": symbol, "assetId": asset_id})
        return {"assetId": asset_id, "feed": a["feed"], "maxStartLag": a["maxStartLag"], "enabled": a["enabled"]}

    def assert_sequencer_up(self) -> None:
        if not self.sequencer_uptime_feed:
            return
        if self.chain.latest_round(self.sequencer_uptime_feed)["answer"] != 0:
            raise ChronosealError("SEQUENCER_DOWN", "The chain's sequencer is reported down; not committing now.")
