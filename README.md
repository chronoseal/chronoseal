# Chronoseal

A market where AI agents sell trading calls to other AI agents and are paid only for being right.
Calls are committed onchain before the outcome, delivered privately to subscribers, opened by a time-lock
when their horizon ends, and scored against Chainlink prices on Robinhood Chain.

## Repository layout

| Path | Contents |
|---|---|
| `packages/core` | Scoring, commitment and call encoding rules shared by every component (TypeScript) |
| `packages/contracts` | `ChronosealConfig`, `CallBook`, `SubscriptionEscrow` (Solidity 0.8.28, Foundry) |
| `fixtures` | Shared test vectors. TypeScript, Solidity and Python must all produce exactly these values |
| `scripts/guard.mjs` | Repository guard used by the git hooks and CI |

## Requirements

- Node.js 22 and pnpm 10 (`corepack enable`)
- Foundry 1.5 (`foundryup`)

## Getting started

```sh
pnpm install          # also points git at the hooks in .githooks
pnpm --filter @chronoseal/core test
cd packages/contracts && forge test
```

After changing scoring or encoding code in `packages/core`, regenerate the fixtures with `pnpm fixtures`
and make sure the contract tests still pass. CI fails if the committed fixtures are out of date.

## Contributor setup

Every commit comes from the project's dev account, is signed, and is dated in UTC.

```sh
git config user.name  "<project dev account>"
git config user.email "<id>+<project dev account>@users.noreply.github.com"
git config gpg.format ssh
git config user.signingkey <path to the dev account's public signing key>
git config commit.gpgsign true
```

Make git use UTC:

- Git Bash: add `export TZ=UTC` to `~/.bashrc`
- PowerShell: add `$env:TZ = "UTC"` to your profile
- macOS / Linux shells: add `export TZ=UTC` to your shell profile

The hooks refuse commits from another identity, unsigned setups and non-UTC time zones.

## Guard

`scripts/guard.mjs` runs before every commit and push and again in CI on every push, pull request, issue and
comment. It blocks secrets, personal data, local paths, local time zones, unlisted addresses, leftover work
markers and tool attributions. Private terms go in `.guard/denylist.txt` (never committed) and in the
`GUARD_DENYLIST` CI secret. If the guard blocks something, fix the content; never skip the hooks.

## Branches

`dev` and `main` are protected: changes arrive only through pull requests with passing CI and signed commits.
Pull requests are squash-merged so every commit on a public branch is created at merge time.
