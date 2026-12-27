/**
 * Outbound fetches that leave this Worker.
 *
 * Three apps proxy user-supplied URLs (LLM validator, Quizify source import,
 * Interview JD import). Each used to carry its own private-range check, and
 * two of them had none at all. This module is the single gate: scheme, host,
 * redirects, timeout and response size are decided here, once.
 *
 * It is not a full SSRF defence — the runtime resolves DNS after this check,
 * so a public name that rebinds to a private IP is out of scope. It does stop
 * the accidental and the obvious: loopback, RFC1918, link-local/metadata,
 * CGNAT, IPv6 local, and internal suffixes.
 */

export type OutboundErrorCode =
  | 'invalid_url'
  | 'blocked_target'
  | 'timeout'
  | 'too_large'
  | 'upstream_error';

export interface OutboundFailure {
  ok: false;
  status: number;
  code: OutboundErrorCode;
  message: string;
}

export interface OpenUrlOptions {
  method?: string;
  headers?: HeadersInit;
  body?: BodyInit | null;
  timeoutMs?: number;
  maxRedirects?: number;
  /** Empty or undefined means "any public host". */
  allowedHosts?: readonly string[];
  /** Require HTTPS on the initial URL and every redirect hop. */
  httpsOnly?: boolean;
  signal?: AbortSignal;
}

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_REDIRECTS = 3;

/** Headers we never forward to an upstream, in either direction. */
const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'host',
  'content-length',
]);

const CREDENTIAL_HEADERS = ['authorization', 'x-api-key', 'cookie'];

/**
 * True when the host is an IP or hostname in reserved space. Covers IPv4
 * loopback/private/link-local/multicast/reserved ranges, IPv6 loopback,
 * unspecified, unique-local and link-local, plus well-known internal names.
 */
export function isPrivateHost(hostname: string): boolean {
  // Strip a trailing DNS dot (FQDN marker) before matching: `localhost.` and
  // `metadata.google.internal.` would otherwise slip past the exact/suffix
  // checks and reach loopback / cloud metadata.
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (host === '') return true;

  const exact = new Set([
    'localhost',
    'metadata',
    'metadata.google.internal',
    'instance-data',
    'instance-data.ec2.internal',
  ]);
  if (exact.has(host)) return true;
  if (
    host.endsWith('.internal')
    || host.endsWith('.local')
    || host.endsWith('.localhost')
    || host.endsWith('.localdomain')
    || host.endsWith('.lan')
    || host.endsWith('.home')
    || host.endsWith('.corp')
  ) {
    return true;
  }

  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return isPrivateIpv4(host);
  if (host.includes(':')) return isPrivateIpv6(host);
  return false;
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.');
  let n = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return false;
    const value = Number(part);
    if (value > 255) return false;
    n = n * 256 + value;
  }
  return (
    (n >= 0x00000000 && n <= 0x00ffffff) || // 0.0.0.0/8
    (n >= 0x0a000000 && n <= 0x0affffff) || // 10.0.0.0/8
    (n >= 0x64400000 && n <= 0x647fffff) || // 100.64.0.0/10 CGNAT
    (n >= 0x7f000000 && n <= 0x7fffffff) || // 127.0.0.0/8 loopback
    (n >= 0xa9fe0000 && n <= 0xa9feffff) || // 169.254.0.0/16 link-local / metadata
    (n >= 0xac100000 && n <= 0xac1fffff) || // 172.16.0.0/12
    (n >= 0xc0000000 && n <= 0xc00000ff) || // 192.0.0.0/24
    (n >= 0xc0000200 && n <= 0xc00002ff) || // 192.0.2.0/24 TEST-NET-1
    (n >= 0xc0a80000 && n <= 0xc0a8ffff) || // 192.168.0.0/16
    (n >= 0xc6120000 && n <= 0xc613ffff) || // 198.18.0.0/15 benchmark
    (n >= 0xc6336400 && n <= 0xc63364ff) || // 198.51.100.0/24 TEST-NET-2
    (n >= 0xcb007100 && n <= 0xcb0071ff) || // 203.0.113.0/24 TEST-NET-3
    (n >= 0xe0000000 && n <= 0xefffffff) || // 224.0.0.0/4 multicast
    (n >= 0xf0000000 && n <= 0xffffffff) // 240.0.0.0/4 reserved
  );
}

function isPrivateIpv6(host: string): boolean {
  const h = host.toLowerCase();
  if (h === '::' || h === '::1') return true;
  if (h.startsWith('fc') || h.startsWith('fd')) return true; // unique-local fc00::/7
  if (/^fe[89ab]/.test(h)) return true; // link-local fe80::/10
  const mapped = h.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (mapped) return isPrivateIpv4(mapped[1]); // IPv4-mapped ::ffff:a.b.c.d
  return false;
}

