import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (relative: string) => readFileSync(path.join(root, relative), 'utf8');

test('the portfolio has no link or copy for the frozen TRX property', () => {
  const source = read('src/apps/portfolio/index.ts');
  assert.doesNotMatch(source, /trx(?:2)?\.hasit\.in/i);
  assert.doesNotMatch(source, /TRX\s+Faucet|Claim TRX|TRX rewards/i);
});

test('the shared app switcher has no link for the frozen TRX property', () => {
  const source = read('src/lib/app-nav.ts');
  assert.doesNotMatch(source, /trx(?:2)?\.hasit\.in/i);
  assert.doesNotMatch(source, /faucet/i);
});

test('the AI app has no cross-property wallet or conversion links', () => {
  const files = [
    'apps/ai/src/components/HpConversion.tsx',
    'apps/ai/src/pages/Earn.tsx',
    'apps/ai/src/components/HpGuidance.tsx',
  ];
  for (const file of files) {
    if (!existsSync(path.join(root, file))) continue;
    const source = read(file);
    assert.doesNotMatch(source, /trx(?:2)?\.hasit\.in/i, file);
    assert.doesNotMatch(source, /Open TRX faucet|Back to TRX|claim TRX/i, file);
  }
});
