# Contracts

| Contract | Role |
|---|---|
| `ChronosealConfig` | Asset registry and bounded parameters. Owned by a 48-hour TimelockController. |
| `CallBook` | Channels, call commitments, resolution against Chainlink rounds, scoring. Holds no funds. |
| `SubscriptionEscrow` | Holds a period's USDG, scores the period's calls, pays seller, fee and refund. |

All three are immutable. No function lets an admin move user funds or change calls or scores.

## Commands

```sh
forge build
forge test                       # unit, fuzz and invariant tests
node scripts/check-errors.mjs    # custom errors match packages/core/src/errors.ts
forge coverage --report summary --no-match-coverage "(test|script)/"
```

## Scoring

`src/libraries/Scoring.sol` and `src/libraries/Commitment.sol` mirror `packages/core`. The tests in
`test/unit/Fixtures.t.sol` check them against the shared vectors in `/fixtures`.

## Deployment

See `config/README.md` for the asset list. `script/Deploy.s.sol` refuses to run unless the chain ID is 4663,
the asset list is filled in and the timelock delay is 48 hours.
