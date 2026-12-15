import { createHash } from "node:crypto";
import { parseGpcWithFingerprint, type GpcDialect, type GpcParseResult } from "./gpc-core";
export { readHeaderAccount, type GpcDialect, type GpcParseResult, type GpcPreviewEntry, type GpcEntryDisposition } from "./gpc-core";

function sha256(value: Uint8Array | string) {
  return createHash("sha256").update(value).digest("hex");
}

export function parseGpc(bytes: Uint8Array, options: { dialect?: GpcDialect; bankCode?: string } = {}): GpcParseResult {
  return parseGpcWithFingerprint(sha256, bytes, options);
}
