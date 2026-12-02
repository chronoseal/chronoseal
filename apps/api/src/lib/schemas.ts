import { z } from "zod";
import { HORIZONS, PERIODS } from "@chronoseal/core";

export const Address = z
  .string()
  .regex(/^0x[0-9a-fA-F]{40}$/, "must be a 20-byte 0x address")
  .transform((s) => s.toLowerCase());
export const Uint = z.string().regex(/^[0-9]{1,78}$/, "must be a decimal integer string");
export const UintParam = Uint.transform((s) => BigInt(s));
export const Hex32 = z.string().regex(/^0x[0-9a-fA-F]{64}$/, "must be 32 bytes of 0x hex");
export const Limit = (max = 100, def = 25) => z.coerce.number().int().min(1).max(max).default(def);
export const Cursor = z.string().max(200).optional();
export const IsoDate = z.iso.datetime({ offset: true }).transform((s) => new Date(s));

/** Accepts `?x=a&x=b` and `?x=a` alike. */
export const many = <T extends z.ZodType>(item: T, max: number) =>
  z.preprocess((v) => (v === undefined ? undefined : Array.isArray(v) ? v : [v]), z.array(item).max(max).optional());

export const BoolParam = z.enum(["true", "false"]).transform((v) => v === "true");
export const HorizonParam = z.coerce.number().refine((v) => (HORIZONS as readonly number[]).includes(v), `must be one of ${HORIZONS.join(", ")}`);
export const PeriodParam = z.coerce.number().refine((v) => (PERIODS as readonly number[]).includes(v), `must be one of ${PERIODS.join(", ")}`);
export const Verdict = z.enum(["SKILL", "NO_EVIDENCE_OF_SKILL", "NEGATIVE", "INSUFFICIENT"]);
export const CallStatus = z.enum(["COMMITTED", "RESOLVED", "VOID", "UNREVEALED"]);
export const SubState = z.enum(["ACTIVE", "CLOSED", "ACCUMULATING", "SETTLED"]);
