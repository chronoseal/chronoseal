import { describe, expect, it } from "vitest";
import { computeCommitment, encodePlaintext } from "@chronoseal/core";
import { generateDeliverySecret, sealForSubscriber } from "@chronoseal/sdk";
import { subscribeStep } from "@/components/wallet/SubscribeDialog";
import { openDelivery } from "@/lib/inbox";
import { deliveryPublicKey } from "@/lib/sealed";
import { sessionStep } from "@/lib/session";
import { nextSettleAction } from "@/lib/settle";
import { explainTxError } from "@/lib/tx";

const callBook = "0x00000000000000000000000000000000000000c1" as const;
const assetId = `0x${"11".repeat(32)}` as const;
const salt = `0x${"22".repeat(32)}` as const;

describe("wallet session", () => {
  const base = { connected: true, loginReady: true, authenticated: true, hasToken: true, meLoaded: true, ready: false, failed: false };
  it("starts a session right after the wallet logs in, with no extra step", () => {
    expect(sessionStep(base)).toBe("start");
  });
  it("waits for the session lookup, Privy and its identity token", () => {
    expect(sessionStep({ ...base, meLoaded: false })).toBe("wait");
    expect(sessionStep({ ...base, loginReady: false })).toBe("wait");
    expect(sessionStep({ ...base, hasToken: false })).toBe("wait");
  });
  it("asks to connect a wallet that is connected but not logged in", () => {
    expect(sessionStep({ ...base, authenticated: false, hasToken: false })).toBe("connect");
  });
  it("keeps an existing session and reports failures", () => {
    expect(sessionStep({ ...base, ready: true, authenticated: false })).toBe("ready");
    expect(sessionStep({ ...base, failed: true })).toBe("failed");
    expect(sessionStep({ ...base, connected: false })).toBe("none");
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
