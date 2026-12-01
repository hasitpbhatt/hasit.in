import { Hono } from 'hono';
import type { Env } from './env';

import { trxApp } from './apps/trx';
import { portfolioApp } from './apps/portfolio';
import { freellmApp } from './apps/freellm';
import { pagesProxyApps, devcheapFunctionsApp, createPagesApiFallbackApp } from './apps/pages-proxy';
import { blogApp } from './apps/blog';
import { authRoutes } from './lib/auth/routes';
import {
  isPagesProxyApp,
  isLocalHostname,
  legacyAiHostRedirect,
  legacyQuizHostRedirect,
  legacyTrxHostRedirect,
  resolveAppKey,
  resolveSpaAssetPaths,
  type AppKey,
} from './lib/host-routing';
import { securityHeadersMiddleware } from './middleware/security-headers';

type AppEnv = { Bindings: Env };

/** Hostname -> app. One Worker serves every subdomain. */
const APP_ROUTES: Record<string, Hono<AppEnv>> = {
  trx: trxApp,
  trx2: trxApp,
  freellm: freellmApp,
  ...pagesProxyApps,
  devcheap: devcheapFunctionsApp,
  aiapi: new Hono<AppEnv>().all('*', (c) => c.env.AI_API.fetch(c.req.raw)),
  blog: blogApp,
  auth: authRoutes,
  '': portfolioApp,
};

const AUTH_PREFIX = '/auth';

function isPrivatePath(pathname: string): boolean {
  return pathname === '/apps'
    || pathname.startsWith('/apps/')
    || pathname === '/_spa'
    || pathname.startsWith('/_spa/');
}

