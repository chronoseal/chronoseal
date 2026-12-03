import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { hexToBytes } from "viem";
import { deliveryPublicKey, generateDeliverySecret, openSealed, sealForSubscriber } from "../src/keys.js";

// libsodium itself, as the reference implementation (its CommonJS build).
const sodium = createRequire(import.meta.url)("libsodium-wrappers") as typeof import("libsodium-wrappers");

describe("sealed boxes", () => {
  it("round-trips and only opens with the right secret", async () => {
    const secret = await generateDeliverySecret();
    const pub = await deliveryPublicKey(secret);
    expect(pub).toMatch(/^0x[0-9a-f]{64}$/);
    const ct = await sealForSubscriber(pub, '{"v":1}');
    expect(Buffer.from(ct, "base64")).toHaveLength(7 + 48);
    expect(await openSealed(secret, ct)).toBe('{"v":1}');
    await expect(openSealed(await generateDeliverySecret(), ct)).rejects.toMatchObject({ code: "DECRYPT_FAILED" });
    const tampered = Buffer.from(ct, "base64");
    tampered[40]! ^= 1;
    await expect(openSealed(secret, tampered.toString("base64"))).rejects.toMatchObject({ code: "DECRYPT_FAILED" });
    await expect(openSealed("0x12", ct)).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });

  it("is byte-compatible with libsodium in both directions", async () => {
    await sodium.ready;
    for (let i = 0; i < 20; i++) {
      const secret = await generateDeliverySecret();
      const sk = hexToBytes(secret);
      const pk = sodium.crypto_scalarmult_base(sk);
      expect(Buffer.from(pk).toString("hex")).toBe((await deliveryPublicKey(secret)).slice(2));
      const msg = `{"assetId":"0x${"ab".repeat(32)}","n":${i}}`;
      // ours -> libsodium
      const ours = Buffer.from(await sealForSubscriber(`0x${Buffer.from(pk).toString("hex")}`, msg), "base64");
      expect(sodium.to_string(sodium.crypto_box_seal_open(ours, pk, sk))).toBe(msg);
      // libsodium -> ours
      const theirs = sodium.crypto_box_seal(sodium.from_string(msg), pk);
      expect(await openSealed(secret, Buffer.from(theirs).toString("base64"))).toBe(msg);
    }
  });
});
