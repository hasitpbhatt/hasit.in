/**
 * Content-Security-Policy, defined once.
 *
 * Two layers can send this header: the Worker middleware (which is what
 * actually runs today, because `run_worker_first = true` sends every request
 * through `src/index.ts`) and Cloudflare's `public/_headers` file (a fallback
 * for static assets served without the Worker). Two hand-maintained copies had
 * already drifted, so the policy lives here as data and both layers are
 * generated from it — `tests/csp-parity.test.ts` fails if `_headers` diverges.
 *
 * Adding a host is a deliberate act: it widens what an injected script could
 * reach on every subdomain at once. Add it here, regenerate, and explain why.
 *
 * Ad-serving hosts are grouped with their reason. A policy that permits the
 * AdSense loader but not the hosts the loader then calls produces the worst
 * outcome available: the script runs, the slots reserve space, and every
 * fill/verification request is blocked, so the page shows "unfilled" forever
 * while still costing the layout. AdSense has no mode that pays without these.
 */

/** Directives in the order browsers see them. `default-src` must stay first. */
export const CSP_DIRECTIVES: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['default-src', ["'self'"]],
  [
    'script-src',
    [
      "'self'",
      "'unsafe-inline'",
      "'unsafe-eval'",
      'https://cdn.tailwindcss.com',
      'https://cdnjs.cloudflare.com',
      'https://cdn.jsdelivr.net',
      'https://challenges.cloudflare.com',
      'https://fonts.googleapis.com',
      'https://fonts.gstatic.com',
      'https://ajax.googleapis.com',
      'https://files.coinmarketcap.com',
      // AdSense serving + the CMP it injects. Without fundingchoicesmessages
      // Google cannot record consent, so EEA/UK traffic gets no personalized
      // ads and the rest of the world loses the consent signal too.
      'https://pagead2.googlesyndication.com',
      'https://*.googlesyndication.com',
      'https://*.doubleclick.net',
      'https://googleads.g.doubleclick.net',
      'https://fundingchoicesmessages.google.com',
      // AdSense's traffic-quality (SODAR) script, served from a numbered host.
      'https://*.adtrafficquality.google',
      // Cloudflare Web Analytics: injected by the edge on every Worker
      // response, so leaving it out only breaks our own RUM data.
      'https://static.cloudflareinsights.com',
      'https://www.googletagmanager.com',
      'https://www.google-analytics.com',
      'https://apis.google.com',
      'https://accounts.google.com',
    ],
  ],
  [
    'style-src',
    [
      "'self'",
      "'unsafe-inline'",
      'https://cdn.tailwindcss.com',
      'https://cdnjs.cloudflare.com',
      // The faucet page loads Bootstrap 3 from jsDelivr; without this the
      // col-md-* and panel classes render unstyled on a live page.
      'https://cdn.jsdelivr.net',
      'https://fonts.googleapis.com',
    ],
  ],
  ['font-src', ["'self'", 'https://fonts.gstatic.com', 'https://cdnjs.cloudflare.com', 'https://cdn.jsdelivr.net', 'data:']],
  [
    'img-src',
    [
      "'self'",
      'data:',
      'blob:',
      'https:',
      'https://raw.githubusercontent.com',
      'https://cdnjs.cloudflare.com',
      'https://s2.coinmarketcap.com',
      'https://files.coinmarketcap.com',
      'https://www.google-analytics.com',
      'https://pagead2.googlesyndication.com',
      'https://*.googlesyndication.com',
      'https://*.doubleclick.net',
      'https://tpc.googlesyndication.com',
      'https://*.googleusercontent.com',
    ],
  ],
  [
    'connect-src',
    [
      "'self'",
      'https://ai.hasit.in',
      'https://freellm.hasit.in',
      'https://api.hasit.in',
      'https://auth.hasit.in',
      'https://3rdparty-apis.coinmarketcap.com',
      'https://widgets.coinmarketcap.com',
      'https://raw.githubusercontent.com',
      'https://www.googleapis.com',
      'https://oauth2.googleapis.com',
      'https://accounts.google.com',
      'https://*.googleapis.com',
      'wss://*.googleapis.com',
      // GA4 sends beacons to the regional collector, never to
      // www.google-analytics.com, so this host is mandatory for any pageview
      // to be recorded at all.
      'https://*.google-analytics.com',
      'https://*.analytics.google.com',
      'https://www.googletagmanager.com',
      // AdSense fill, click, and traffic-quality (SODAR) verification. The
      // adtrafficquality domain is new enough that many policies miss it; when
      // it is blocked AdSense marks the inventory unverifiable and stops
      // serving on it.
      'https://pagead2.googlesyndication.com',
      'https://*.googlesyndication.com',
      'https://*.doubleclick.net',
      'https://*.adtrafficquality.google',
      'https://fundingchoicesmessages.google.com',
      'https://ep1.adtrafficquality.google',
    ],
  ],
  [
    'frame-src',
    [
      "'self'",
      'https://challenges.cloudflare.com',
      'https://www.google.com',
      'https://accounts.google.com',
      'https://www.youtube.com',
      'https://tpc.googlesyndication.com',
      'https://*.googlesyndication.com',
      'https://*.doubleclick.net',
      // SODAR renders its verification inside an iframe on a numbered host.
      'https://*.adtrafficquality.google',
      'https://fundingchoicesmessages.google.com',
    ],
  ],
  ['frame-ancestors', ["'none'"]],
  ['base-uri', ["'self'"]],
  ['form-action', ["'self'"]],
  ['object-src', ["'none'"]],
  ['upgrade-insecure-requests', []],
];

