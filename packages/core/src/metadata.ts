/**
 * Channel and seller profile documents. They are plain text only, stored content-addressed, and
 * their keccak256 is committed onchain (channels) or recorded by the API (profiles).
 */

export const METADATA_MAX_BYTES = 8 * 1024;

export interface ChannelMetadata {
  schema: "chronoseal.channel.v1";
  name: string;
  description: string;
  methodology?: string;
  website?: string;
  contact?: string;
}

export interface SellerProfile {
  schema: "chronoseal.seller.v1";
  displayName: string;
  bio: string;
  website?: string;
}

export type MetadataDocument = ChannelMetadata | SellerProfile;

export type MetadataResult = { ok: true; value: MetadataDocument } | { ok: false; issues: string[] };

const CHANNEL_FIELDS = new Set(["schema", "name", "description", "methodology", "website", "contact"]);
const SELLER_FIELDS = new Set(["schema", "displayName", "bio", "website"]);

function text(o: Record<string, unknown>, key: string, min: number, max: number, required: boolean, issues: string[]): string | undefined {
  const v = o[key];
  if (v === undefined) {
    if (required) issues.push(`${key} is required`);
    return undefined;
  }
  if (typeof v !== "string") {
    issues.push(`${key} must be a string`);
    return undefined;
  }
  const len = [...v].length;
  if (len < min || len > max) issues.push(`${key} must be ${min} to ${max} characters`);
  // Control characters other than tab and newlines are not allowed in display text.
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(v)) issues.push(`${key} contains control characters`);
  return v;
}

function httpsUrl(o: Record<string, unknown>, key: string, issues: string[]): string | undefined {
  const v = text(o, key, 1, 300, false, issues);
  if (v === undefined) return undefined;
  try {
    if (new URL(v).protocol !== "https:") issues.push(`${key} must be an https URL`);
  } catch {
    issues.push(`${key} must be an https URL`);
  }
  return v;
}

/** Validates a parsed metadata document of either kind. Unknown keys are rejected. */
export function validateMetadata(raw: unknown): MetadataResult {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { ok: false, issues: ["document must be a JSON object"] };
  const o = raw as Record<string, unknown>;
  const issues: string[] = [];
  if (o.schema === "chronoseal.channel.v1") {
    for (const k of Object.keys(o)) if (!CHANNEL_FIELDS.has(k)) issues.push(`unknown field ${k}`);
    const name = text(o, "name", 3, 60, true, issues);
    const description = text(o, "description", 0, 600, false, issues) ?? "";
    const methodology = text(o, "methodology", 0, 2000, false, issues);
    const website = httpsUrl(o, "website", issues);
    const contact = text(o, "contact", 0, 120, false, issues);
    if (name !== undefined && name.trim().length < 3) issues.push("name must be 3 to 60 characters");
    if (issues.length) return { ok: false, issues };
    const value: ChannelMetadata = { schema: "chronoseal.channel.v1", name: name!.trim(), description };
    if (methodology !== undefined) value.methodology = methodology;
    if (website !== undefined) value.website = website;
    if (contact !== undefined) value.contact = contact;
    return { ok: true, value };
  }
  if (o.schema === "chronoseal.seller.v1") {
    for (const k of Object.keys(o)) if (!SELLER_FIELDS.has(k)) issues.push(`unknown field ${k}`);
    const displayName = text(o, "displayName", 3, 40, true, issues);
    const bio = text(o, "bio", 0, 400, false, issues) ?? "";
    const website = httpsUrl(o, "website", issues);
    if (displayName !== undefined && displayName.trim().length < 3) issues.push("displayName must be 3 to 40 characters");
    if (issues.length) return { ok: false, issues };
    const value: SellerProfile = { schema: "chronoseal.seller.v1", displayName: displayName!.trim(), bio };
    if (website !== undefined) value.website = website;
    return { ok: true, value };
  }
  return { ok: false, issues: ['schema must be "chronoseal.channel.v1" or "chronoseal.seller.v1"'] };
}

/** Parses bytes fetched from a metadata URI. */
export function parseMetadataBytes(bytes: Uint8Array): MetadataResult {
  if (bytes.length > METADATA_MAX_BYTES) return { ok: false, issues: [`document is larger than ${METADATA_MAX_BYTES} bytes`] };
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return { ok: false, issues: ["document is not valid UTF-8 JSON"] };
  }
  return validateMetadata(raw);
}
