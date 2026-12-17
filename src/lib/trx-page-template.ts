/**
 * HTML shell for the TRX faucet's static pages (`/p/:slug`).
 *
 * Kept free of D1 and Hono imports so the markup — canonical tag included — can
 * be asserted directly in tests.
 */

import { escapeHtml } from './html.ts';
import { THEME_HEAD, THEME_RUNTIME, renderThemeToggle } from './theme.ts';

export function renderUserPage(data: {
  title: string;
  content: string;
  canonical?: string;
  description?: string;
}): string {
  const description = data.description
    ? `\n  <meta name="description" content="${escapeHtml(data.description)}">`
    : '';
  const canonical = data.canonical
    ? `\n  <link rel="canonical" href="${escapeHtml(data.canonical)}">`
    : '';
  return `<!DOCTYPE html>
<html lang="en">
<head>
  ${THEME_HEAD}
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(data.title)} - TRX Faucet</title>${description}${canonical}
  <link rel="stylesheet" href="//cdn.jsdelivr.net/bootstrap/3.3.4/css/bootstrap.min.css">
  <link rel="stylesheet" href="/theme.css">
  <style>
    body { font-family: var(--font-ui); background: var(--bg); color: var(--text-primary); min-height: 100vh; }
    .navbar { background: var(--surface); border-bottom: 1px solid var(--border); padding: 1rem 0; margin-bottom: 0; }
    .navbar .container { display: flex; align-items: center; gap: 1rem; }
    .navbar-brand { color: var(--text-primary); font-weight: 600; padding: 0; height: auto; }
    .navbar-brand:hover, .navbar-brand:focus { color: var(--accent); }
    .container { max-width: 800px; padding-top: 2rem; padding-bottom: 3rem; }
    .page-content { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-ui); padding: 2rem; }
    .page-title { font-size: 2rem; font-weight: 700; margin-bottom: 1.5rem; color: var(--text-primary); }
    .back-link { display: inline-block; margin-bottom: 1.5rem; color: var(--accent); text-decoration: none; }
    .back-link:hover { text-decoration: underline; }
  </style>
</head>
<body>
  <nav class="navbar">
    <div class="container">
      <a class="navbar-brand" href="/"><img src="/brand/mark.svg" alt="" width="24" height="24" style="width:24px;height:24px;border-radius:6px;vertical-align:middle;margin-right:6px">TRX Faucet</a>
      ${renderThemeToggle()}
    </div>
  </nav>

  <div class="container">
    <a href="/" class="back-link">← Back to Faucet</a>
    <div class="page-content">
      <h1 class="page-title">${escapeHtml(data.title)}</h1>
      <div>${data.content}</div>
    </div>
  </div>
  ${THEME_RUNTIME}
</body>
</html>`;
}
