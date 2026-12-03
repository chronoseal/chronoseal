import { describe, expect, it } from "vitest";
import { parseSiweMessage } from "viem/siwe";
import { computeCommitment, encodePlaintext } from "@chronoseal/core";
import { generateDeliverySecret, sealForSubscriber } from "@chronoseal/sdk";
import { subscribeStep } from "@/components/wallet/SubscribeDialog";
import { openDelivery } from "@/lib/inbox";
import { deliveryPublicKey } from "@/lib/sealed";
import { buildSignInMessage } from "@/lib/session";
import { nextSettleAction } from "@/lib/settle";
import { explainTxError } from "@/lib/tx";

const callBook = "0x00000000000000000000000000000000000000c1" as const;
const assetId = `0x${"11".repeat(32)}` as const;
const salt = `0x${"22".repeat(32)}` as const;

describe("sign-in message", () => {
  it("carries the API's domain, uri, statement and chain", () => {
    const now = new Date("2026-12-03T10:00:00Z");
    const msg = buildSignInMessage({
      address: "0x00000000000000000000000000000000000000aa",
      chainId: 4663,
      nonce: "abcdefgh12345678",
      signIn: { domain: "app.chronoseal.test", uri: "https://app.chronoseal.test", statement: "Sign in to Chronoseal. This does not send a transaction or cost gas." },
      now,
    });
    const m = parseSiweMessage(msg);
    expect(m).toMatchObject({ domain: "app.chronoseal.test", uri: "https://app.chronoseal.test", chainId: 4663, nonce: "abcdefgh12345678", version: "1" });
    expect(m.statement).toBe("Sign in to Chronoseal. This does not send a transaction or cost gas.");
    expect(m.expirationTime!.getTime() - m.issuedAt!.getTime()).toBe(10 * 60_000);
  });
});

describe("subscribe flow", () => {
  it("walks wallet, network, key, review, done", () => {
    expect(subscribeStep({ connected: false, onChain: false, hasKey: false, subId: null })).toBe("connect");
    expect(subscribeStep({ connected: true, onChain: false, hasKey: false, subId: null })).toBe("network");
    expect(subscribeStep({ connected: true, onChain: true, hasKey: false, subId: null })).toBe("key");
    expect(subscribeStep({ connected: true, onChain: true, hasKey: true, subId: null })).toBe("review");
    expect(subscribeStep({ connected: true, onChain: true, hasKey: true, subId: 4n })).toBe("done");
  });
});

describe("settlement", () => {
  it("follows close, count, finalize", () => {
    expect(nextSettleAction({ state: "ACTIVE", cursor: 0n, endSeq: 0n })).toBe("close");
    expect(nextSettleAction({ state: "CLOSED", cursor: 0n, endSeq: 0n })).toBe("accumulate");
    expect(nextSettleAction({ state: "ACCUMULATING", cursor: 3n, endSeq: 9n })).toBe("accumulate");
    expect(nextSettleAction({ state: "ACCUMULATING", cursor: 9n, endSeq: 9n })).toBe("finalize");
    expect(nextSettleAction({ state: "SETTLED", cursor: 9n, endSeq: 9n })).toBe("settled");
  });

  it("explains wallet and balance failures in plain words", () => {
    expect(explainTxError(new Error("User rejected the request."))).toMatch(/cancelled/);
    expect(explainTxError(new Error("insufficient funds for gas"))).toMatch(/ETH/);
    expect(explainTxError(new Error("something else"))).toMatch(/failed/);
  });
});

describe("inbox", () => {
  it("opens a delivery and checks it against the fingerprint", async () => {
    const secret = await generateDeliverySecret();
    const pt = encodePlaintext({ v: 1, channelId: 7n, assetId, probUpBps: 7200, salt });
    const commitment = computeCommitment({ chainId: 4663, callBook, channelId: 7n, assetId, probUpBps: 7200, salt });
    const row = { callId: "1", subId: "2", channelId: "7", ciphertext: await sealForSubscriber(deliveryPublicKey(secret), pt), receivedAt: "", commitment, committedAt: "" };
    expect(openDelivery(row, secret, 4663, callBook)).toMatchObject({ ok: true, probUpBps: 7200, verified: true });
    expect(openDelivery({ ...row, commitment: `0x${"00".repeat(32)}` }, secret, 4663, callBook)).toMatchObject({ ok: true, verified: false });
    expect(openDelivery({ ...row, channelId: "8" }, secret, 4663, callBook)).toMatchObject({ ok: true, verified: false });
    expect(openDelivery(row, await generateDeliverySecret(), 4663, callBook)).toMatchObject({ ok: false, reason: "WRONG_KEY" });
    expect(openDelivery({ ...row, ciphertext: null }, secret, 4663, callBook)).toMatchObject({ ok: false, reason: "NO_CIPHERTEXT" });
    const junk = await sealForSubscriber(deliveryPublicKey(secret), "not json");
    expect(openDelivery({ ...row, ciphertext: junk }, secret, 4663, callBook)).toMatchObject({ ok: false, reason: "MALFORMED" });
  });
});