/** `ALLOWED_TARGETS` is a comma-separated list of hostnames or URLs. */
export function parseAllowedHosts(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      try {
        return (entry.includes('://') ? new URL(entry) : new URL(`https://${entry}`)).hostname.toLowerCase();
      } catch {
        return '';
      }
    })
    .filter(Boolean);
}

function hostAllowed(hostname: string, allowedHosts: readonly string[]): boolean {
  if (allowedHosts.length === 0) return true;
  // Normalize the same way as isPrivateHost so a trailing-dot target still
  // matches its allow-listed host.
  const host = hostname.toLowerCase().replace(/\.+$/, '');
  return allowedHosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
}

/** Returns a reason when the URL must not be fetched, or null when it may. */
export function checkTarget(url: URL, allowedHosts: readonly string[] = []): string | null {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return 'Only http(s) targets are allowed.';
  if (isPrivateHost(url.hostname)) return 'Target host is private or internal.';
  if (!hostAllowed(url.hostname, allowedHosts)) return 'Target is not in ALLOWED_TARGETS.';
  return null;
}

function sanitizedHeaders(headers: HeadersInit | undefined): Headers {
  const out = new Headers(headers);
  for (const name of HOP_BY_HOP) out.delete(name);
  return out;
}

/**
 * Fetches a user-supplied URL after validating every hop.
 *
 * The response body is returned unread (SSE and large bodies stay streamable);
 * use `readCapped` when the caller needs the text.
 */
export async function openPublicUrl(
  target: string,
  options: OpenUrlOptions = {},
): Promise<{ ok: true; response: Response; finalUrl: string } | OutboundFailure> {
  let current: URL;
  try {
    current = new URL(target);
  } catch {
    return { ok: false, status: 400, code: 'invalid_url', message: 'Target must be an absolute http(s) URL.' };
  }

  const allowedHosts = options.allowedHosts ?? [];
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  let method = (options.method ?? 'GET').toUpperCase();
  let body = options.body ?? null;
  let headers = sanitizedHeaders(options.headers);

  for (let hop = 0; ; hop += 1) {
    const blocked = checkTarget(current, allowedHosts);
    if (blocked) {
      return {
        ok: false,
        status: blocked.includes('ALLOWED_TARGETS') ? 403 : 403,
        code: 'blocked_target',
        message: blocked,
      };
    }
    if (options.httpsOnly && current.protocol !== 'https:') {
      return {
        ok: false,
        status: 403,
        code: 'blocked_target',
        message: 'HTTPS is required for this target.',
      };
    }

    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    let response: Response;
    try {
      response = await fetch(current.toString(), {
        method,
        headers,
        body: method === 'GET' || method === 'HEAD' ? null : body,
        redirect: 'manual',
        signal,
      });
    } catch (error) {
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      return {
        ok: false,
        status: timedOut ? 504 : 502,
        code: timedOut ? 'timeout' : 'upstream_error',
        message: timedOut ? 'The upstream request timed out.' : 'The upstream request failed.',
      };
    }

    const location = response.headers.get('location');
    const redirectStatus = response.status;
    const isRedirect = redirectStatus >= 300 && redirectStatus < 400 && location;
    if (!isRedirect) {
      return { ok: true, response, finalUrl: current.toString() };
    }
    if (hop >= maxRedirects) {
      await response.body?.cancel();
      return { ok: false, status: 502, code: 'upstream_error', message: 'Too many redirects.' };
    }

    let next: URL;
    try {
      next = new URL(location, current);
    } catch {
      await response.body?.cancel();
      return { ok: false, status: 502, code: 'invalid_url', message: 'The upstream redirected to an invalid URL.' };
    }
    await response.body?.cancel();

    // A cross-host redirect must never carry the caller's credentials along.
    if (next.origin !== current.origin) {
      headers = new Headers(headers);
      for (const name of CREDENTIAL_HEADERS) headers.delete(name);
    }

    // 303 (and 301/302 for POST) degrade to GET; 307/308 preserve the method.
    if (redirectStatus === 303 || ((redirectStatus === 301 || redirectStatus === 302) && method === 'POST')) {
      method = 'GET';
      body = null;
      headers.delete('content-type');
    }
    current = next;
  }
}

/** Reads a response body, refusing to buffer more than `maxBytes`. */
export async function readCapped(
  response: Response,
  maxBytes = 2 * 1024 * 1024,
): Promise<{ ok: true; text: string; truncated: boolean } | OutboundFailure> {
  if (!response.body) return { ok: true, text: '', truncated: false };

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      const remaining = maxBytes - total;
      if (remaining <= 0) {
        truncated = true;
        await reader.cancel();
        break;
      }
      const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      chunks.push(slice);
      total += slice.byteLength;
      if (slice.byteLength < value.byteLength) {
        truncated = true;
        await reader.cancel();
        break;
      }
    }
  } catch {
    await reader.cancel().catch(() => {});
    return { ok: false, status: 502, code: 'upstream_error', message: 'The upstream response failed mid-stream.' };
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, text: new TextDecoder().decode(merged), truncated };
}
