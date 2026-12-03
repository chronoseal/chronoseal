import { describe, expect, it } from "vitest";
import { REDACTED, scrubEvent, scrubText, scrubValue } from "../src/scrub.js";

describe("scrubText", () => {
  it("removes secrets, tokens, emails, IPs, home paths and long hex", () => {
    const key = `0x${"ab".repeat(32)}`;
    const s = scrubText(
      `privateKey=${key} token: abc.def Bearer eyJhbGciOi.x.y mail me@example.com from 203.0.113.9 in /home/someone tx ${key}`,
    );
    expect(s).not.toContain("ab".repeat(32));
    expect(s).toContain(`privateKey=${REDACTED}`);
    expect(s).toContain(`token: ${REDACTED}`);
    expect(s).toContain(`Bearer ${REDACTED}`);
    expect(s).not.toContain("me@example.com");
    expect(s).not.toContain("203.0.113.9");
    expect(s).not.toContain("someone");
    expect(s).toContain("0xabababab…");
  });

  it("keeps addresses and ordinary text", () => {
    expect(scrubText("channel 12 seller 0x00000000000000000000000000000000000000aa reverted")).toBe("channel 12 seller 0x00000000000000000000000000000000000000aa reverted");
  });
});

describe("scrubValue", () => {
  it("drops values under secret-looking keys, recursively", () => {
    expect(scrubValue({ a: 1, nested: { secret: "x", list: ["me@example.com"] }, Authorization: "Bearer x" })).toEqual({
      a: 1,
      nested: { secret: REDACTED, list: [REDACTED] },
      Authorization: REDACTED,
    });
  });
});

describe("scrubEvent", () => {
  it("drops request, user and host, and scrubs messages and frames", () => {
    const e = scrubEvent({
      request: { cookies: { cs_session: "x" } },
      user: { ip_address: "203.0.113.9" },
      server_name: "box-1",
      message: "failed for me@example.com",
      exception: { values: [{ value: "password=hunter2", stacktrace: { frames: [{ filename: "/home/someone", vars: { k: "v" } }] } }] },
      breadcrumbs: [{ message: "GET 203.0.113.9" }],
      extra: { kek: "abcd", job: "prune" },
    });
    expect(e.request).toBeUndefined();
    expect(e.user).toBeUndefined();
    expect(e.server_name).toBeUndefined();
    expect(e.message).toBe(`failed for ${REDACTED}`);
    expect(e.exception!.values![0]!.value).toBe(`password=${REDACTED}`);
    expect(e.exception!.values![0]!.stacktrace!.frames![0]).toEqual({ filename: REDACTED });
    expect(e.breadcrumbs![0]!.message).toBe(`GET ${REDACTED}`);
    expect(e.extra).toEqual({ kek: REDACTED, job: "prune" });
  });
});
