/**
 * Base64 encoding for flash-cookie payloads.
 *
 * `btoa` only accepts code points below U+0100 and throws `InvalidCharacterError`
 * on anything else. Flash messages are user-facing copy, so they routinely
 * contain typographic characters — em dashes, curly quotes — and any non-Latin
 * message will contain them too. Calling `btoa` on the raw JSON therefore threw
 * a 500 on the very request that was meant to explain a failure: an expired
 * session or a failed captcha crashed instead of reporting.
 *
 * These helpers encode the JSON to UTF-8 bytes first and base64 each byte, which
 * is the standard workaround. ASCII-only payloads produce byte-for-byte the same
 * string as plain `btoa`, so cookies already in a browser still decode.
 *
 * Kept in its own module with no imports so it can be unit-tested directly —
 * `session.ts` pulls in the JWT layer, which `node --test` cannot resolve.
 */

/** Base64 a string as its UTF-8 bytes. Safe for any Unicode input. */
export function encodeFlash(payload: string): string {
  const bytes = new TextEncoder().encode(payload);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** Inverse of `encodeFlash`. Throws on malformed base64, like `atob`. */
export function decodeFlash(data: string): string {
  const binary = atob(data);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}
