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

`script/Deploy.s.sol` refuses to run unless the chain ID is 4663, the asset list in `config/assets.4663.json` is
filled in and the timelock delay is 48 hours. See `config/README.md` for the asset list.

### What you need

- **Foundry** (`forge`, `cast`) on the machine that deploys, and Git to check out the release commit.
- **A deployer account** holding a little ETH on Robinhood Chain for gas: a Ledger, or a browser wallet such as
  Rabby or MetaMask. The deployer only sends the deployment transactions; it owns nothing afterwards, so a fresh
  account used for nothing else is enough.
- **A Safe multisig on Robinhood Chain** (`SAFE_ADDRESS`). It is the only proposer and executor on the 48-hour
  timelock that owns `ChronosealConfig`. Use at least two signers on separate devices.
- **A treasury address** (`TREASURY_ADDRESS`) that receives protocol fees. A second Safe is a good choice.
- **An RPC endpoint** (`DEPLOY_RPC_URL`). The public one is rate-limited; a provider endpoint is more reliable.

### Steps

1. Check out the commit being deployed and confirm the tests pass:

   ```sh
   forge build && forge test
   ```

2. Re-check every asset against the chain on the day:

   ```sh
   node scripts/check-assets.mjs "$DEPLOY_RPC_URL"
   ```

3. Fill in the deployment values in a local `.env` (copied from `.env.example`, never committed): `DEPLOY_RPC_URL`,
   `SAFE_ADDRESS`, `TREASURY_ADDRESS`. `USDG_ADDRESS` and `TIMELOCK_DELAY_SECONDS=172800` are already set.

4. Simulate without sending anything:

   ```sh
   set -a; source ../../.env; set +a
   forge script script/Deploy.s.sol --rpc-url "$DEPLOY_RPC_URL" --sender "$DEPLOYER_ADDRESS"
   ```

   `DEPLOYER_ADDRESS` is the account that pays the fees. A simulation needs no wallet: it signs nothing and
   prints the estimated cost. It also writes `deployments/4663.json`; the real run in the next step overwrites it.

5. Deploy, confirming each transaction in the wallet. With a browser wallet:

   ```sh
   GIT_COMMIT=$(git rev-parse HEAD) forge script script/Deploy.s.sol --rpc-url "$DEPLOY_RPC_URL" \
     --browser --sender "$DEPLOYER_ADDRESS" --slow --broadcast \
     --verify --verifier blockscout --verifier-url "$BLOCKSCOUT_API_URL"
   ```

   Forge opens a local page in the browser. Connect the deployer account on Robinhood Chain there and approve each
   transaction as the wallet shows it; the key stays in the wallet. With a Ledger, use `--ledger` in place of
   `--browser` and confirm each transaction on the device.

   `--slow` sends each transaction only after the one before it has confirmed. `--verify` publishes the
   source of every deployed contract on the explorer.

   The script writes `deployments/4663.json` at the repository root: the four contract addresses, the
   deployment block, the commit and each contract's code hash.

6. Check every contract shows its source on the explorer. If one does not, verify it by hand:

   ```sh
   forge verify-contract <address> <Contract> --chain-id 4663 --verifier blockscout --verifier-url "$BLOCKSCOUT_API_URL"
   ```

   for `ChronosealConfig`, `CallBook`, `SubscriptionEscrow` and the `TimelockController`.

7. Move ownership to the timelock. The script has already called `transferOwnership(timelock)`, so
   `pendingOwner()` is the timelock. From the Safe, schedule a call on the timelock to
   `ChronosealConfig.acceptOwnership()` with a delay of 172800 seconds, wait 48 hours, then execute it.
   Confirm with `cast call <config> "owner()(address)"`, which must return the timelock.

8. Commit `deployments/4663.json` in a pull request and add its addresses to `.guard/allowed-addresses.txt`.
   The API and worker read that file (`DEPLOYMENT_FILE`).

Do not announce the launch until step 7 is done: until then the deployer still owns the configuration.
