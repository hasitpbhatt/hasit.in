#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { access, cp, copyFile, mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appsRoot = path.join(root, 'apps');
const outputRoot = path.join(root, 'public', '_spa');
const publicDir = path.join(root, 'public');

function runNpm(cwd, args) {
  const command = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const result = spawnSync(command, args, {
    cwd,
    env: process.env,
    shell: process.platform === 'win32',
    stdio: 'inherit',
  });

  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`npm ${args.join(' ')} failed in ${path.relative(root, cwd)}`);
  }
}

async function installIfNeeded(appRoot) {
  if (!await exists(path.join(appRoot, 'node_modules'))) {
    runNpm(appRoot, ['ci']);
  }
}

async function exists(filePath) {
  try {
    await access(filePath);
    return true;
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
      return false;
    }
    throw error;
  }
}

async function resetOutput(appName) {
  const output = path.join(outputRoot, appName);
  await rm(output, { recursive: true, force: true });
  await mkdir(output, { recursive: true });
  return output;
}

/**
 * The shared design-token layer lives at /theme.css and /theme.js, outside any
 * app's build. SPA hosts resolve asset URLs through SPA_ASSET_ROOTS first, so a
 * copy must exist under the staged output or every page load eats a 404 hop
 * before falling back to the root asset.
 */
async function copySharedTheme(output) {
  for (const file of ['theme.css', 'theme.js']) {
    await copyFile(path.join(publicDir, file), path.join(output, file));
  }
}

async function buildFreeLlm() {
  const appRoot = path.join(appsRoot, 'freellm');
  const output = await resetOutput('freellm');
  await installIfNeeded(appRoot);
  runNpm(appRoot, ['run', 'typecheck']);
  runNpm(appRoot, [
    'exec',
    '--',
    'vite',
    'build',
    '--base',
    '/',
    '--outDir',
    path.relative(appRoot, output),
    '--emptyOutDir',
  ]);
  await copySharedTheme(output);
}

async function fileExists(filePath) {
  try {
    return (await stat(filePath)).isFile();
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return false;
    throw error;
  }
}

async function buildFitness() {
  const appRoot = path.join(appsRoot, 'fitness');
  const output = await resetOutput('fitness');
  if (!await exists(path.join(appRoot, 'node_modules'))) runNpm(appRoot, ['install', '--dangerously-allow-all-scripts', '--no-audit', '--no-fund', '--package-lock=false']);
  runNpm(appRoot, ['exec', '--', 'tsc', '-p', 'tsconfig.app.json']);
  runNpm(appRoot, [
    'exec', '--', 'vite', 'build', '--base', '/',
    '--outDir', path.relative(appRoot, output), '--emptyOutDir',
  ]);
  for (const entry of await readdir(path.join(appRoot, 'public'))) {
    await cp(path.join(appRoot, 'public', entry), path.join(output, entry), { recursive: true, force: true });
  }
}

async function buildDevCheap() {
  const sourceRoot = path.join(appsRoot, 'devcheap', 'site');
  const appRoot = await mkdtemp(path.join(root, 'node_modules', '.devcheap-build-'));
  const output = await resetOutput('devcheap');
  const omitted = new Set(['node_modules', '.git', '.github', '.husky', '.wrangler', 'functions', 'tests', 'docs', 'package-lock.json', 'vitest.config.js', 'wrangler.toml', '.dev.vars', '.dev.vars.example', 'CNAME', 'README.md', 'AGENTS.md', 'STRATEGY.md', 'VOICE.md', 'CONTRIBUTING.md', 'LICENSE']);
  try {
    async function copyTree(source, destination) {
      await mkdir(destination, { recursive: true });
      for (const entry of await readdir(source, { withFileTypes: true })) {
        if (omitted.has(entry.name) || entry.name.startsWith('.')) continue;
        const from = path.join(source, entry.name);
        const to = path.join(destination, entry.name);
        if (entry.isDirectory()) {
          await copyTree(from, to);
        } else if (await fileExists(from) && !entry.name.endsWith('.py')) {
          await cp(from, to, { force: false });
        }
      }
    }
    await copyTree(sourceRoot, appRoot);
    await cp(path.join(sourceRoot, 'package.json'), path.join(appRoot, 'package.json'));
    if (await exists(path.join(sourceRoot, 'node_modules'))) {
      await cp(path.join(sourceRoot, 'node_modules'), path.join(appRoot, 'node_modules'), { recursive: true, force: false });
    } else {
      runNpm(appRoot, ['install', '--dangerously-allow-all-scripts', '--no-audit', '--no-fund', '--package-lock=false']);
    }
    runNpm(appRoot, ['run', 'build']);
    const outputOmitted = new Set(['node_modules', 'functions', 'tests', 'docs', 'scripts', 'templates', 'data', 'package.json', 'package-lock.json', 'vitest.config.js', 'wrangler.toml', 'index.html']);
    async function copyOutput(source, destination) {
      await mkdir(destination, { recursive: true });
      for (const entry of await readdir(source, { withFileTypes: true })) {
        if (outputOmitted.has(entry.name) || entry.name.startsWith('.')) continue;
        const from = path.join(source, entry.name);
        const to = path.join(destination, entry.name);
        if (entry.isDirectory()) await copyOutput(from, to);
        else if (await fileExists(from)) await cp(from, to, { force: false });
      }
    }
    await copyOutput(appRoot, output);
  } finally {
    await rm(appRoot, { recursive: true, force: true });
  }
}

