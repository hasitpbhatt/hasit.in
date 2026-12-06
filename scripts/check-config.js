#!/usr/bin/env node
// Guard against configuration drift.
//
// 1. Secrets must never live in wrangler.toml [vars].
// 2. public/ads.txt must advertise the publisher id from ADSENSE_CLIENT.
// 3. [assets] html_handling must be "none" so the SPA shell rewrite works.
// 4. public/_headers must be the generated output of src/lib/csp.ts.
//
// Run with: npm run check:config

import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';

const root = process.cwd();
const toml = fs.readFileSync(path.join(root, 'wrangler.toml'), 'utf8');
const adsTxtPath = path.join(root, 'public', 'ads.txt');

const errors = [];

const varsSection = toml.match(/\[vars\]([\s\S]*?)(?=\n\[|$)/)?.[1] ?? '';

const FORBIDDEN_IN_VARS = [
  'GOOGLE_CLIENT_SECRET',
  'TURNSTILE_SECRET',
  'FAUCETPAY_API_KEY',
  'FAUCETPAY_USER_TOKEN',
  'JWT_PRIVATE_KEY',
  'JWT_PUBLIC_KEY',
];

for (const key of FORBIDDEN_IN_VARS) {
  if (new RegExp(`^\\s*${key}\\s*=`, 'm').test(varsSection)) {
    errors.push(`secret "${key}" must not be in [vars] - use: wrangler secret put ${key}`);
  }
}

const adsenseClient = toml.match(/^\s*ADSENSE_CLIENT\s*=\s*"([^"]*)"/m)?.[1]?.trim();

// 3. Asset handling must stay compatible with the Worker's SPA rewrite.
//
// The Worker serves app shells by fetching /_spa/<app>/index.html through the
// ASSETS binding. Any html_handling other than "none" turns that fetch into a
// 307 to the directory URL, which leaks the private /_spa/ prefix and breaks
// every SPA subdomain. See the comment in wrangler.toml.
const assetsSection = toml.match(/\[assets\]([\s\S]*?)(?=\n\[|$)/)?.[1] ?? '';

if (!assetsSection) {
  errors.push('[assets] section is missing from wrangler.toml');
} else {
  const htmlHandling = assetsSection.match(/^\s*html_handling\s*=\s*"([^"]*)"/m)?.[1];

  if (htmlHandling !== 'none') {
    errors.push(
      `[assets] html_handling must be "none" (found ${htmlHandling === undefined ? 'the default' : `"${htmlHandling}"`}): ` +
        'any other value makes ASSETS.fetch("/_spa/<app>/index.html") answer 307 instead of the SPA shell'
    );
  }

  const notFoundHandling = assetsSection.match(/^\s*not_found_handling\s*=\s*"([^"]*)"/m)?.[1];

  if (notFoundHandling === 'single-page-application') {
    errors.push(
      '[assets] not_found_handling must not be "single-page-application": ' +
        'asset misses must reach the Worker so it can pick the app for the hostname'
    );
  }
}

if (!adsenseClient) {
  errors.push('ADSENSE_CLIENT is missing from wrangler.toml [vars]');
} else if (!fs.existsSync(adsTxtPath)) {
  errors.push('public/ads.txt is missing');
} else {
  const publisherId = adsenseClient.replace(/^ca-/, '');
  const adsTxt = fs.readFileSync(adsTxtPath, 'utf8');
  if (!adsTxt.includes(publisherId)) {
    errors.push(
      `public/ads.txt does not advertise "${publisherId}" (ADSENSE_CLIENT=${adsenseClient})`
    );
  }
}

if (errors.length > 0) {
  for (const error of errors) console.error(`✖ ${error}`);
  process.exit(1);
}

// 4. public/_headers must stay generated from src/lib/csp.ts.
//
// The policy had two hand-maintained copies that drifted (different
// connect-src, img-src and frame-src). The committed file must be the exact
// output of the generator, so a deploy can never ship a stale policy.
{
  const headersPath = path.join(root, 'public', '_headers');
  const before = fs.existsSync(headersPath) ? fs.readFileSync(headersPath, 'utf8') : null;
  if (before === null) {
    errors.push('public/_headers is missing - run: npm run gen:headers');
  } else {
    execFileSync(process.execPath, [path.join(root, 'scripts', 'gen-headers.js')], {
      cwd: root,
      stdio: 'pipe',
    });
    // Normalise line endings: a Windows checkout has CRLF, the generator writes LF.
    const normalize = (text) => text.replace(/\r\n/g, '\n');
    if (normalize(fs.readFileSync(headersPath, 'utf8')) !== normalize(before)) {
      // Restore the committed file so the working tree is not left modified.
      fs.writeFileSync(headersPath, before);
      errors.push('public/_headers is stale - run: npm run gen:headers');
    }
  }
}

if (errors.length > 0) {
  for (const error of errors) console.error(`✖ ${error}`);
  process.exit(1);
}

// 5. The theme head block in each static app shell must match src/lib/theme.ts.
//
// Five hand-rolled anti-flicker scripts had quietly diverged (some set
// data-theme, some did not). The block is generated now; a stale copy would
// bring back the flash-of-wrong-theme on that one host. Compared in memory so
// this check never leaves the working tree modified.
{
  const { APP_SHELLS, applyThemeHead, readShell } = await import('./gen-theme-head.js');
  for (const rel of APP_SHELLS) {
    let html;
    try {
      html = readShell(rel);
    } catch {
      errors.push(`${rel} is missing`);
      continue;
    }
    if (!html.includes('<!-- theme-head:start -->')) {
      errors.push(`${rel} is missing the theme-head markers`);
      continue;
    }
    // Normalise line endings before comparing, exactly as the _headers check
    // above does. A Windows checkout has CRLF, but the generator emits LF, so a
    // raw string comparison reports every shell as stale on Windows and passes
    // on Linux CI — the gate was unusable on the platform most edits happen on.
    const normalize = (text) => text.replace(/\r\n/g, '\n');
    if (normalize(applyThemeHead(html)) !== normalize(html)) {
      errors.push(`theme head is stale in ${rel} - run: npm run gen:theme`);
    }
  }
}

if (errors.length > 0) {
  for (const error of errors) console.error(`✖ ${error}`);
  process.exit(1);
}

console.log('✔ config checks passed');