function isApiPath(pathname: string): boolean {
  return pathname === '/health'
    || ['/api', '/v1', '/auth'].some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

// Create the main Hono app with security headers middleware
const app = new Hono<AppEnv>();

// Apply security headers to all responses
app.use('*', securityHeadersMiddleware());

app.all('*', async (c) => {
  const request = c.req.raw;
  const url = new URL(request.url);
  const env = c.env;

  // Use Host header for routing when available (critical for local dev with custom Host headers)
  const hostHeader = request.headers.get('Host');
  const effectiveHostname = hostHeader ? hostHeader.toLowerCase() : url.hostname.toLowerCase();

  const aiRedirect = legacyAiHostRedirect(url, effectiveHostname, env.ENVIRONMENT);
  if (aiRedirect) {
    return new Response(null, { status: 308, headers: { Location: aiRedirect } });
  }

  const trxRedirect = legacyTrxHostRedirect(url, effectiveHostname, env.ENVIRONMENT);
  if (trxRedirect) {
    return new Response(null, { status: 308, headers: { Location: trxRedirect } });
  }

  const quizRedirect = legacyQuizHostRedirect(url, effectiveHostname, env.ENVIRONMENT);
  if (quizRedirect) {
    return new Response(null, { status: 308, headers: { Location: quizRedirect } });
  }

  // Miniflare rewrites the request URL to the first custom_domain route when
  // running locally, so localhost needs an explicit app selector. In
  // production ENVIRONMENT is not "development" and this is always ignored.
  const devApp: AppKey | null =
    env.ENVIRONMENT === 'development'
      ? ((request.headers.get('X-Hasit-Dev-App') ?? 'trx') as AppKey)
      : null;
  const local = devApp !== null || isLocalHostname(effectiveHostname);

  // Locally the auth app is also reachable under /auth/* so a single origin
  // can exercise the whole surface (plan.md Phase 4 endpoint table).
  if (local && (url.pathname === AUTH_PREFIX || url.pathname.startsWith(`${AUTH_PREFIX}/`))) {
    const stripped = url.pathname.slice(AUTH_PREFIX.length) || '/';
    const target = new URL(stripped + url.search, url);
    const headers = new Headers(request.headers);
    headers.set('X-Hasit-App', 'auth');
    const forwarded = new Request(target, {
      method: request.method,
      headers,
      body: request.body,
    });
    return authRoutes.fetch(forwarded, env, c.executionCtx);
  }

  const appKey =
      devApp !== null && devApp in APP_ROUTES
        ? devApp
        : resolveAppKey(effectiveHostname, local);

  const staticFrontendApps: AppKey[] = ['quizify', 'airgap', 'validator', 'finance', 'games', 'devcheap'];
  if (staticFrontendApps.includes(appKey) && (request.method === 'GET' || request.method === 'HEAD')) {
    const staticPath = url.pathname === '/' || url.pathname.endsWith('/') || /\.[a-z0-9]+$/i.test(url.pathname);
    const usesApiFallback = ['quizify', 'finance'].includes(appKey);
    const staticAppPath = appKey === 'airgap'
      ? !url.pathname.startsWith('/api/')
      : appKey === 'validator'
        ? !url.pathname.startsWith('/api/')
        : staticPath;
    if (staticAppPath && (usesApiFallback || appKey === 'airgap' || appKey === 'validator' || appKey === 'games')) {
      const candidate = appKey === 'airgap'
        ? (url.pathname === '/' || url.pathname.endsWith('/') ? '/_spa/airgap/index.html' : `/_spa/airgap${url.pathname}`)
        : resolveSpaAssetPaths(appKey, url.pathname)[0];
      if (candidate) {
        const assetUrl = new URL(request.url);
        assetUrl.pathname = candidate;
        const staticResponse = await env.ASSETS.fetch(new Request(assetUrl, request));
        if (staticResponse.status !== 404) {
          const headers = new Headers(staticResponse.headers);
          headers.set('X-Hasit-App', appKey);
          return new Response(staticResponse.body, { status: staticResponse.status, statusText: staticResponse.statusText, headers });
        }
      }
    }
  }

  const pathname = url.pathname;
  if (isPrivatePath(pathname) && !isPagesProxyApp(appKey) && appKey !== 'aiapi') {
    return c.body(null, 404);
  }

  const isPageRequest = request.method === 'GET' || request.method === 'HEAD';
  if (isPageRequest && !isApiPath(pathname)) {
    for (const assetPath of resolveSpaAssetPaths(appKey, pathname)) {
      const assetUrl = new URL(request.url);
      assetUrl.pathname = assetPath;
      const spaResponse = await env.ASSETS.fetch(new Request(assetUrl, request));
      if (spaResponse.status !== 404) {
        const responseHeaders = new Headers(spaResponse.headers);
        responseHeaders.set('X-Hasit-App', appKey);
        return new Response(spaResponse.body, {
          status: spaResponse.status,
          statusText: spaResponse.statusText,
          headers: responseHeaders,
        });
      }
    }
  }

  const subApp = APP_ROUTES[appKey] ?? APP_ROUTES[''];

  // Request headers are immutable, so build a mutable copy first.
  const headers = new Headers(request.headers);
  headers.set('X-Hasit-Host', effectiveHostname);
  headers.set('X-Hasit-App', appKey);

  const appRequest = new Request(request, { headers });

  const response = await subApp.fetch(appRequest, env, c.executionCtx);

  // If the app returns 404, try serving from static Assets binding
  // (for custom domains where Assets binding isn't automatic).
  // Proxied apps own every path, so a 404 from them is authoritative.
  if (response.status === 404 && !isPagesProxyApp(appKey) && appKey !== 'aiapi') {
    const assetResponse = await env.ASSETS.fetch(request);
    if (assetResponse.status !== 404) {
      const responseHeaders = new Headers(assetResponse.headers);
      responseHeaders.set('X-Hasit-App', appKey);
      return new Response(assetResponse.body, {
        status: assetResponse.status,
        statusText: assetResponse.statusText,
        headers: responseHeaders,
      });
    }
  }

  if (appKey !== 'aiapi') {
    response.headers.set('X-Hasit-App', appKey);
  }
  return response;
});

export default app;

export { APP_ROUTES };
export { AuthState } from './lib/auth/auth-state';
export { RateLimiter } from './lib/rate-limiter';
