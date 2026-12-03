from __future__ import annotations

import json
from typing import Any, Callable, Iterator

import httpx

from .errors import ChronosealError


class ApiClient:
    """JSON client for the Chronoseal API with a bearer session that renews itself once on 401."""

    def __init__(self, base_url: str, sign_in: Callable[[], str] | None = None, http: httpx.Client | None = None):
        self.base_url = base_url.rstrip("/")
        self.sign_in = sign_in
        self.token: str | None = None
        self.http = http or httpx.Client(timeout=30)

    def _headers(self, auth: bool) -> dict:
        h = {"accept": "application/json"}
        if auth and self.token:
            h["authorization"] = f"Bearer {self.token}"
        return h

    def request(self, method: str, path: str, *, query: dict | None = None, body: Any = None, auth: bool = False) -> Any:
        params = [(k, str(x).lower() if isinstance(x, bool) else str(x)) for k, v in (query or {}).items() if v is not None for x in (v if isinstance(v, list) else [v])]
        if auth and not self.token and self.sign_in:
            self.token = self.sign_in()
        send = lambda: self.http.request(method, self.base_url + path, params=params, json=body, headers=self._headers(auth))  # noqa: E731
        r = send()
        if r.status_code == 401 and auth and self.sign_in:
            self.token = self.sign_in()
            r = send()
        data = r.json() if r.content else None
        if r.status_code >= 400:
            e = (data or {}).get("error", {}) if isinstance(data, dict) else {}
            raise ChronosealError("API_ERROR", e.get("message", f"HTTP {r.status_code}"), {"status": r.status_code, "apiCode": e.get("code"), "apiDetails": e.get("details"), "requestId": e.get("requestId")})
        return data

    def get(self, path: str, query: dict | None = None, auth: bool = False) -> Any:
        return self.request("GET", path, query=query, auth=auth)

    def post(self, path: str, body: Any, auth: bool = True) -> Any:
        return self.request("POST", path, body=body, auth=auth)

    def events(self, path: str) -> Iterator[tuple[str, str]]:
        """Server-sent events from a signed-in stream, as (event, data) pairs."""
        if not self.token and self.sign_in:
            self.token = self.sign_in()
        with httpx.Client(timeout=httpx.Timeout(30, read=None)) as h:
            with h.stream("GET", self.base_url + path, headers={"accept": "text/event-stream", "authorization": f"Bearer {self.token}"}) as r:
                if r.status_code == 401 and self.sign_in:
                    self.token = None
                    raise ChronosealError("API_ERROR", "Session expired", {"status": 401})
                if r.status_code >= 400:
                    raise ChronosealError("API_ERROR", f"Stream failed with HTTP {r.status_code}", {"status": r.status_code})
                event, data = "message", []
                for line in r.iter_lines():
                    if line == "":
                        if data:
                            yield event, "\n".join(data)
                        event, data = "message", []
                    elif line.startswith(":"):
                        continue
                    else:
                        k, _, v = line.partition(":")
                        v = v[1:] if v.startswith(" ") else v
                        if k == "event":
                            event = v
                        elif k == "data":
                            data.append(v)


def dumps(v: Any) -> str:
    return json.dumps(v, default=str)
