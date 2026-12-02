# Guard configuration

- `allowed-addresses.txt` lists the only addresses that may appear in the repository.
- `allowed-email-domains.txt` lists the project's own email domains.
- `denylist.txt` is local and never committed. Put private terms in it, one per line. CI reads the same list from the `GUARD_DENYLIST` secret.
