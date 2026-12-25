import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const css = readFileSync(path.join(root, 'public/styles.css'), 'utf8');

test('portfolio nav row vertically centers links, dropdown trigger, and theme toggle', () => {
  const baseRule = css.match(/\.nav-links\s*\{([^}]*)\}/s);
  assert.ok(baseRule, 'base .nav-links rule exists');
  assert.match(baseRule[1], /align-items:\s*center/);
});

test('portfolio app-switcher trigger does not inherit browser button padding', () => {
  const trigger = css.match(/\.nav-dropdown-trigger\s*\{([^}]*)\}/s);
  assert.ok(trigger, 'nav-dropdown-trigger rule exists');
  assert.match(trigger[1], /padding:\s*0/);
  assert.match(trigger[1], /display:\s*inline-flex/);
});
