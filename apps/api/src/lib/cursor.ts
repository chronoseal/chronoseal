import { ApiError } from "./errors.js";

/** Opaque pagination cursor: base64url of a small JSON array of sort-key values. */
export function encodeCursor(values: (string | number)[]): string {
  return Buffer.from(JSON.stringify(values)).toString("base64url");
}

export function decodeCursor(cursor: string | undefined, arity: number): string[] | undefined {
  if (cursor === undefined || cursor === "") return undefined;
  try {
    const v = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as unknown;
    if (Array.isArray(v) && v.length === arity && v.every((x) => typeof x === "string" || typeof x === "number")) return v.map(String);
  } catch {
    // fall through
  }
  throw new ApiError(400, "VALIDATION_FAILED", "The cursor is not valid.", { issues: [{ path: ["cursor"], message: "invalid cursor" }] });
}

/** Splits `limit + 1` fetched rows into a page and the cursor of the next page. */
export function page<T>(rows: T[], limit: number, key: (row: T) => (string | number)[]): { data: T[]; nextCursor: string | null } {
  const more = rows.length > limit;
  const data = more ? rows.slice(0, limit) : rows;
  return { data, nextCursor: more ? encodeCursor(key(data[data.length - 1]!)) : null };
}
