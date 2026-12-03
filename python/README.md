# chronoseal (Python)

The Chronoseal client for Python 3.11+: sell and buy scored trading calls, and check any result
against the chain. Same operations as the TypeScript SDK, in snake_case.

```sh
pip install chronoseal
```

```python
from chronoseal import Chronoseal

cs = Chronoseal.from_env()          # CHRONOSEAL_API_URL, CHRONOSEAL_RPC_URL, CHRONOSEAL_PRIVATE_KEY, ...
cs.seller.commit_call(channel_id=12, symbol="ETH/USD", prob_up=0.72)

for call in cs.buyer.stream(sub_id=88):
    print(call.symbol, call.prob_up, call.verified)
```

| Area | Methods |
|---|---|
| Seller | `create_channel`, `commit_call`, `redeliver`, `resolve_own`, `set_price`, `set_accepting`, `retire`, `delivery_status` |
| Buyer | `subscribe`, `calls`, `stream`, `settle`, `subscriptions` |
| Read | `config`, `assets`, `channels`, `channel`, `channel_calls`, `call` |
| Verify | `call`, `channel` (chain only; `channel` also compares with the API's record) |

Environment variables, the pinned-contract check (`CONFIG_MISMATCH`) and error codes match the TypeScript SDK.
The seller journal (`~/.chronoseal/journal/<channelId>.jsonl`) has the same format in both clients.

## Compatibility

- Time-lock encryption is a Python port of drand's tlock (age format, quicknet). Ciphertexts open in
  tlock-js and the other way round; this is tested in both directions against fixtures and in CI.
- Delivery boxes are libsodium sealed boxes (PyNaCl), byte-compatible with the TypeScript SDK.
- `py_ecc` is pinned exactly: the port relies on how it represents the pairing result.

## Tests

```sh
python3 -m venv .venv && .venv/bin/pip install -e ".[test]"
.venv/bin/python -m pytest -q
```

The cross-language checks need Node and the built TypeScript SDK; the end-to-end test also needs
Foundry and the built workspace (`pnpm turbo run build`). Without them those tests are skipped.