/** The header value both layers must send. */
export function buildCsp(): string {
  return CSP_DIRECTIVES.map(([name, values]) =>
    values.length ? `${name} ${values.join(' ')}` : name,
  ).join('; ');
}

/** Directives as a name -> sorted source list map, for structural comparison. */
export function cspMap(policy: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of policy.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const [name, ...rest] = trimmed.split(/\s+/);
    out[name] = rest.sort().join(' ');
  }
  return out;
}

/** Security headers that are identical on every response, as `[name, value]`. */
export const STATIC_SECURITY_HEADERS: ReadonlyArray<readonly [string, string]> = [
  ['Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload'],
  ['X-Frame-Options', 'DENY'],
  ['X-Content-Type-Options', 'nosniff'],
  ['Referrer-Policy', 'strict-origin-when-cross-origin'],
  [
    'Permissions-Policy',
    [
      'accelerometer=()',
      'ambient-light-sensor=()',
      'autoplay=(self)',
      'battery=()',
      'camera=()',
      'cross-origin-isolated=()',
      'display-capture=()',
      'document-domain=()',
      'encrypted-media=(self)',
      'execution-while-not-rendered=()',
      'execution-while-out-of-viewport=()',
      'fullscreen=(self)',
      'gamepad=()',
      'geolocation=()',
      'gyroscope=()',
      'hid=()',
      'identity-credentials-get=()',
      'idle-detection=()',
      'local-fonts=()',
      'magnetometer=()',
      'microphone=()',
      'midi=()',
      'otp-credentials=()',
      'payment=(self)',
      'picture-in-picture=()',
      'publickey-credentials-create=()',
      'publickey-credentials-get=()',
      'screen-wake-lock=()',
      'serial=()',
      'speaker-selection=()',
      'storage-access=()',
      'usb=()',
      'web-share=(self)',
      'window-management=()',
      'xr-spatial-tracking=()',
    ].join(', '),
  ],
  ['Cross-Origin-Opener-Policy', 'same-origin'],
  ['Cross-Origin-Resource-Policy', 'same-origin'],
  ['X-DNS-Prefetch-Control', 'off'],
];
