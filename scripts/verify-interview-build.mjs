import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const generatedRoot = path.join(repoRoot, 'apps', 'interview', '.vercel', 'output', 'static', '_worker.js');
const localRoot = path.join(repoRoot, 'apps', 'interview', 'runtime');
const root = await stat(generatedRoot).then(() => generatedRoot).catch(() => localRoot);
const required = [
  'index.js',
  '__next-on-pages-dist__/functions/api/auth/login.func.js',
  '__next-on-pages-dist__/functions/api/auth/me.func.js',
  '__next-on-pages-dist__/functions/api/llm.func.js',
];

for (const file of required) {
  try {
    const info = await stat(path.join(root, file));
    if (!info.isFile()) throw new Error('not a file');
  } catch {
    console.error(`Interview Cloudflare output is missing ${file}: ${root}`);
    process.exit(1);
  }
}

try {
  const manifests = await readdir(path.join(root, '__next-on-pages-dist__', 'manifest'));
  if (!manifests.some((file) => file.endsWith('.js'))) throw new Error('manifest missing');
} catch {
  console.error('Interview Cloudflare runtime manifest is missing.');
  process.exit(1);
}

console.log(`Interview Cloudflare runtime verified: ${root}`);