async function copyAppTree(sourceRoot, destination, omitted = new Set()) {
  await mkdir(destination, { recursive: true });
  for (const entry of await readdir(sourceRoot, { withFileTypes: true })) {
    if (omitted.has(entry.name) || entry.name === '.git' || entry.name === 'node_modules' || entry.name === '.wrangler') continue;
    const from = path.join(sourceRoot, entry.name);
    const to = path.join(destination, entry.name);
    if (entry.isDirectory()) await copyAppTree(from, to, omitted);
    else if (await fileExists(from)) await cp(from, to, { force: true });
  }
}

async function buildViteApp(appName) {
  const appRoot = path.join(appsRoot, appName);
  const output = await resetOutput(appName);
  if (!await exists(path.join(appRoot, 'node_modules'))) {
    runNpm(appRoot, ['install', '--dangerously-allow-all-scripts', '--no-audit', '--no-fund', '--package-lock=false']);
  }
  runNpm(appRoot, ['run', 'build']);
  if (await exists(path.join(appRoot, 'dist'))) {
    await copyAppTree(path.join(appRoot, 'dist'), output);
  }
  if (await exists(path.join(appRoot, 'public'))) {
    await copyAppTree(path.join(appRoot, 'public'), output);
  }
}

async function buildInterview() {
  const appRoot = path.join(appsRoot, 'interview');
  if (!await exists(path.join(appRoot, 'node_modules'))) {
    runNpm(appRoot, ['install', '--dangerously-allow-all-scripts', '--no-audit', '--no-fund', '--package-lock=false']);
  }
  const generatedOutput = path.join(appRoot, '.vercel', 'output', 'static');
  const generatedWorker = path.join(generatedOutput, '_worker.js', 'index.js');
  const checkedRuntime = path.join(appRoot, 'runtime', 'index.js');

  // @cloudflare/next-on-pages' Vercel CLI shell is broken under Windows. CI
  // runs this build on Ubuntu; local Windows builds can reuse the validated
  // runtime artifact downloaded from that CI job.
  if (process.platform !== 'win32' || process.env.INTERVIEW_BUILD_FORCE === '1') {
    runNpm(appRoot, ['run', 'pages:build']);
  }

  if (await exists(generatedWorker)) {
    const targetRuntime = path.join(appRoot, 'runtime');
    await rm(targetRuntime, { recursive: true, force: true });
    await mkdir(targetRuntime, { recursive: true });
    await cp(generatedWorker, path.join(targetRuntime, 'index.js'));
    await cp(path.join(appRoot, '.vercel', 'output', 'static', '_worker.js', '__next-on-pages-dist__'), path.join(targetRuntime, '__next-on-pages-dist__'), { recursive: true });
    await cp(generatedOutput, path.join(targetRuntime, 'static'), { recursive: true });
    await copyAppTree(generatedOutput, path.join(outputRoot, 'interview'), new Set(['_worker.js', '_routes.json', '_headers']));
  } else if (process.platform === 'win32' && await exists(checkedRuntime)) {
    const staticSnapshot = path.join(appRoot, 'runtime', 'static');
    if (!await exists(path.join(staticSnapshot, '_routes.json'))) {
      throw new Error('Interview runtime artifact is missing runtime/static; refresh it with the Ubuntu CI artifact.');
    }
    await copyAppTree(staticSnapshot, path.join(outputRoot, 'interview'), new Set(['_worker.js', '_routes.json', '_headers']));
  } else {
    throw new Error('Interview runtime is missing; run npm run pages:build on Linux/Ubuntu before building the monorepo.');
  }
}

