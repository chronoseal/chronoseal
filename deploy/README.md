# Single-server hosting

Everything runs on one Linux server with Docker Compose:

| Service | What it does |
| --- | --- |
| `caddy` | HTTPS for the domain (certificates are issued and renewed automatically). `/v1/*` goes to the API, `/assets/*` serves stored documents, everything else goes to the website |
| `web` | The website, app and docs (Next.js) |
| `api` | The HTTP API |
| `worker` | Indexer, keepers, statistics and housekeeping |
| `migrate` | Applies database migrations, then exits; the API and worker start after it |
| `postgres` | The database, in the `pgdata` volume |
| `redis` | Rate limits, sign-in nonces and short-lived caches |

Metadata documents and exports are written to the `assets` volume and served by Caddy, so no
object storage account is needed. Setting the `R2_*` variables on the API moves them to
Cloudflare R2 instead.

## Requirements

- A server with Ubuntu 24.04, at least 1 GB of memory (2 GB builds faster) and 25 GB of disk.
  `setup.sh` adds 2 GB of swap so the website can be built on a 1 GB server.
- A domain whose DNS `A` record (and `www`, if wanted) points at the server's IPv4 address.
  Certificates are only issued once the record resolves to the server.

## First install

As root on the server:

```sh
git clone https://github.com/chronoseal/chronoseal /opt/chronoseal
cd /opt/chronoseal
sh deploy/setup.sh                 # swap, Docker, firewall, nightly backups, random keys
nano deploy/.env                   # set DOMAIN, and any optional values
sh deploy/update.sh                # builds and starts everything (the first build takes a while)
```

`deploy/.env` holds the generated keys and stays on the server. Keep a copy somewhere safe;
losing `WEBHOOK_SECRET_KEK` makes stored webhook secrets unreadable.

## Website hosted elsewhere

The website can run on a static or Next.js host while this server runs only the API, worker,
database and Redis on a subdomain. In `deploy/.env`:

```sh
DOMAIN=api.example.org          # this server; its DNS A record points here
SITE_DOMAIN=example.org         # where the website is
COMPOSE_PROFILES=               # empty: no website on this server
CADDYFILE=Caddyfile.api         # serve /v1 and /assets only
```

Build the website with `NEXT_PUBLIC_APP_URL=https://example.org`, `NEXT_PUBLIC_API_URL=https://example.org/v1`,
`API_ORIGIN=https://api.example.org` and `API_INTERNAL_URL=https://api.example.org/v1`. The website then forwards
`/v1` and `/assets` to the API server, so browsers only talk to the website's own address.

## Updating

```sh
cd /opt/chronoseal && sh deploy/update.sh
```

It pulls the checked-out branch, rebuilds the images one at a time and restarts what changed.
Migrations run before the API and worker start.

## Day to day

```sh
cd /opt/chronoseal/deploy
docker compose ps                  # what is running
docker compose logs -f api         # follow the API log (also: worker, web, caddy)
docker compose restart worker      # restart one service
sh backup.sh                       # take a database backup now
```

Backups are written to `/var/backups/chronoseal` at 03:30 UTC every night and the last 14 are
kept. They live on the same server, so copy them elsewhere from time to time. To restore one into
an empty database:

```sh
gunzip -c /var/backups/chronoseal/<file>.sql.gz | docker compose exec -T postgres psql -U chronoseal -d chronoseal
```

## Keepers

The worker's keepers do the permissionless upkeep (resolving, expiring, closing and settling) and pay
the gas for it. They stay off until `KEEPER_PRIVATE_KEY` is set in `deploy/.env`. Use a fresh
account that holds only a small amount of ETH for gas, never a wallet that holds funds or controls
the contracts, then run `docker compose up -d worker`.
