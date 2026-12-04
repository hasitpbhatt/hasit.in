import type { AppKey } from './host-routing.ts';

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

/** Headers added by the host router must not leak to an upstream app. */
const INTERNAL = new Set(['host', 'x-hasit-host', 'x-hasit-app', 'x-hasit-dev-app']);

function copyHeaders(source: Headers, skip: Set<string> = new Set()): Headers {
  const out = new Headers();
  source.forEach((value, key) => {
    const name = key.toLowerCase();
    if (HOP_BY_HOP.has(name) || skip.has(name)) return;
    out.append(key, value);
  });
  return out;
}

/**
 * Keep legacy Pages applications reachable through the unified Worker while
 * preserving their function routes, redirects, cookies, and static assets.
 */
export async function proxyPages(
  request: Request,
  origin: string,
  app: Exclude<AppKey, '' | 'trx' | 'freellm' | 'fitness' | 'blog' | 'auth' | 'aiapi'>,
): Promise<Response> {
  const incoming = new URL(request.url);
  const target = new URL(`${incoming.pathname}${incoming.search}`, origin);
  const hasBody = request.method !== 'GET' && request.method !== 'HEAD';

  const init: RequestInit & { duplex?: 'half' } = {
    method: request.method,
    headers: copyHeaders(request.headers, INTERNAL),
    body: hasBody ? request.body : undefined,
    redirect: 'manual',
  };
  if (hasBody) init.duplex = 'half';

  const upstream = await fetch(new Request(target.toString(), init));
  const headers = copyHeaders(upstream.headers);
  if (!headers.has('Strict-Transport-Security')) {
    headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
  }
  headers.set('X-Hasit-App', app);

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers,
  });
}
