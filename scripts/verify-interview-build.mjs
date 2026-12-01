import { stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = path.join(repoRoot, 'apps', 'interview', '.vercel', 'output', 'static');
const required = ['_worker.js/index.js'];

for (const file of required) {
  try {
    const info = await stat(path.join(root, file));
    if (!info.isFile()) throw new Error('not a file');
  } catch {
    console.error(`Interview Cloudflare output is missing ${file}: ${root}`);
    process.exit(1);
  }
}

console.log(`Interview Cloudflare runtime verified: ${path.join(root, required[0])}`);
