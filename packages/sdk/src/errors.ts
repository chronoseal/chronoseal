export type ChronosealErrorCode =
  | "WRONG_CHAIN"
  | "CONFIG_MISMATCH"
  | "INSUFFICIENT_USDG"
  | "INSUFFICIENT_GAS"
  | "CONTRACT_REVERT"
  | "API_ERROR"
  | "DECRYPT_FAILED"
  | "COMMITMENT_MISMATCH"
  | "DRAND_UNAVAILABLE"
  | "INVALID_INPUT"
  | "MISSING_KEY"
  | "NOT_FOUND"
  | "SEQUENCER_DOWN";

export class ChronosealError extends Error {
  constructor(
    readonly code: ChronosealErrorCode,
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "ChronosealError";
  }
}

export const invalid = (message: string, details: Record<string, unknown> = {}) => new ChronosealError("INVALID_INPUT", message, details);
