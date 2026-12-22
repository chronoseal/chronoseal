export type ErrorCode =
  | "VALIDATION_FAILED"
  | "UNAUTHENTICATED"
  | "SIWE_INVALID"
  | "NONCE_INVALID"
  | "PRIVY_INVALID"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CHANNEL_NOT_FOUND"
  | "CALL_NOT_FOUND"
  | "SUBSCRIPTION_NOT_FOUND"
  | "SELLER_NOT_FOUND"
  | "WEBHOOK_NOT_FOUND"
  | "SESSION_NOT_FOUND"
  | "CONFLICT"
  | "LIMIT_REACHED"
  | "PAYLOAD_TOO_LARGE"
  | "METADATA_SCHEMA"
  | "WEBHOOK_URL_INVALID"
  | "RATE_LIMITED"
  | "INTERNAL"
  | "SERVICE_UNAVAILABLE"
  | "INDEXER_BEHIND";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly details: Record<string, unknown> = {},
    readonly headers: Record<string, string> = {},
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export const notFound = (code: Extract<ErrorCode, `${string}NOT_FOUND`>, message: string) => new ApiError(404, code, message);
export const forbidden = (message = "You do not have access to this resource.") => new ApiError(403, "FORBIDDEN", message);
export const unauthenticated = (message = "Sign in to continue.") => new ApiError(401, "UNAUTHENTICATED", message);
