import { describe, expect, it } from "vitest";
import { METADATA_MAX_BYTES, parseMetadataBytes, validateMetadata } from "../src/metadata.js";

describe("metadata documents", () => {
  it("accepts a channel document and trims the name", () => {
    const r = validateMetadata({ schema: "chronoseal.channel.v1", name: "  Momentum 4h ", description: "Two lines\nof text", website: "https://example.com" });
    expect(r).toEqual({ ok: true, value: { schema: "chronoseal.channel.v1", name: "Momentum 4h", description: "Two lines\nof text", website: "https://example.com" } });
  });

  it("accepts a seller profile", () => {
    expect(validateMetadata({ schema: "chronoseal.seller.v1", displayName: "Northbound", bio: "" }).ok).toBe(true);
  });

  it.each([
    [{ schema: "chronoseal.channel.v1", name: "ab" }, /name/],
    [{ schema: "chronoseal.channel.v1", name: "x".repeat(61) }, /name/],
    [{ schema: "chronoseal.channel.v1", name: "Valid", description: "x".repeat(601) }, /description/],
    [{ schema: "chronoseal.channel.v1", name: "Valid", website: "http://example.com" }, /https/],
    [{ schema: "chronoseal.channel.v1", name: "Valid", website: "javascript:alert(1)" }, /https/],
    [{ schema: "chronoseal.channel.v1", name: "Valid", extra: 1 }, /unknown field extra/],
    [{ schema: "chronoseal.channel.v1", name: "Bad\u0007bell" }, /control/],
    [{ schema: "chronoseal.channel.v1", name: 5 }, /string/],
    [{ schema: "other" }, /schema/],
    [[], /object/],
  ])("rejects %j", (doc, msg) => {
    const r = validateMetadata(doc);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.join("; ")).toMatch(msg);
  });

  it("keeps markup as text rather than rejecting it (it is never rendered as HTML)", () => {
    const r = validateMetadata({ schema: "chronoseal.channel.v1", name: "<script>x</script>" });
    expect(r.ok).toBe(true);
  });

  it("parses bytes with a size limit and strict UTF-8", () => {
    const ok = new TextEncoder().encode(JSON.stringify({ schema: "chronoseal.seller.v1", displayName: "Abc" }));
    expect(parseMetadataBytes(ok).ok).toBe(true);
    expect(parseMetadataBytes(new Uint8Array([0xff, 0xfe])).ok).toBe(false);
    expect(parseMetadataBytes(new Uint8Array(METADATA_MAX_BYTES + 1)).ok).toBe(false);
  });
});
