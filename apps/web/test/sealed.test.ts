import { describe, expect, it } from "vitest";
import { deliveryPublicKey as sdkPublicKey, generateDeliverySecret, sealForSubscriber } from "@chronoseal/sdk";
import { DeliveryKeyError, deliveryKeyMessage, deliveryPublicKey, openSealed, secretFromSignature } from "@/lib/sealed";

describe("browser sealed box", () => {
  it("opens what the SDK seals and agrees on the public key", async () => {
    const secret = await generateDeliverySecret();
    expect(deliveryPublicKey(secret)).toBe(await sdkPublicKey(secret));
    const box = await sealForSubscriber(deliveryPublicKey(secret), '{"v":1,"probUpBps":7200}');
    expect(openSealed(secret, box)).toBe('{"v":1,"probUpBps":7200}');
  });

  it("refuses the wrong key and malformed input", async () => {
    const a = await generateDeliverySecret();
    const b = await generateDeliverySecret();
    const box = await sealForSubscriber(deliveryPublicKey(a), "hello");
    expect(() => openSealed(b, box)).toThrow(DeliveryKeyError);
    expect(() => openSealed(a, "AAAA")).toThrow(DeliveryKeyError);
    expect(() => deliveryPublicKey("0x1234")).toThrow(DeliveryKeyError);
  });

  it("derives the same secret from the same signature", () => {
    const sig = `0x${"ab".repeat(65)}` as const;
    expect(secretFromSignature(sig)).toBe(secretFromSignature(sig));
    expect(secretFromSignature(sig)).toMatch(/^0x[0-9a-f]{64}$/);
    expect(() => secretFromSignature("0x12")).toThrow(DeliveryKeyError);
    expect(deliveryKeyMessage("chronoseal.example", 4663)).toContain("Chain ID: 4663");
  });
});
