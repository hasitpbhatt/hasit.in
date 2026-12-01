import { access, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = path.join(repoRoot, 'apps', 'interview', '.vercel', 'output', 'static');
const required = ['index.html'];

for (const file of required) {
  try {
    const info = await stat(path.join(root, file));
    if (!info.isFile()) throw new Error('not a file');
  } catch {
    console.error(`Interview Cloudflare output is missing ${file}: ${root}`);
    process.exit(1);
  }
}

let entries;
try {
  entries = await (await import('node:fs/promises')).readdir(root);
} catch {
  console.error(`Interview Cloudflare output directory is missing: ${root}`);
  process.exit(1);
}

const hasRuntime = entries.includes('_worker.js') || entries.includes('_worker.js.map');
if (!hasRuntime) {
  console.error('Interview output has no generated Worker runtime (_worker.js).');
  process.exit(1);
}

console.log(`Interview Cloudflare runtime verified: ${root}`);