async function buildCopiedStaticApp(appName, sourceRoot, outputName = appName, omitted = new Set()) {
  if (!await exists(sourceRoot)) {
    throw new Error(`${appName} source directory is missing: ${path.relative(root, sourceRoot)}`);
  }
  const output = await resetOutput(outputName);
  await copyAppTree(sourceRoot, output, omitted);
}

function generateSitemap() {
  const BASE_URL = 'https://hasit.in';

  // Only list canonical URLs that actually resolve. Notably absent:
  //  - www: duplicate of the canonical root
  //  - trx2 and quiz: temporary hosts that redirect to canonical hosts
  //  - auth: API-only broker, no browsable pages
  //  - aiapi: API-only service
  //  - /claim and /p: the claim form lives at /, and /p requires a slug
  const SUBDOMAINS = [
    { subdomain: '', paths: ['/'], priority: '1.0' },
    { subdomain: 'trx', paths: ['/'] },
    { subdomain: 'ai', paths: ['/', '/chat', '/models', '/providers', '/developers', '/earn'] },
    { subdomain: 'fitness', paths: ['/'] },
    { subdomain: 'quizify', paths: ['/'] },
    { subdomain: 'airgap', paths: ['/'] },
    { subdomain: 'validate-llm', paths: ['/'] },
    { subdomain: 'interview', paths: ['/'] },
    { subdomain: 'finance', paths: ['/'] },
    { subdomain: 'games', paths: ['/'] },
    { subdomain: 'blog', paths: ['/'] },
    { origin: 'https://devcheap.click', paths: ['/'] },
  ];

  const urls = [];
  const priorities = new Map();

  for (const sub of SUBDOMAINS) {
    const subdomainUrl = sub.origin
      || (sub.subdomain ? `https://${sub.subdomain}.hasit.in` : BASE_URL);
    for (const p of sub.paths) {
      const url = `${subdomainUrl}${p}`;
      urls.push(url);
      priorities.set(url, sub.priority ?? '0.8');
    }
  }

  const now = new Date().toISOString().split('T')[0];

  const urlEntries = urls.map(url => `  <url>
    <loc>${url}</loc>
    <lastmod>${now}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>${priorities.get(url)}</priority>
  </url>`).join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:xhtml="http://www.w3.org/1999/xhtml">
${urlEntries}
</urlset>
`;
}

async function buildApps() {
  await mkdir(outputRoot, { recursive: true });
  await buildFreeLlm();
  await buildFitness();
  await buildDevCheap();
  await buildViteApp('quizify');
  await buildCopiedStaticApp('airgap', path.join(root, 'apps', 'airgap'), 'airgap', new Set(['tests', 'screenshots', 'README.md', 'AGENTS.md', 'CHANGELOG.md', 'CONTRIBUTING.md', 'CODE_OF_CONDUCT.md', 'ROADMAP.md', 'ROADMAP-100K.md', 'SECURITY.md', 'SUPPORT.md', 'package.json', 'package-lock.json', 'manifest.json', 'playwright.config.js', 'eslint.config.js', '.prettierrc', '.prettierignore', '.editorconfig', 'LICENSE', 'worker.js']));
  await buildCopiedStaticApp('validator', path.join(root, 'apps', 'validator'), 'validator', new Set(['functions', 'worker.js', 'wrangler.toml', 'README.md', 'package.json', 'package-lock.json']));
  await buildCopiedStaticApp('finance', path.join(root, 'apps', 'finance', 'public'));
  await buildViteApp('games');
  await buildInterview();

  // Generate sitemap.xml
  const sitemap = generateSitemap();
  await writeFile(path.join(publicDir, 'sitemap.xml'), sitemap);
  console.log('Sitemap generated at public/sitemap.xml');
}

buildApps().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
