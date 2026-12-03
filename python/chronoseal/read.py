from __future__ import annotations


class ReadApi:
    """Public reads from the API. Records are computed from the chain; check them with `verify`."""

    def __init__(self, cs):
        self.cs = cs

    def config(self) -> dict:
        return self.cs.config

    def assets(self) -> dict:
        return self.cs.api.get("/assets")

    def channels(self, **query) -> dict:
        return self.cs.api.get("/channels", query)

    def channel(self, channel_id: int) -> dict:
        return self.cs.api.get(f"/channels/{channel_id}")

    def channel_calls(self, channel_id: int, **query) -> dict:
        return self.cs.api.get(f"/channels/{channel_id}/calls", query)

    def call(self, call_id: int) -> dict:
        return self.cs.api.get(f"/calls/{call_id}")
