import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DUR, EASE_CURVES, EXIT_SCALE } from '../src/stage/Timeline';

const css = readFileSync(new URL('../src/ui/ui.css', import.meta.url), 'utf8');
const definitions = [...css.matchAll(/\/\* @tokens \*\/([\s\S]*?)\/\* @end-tokens \*\//g)];
const base = definitions[0]?.[1] ?? '';

test('CSS and Timeline use matching durations, curves and motion overrides', () => {
  for (const [key, seconds] of Object.entries(DUR)) {
    assert.match(base, new RegExp(`--dur-${key}: ${Math.round(seconds * 1000)}ms;`));
    if (key !== 'instant') assert.match(base, new RegExp(`--dur-${key}-exit: ${Math.round(seconds * EXIT_SCALE * 1000)}ms;`));
  }
  for (const [key, curve] of Object.entries(EASE_CURVES)) {
    const declaration = base.match(new RegExp(`--ease-${key}: cubic-bezier\\(([^)]+)\\);`));
    assert.deepEqual(declaration?.[1].split(',').map(Number), [...curve], key);
  }
  assert.match(definitions[1]?.[1] ?? '', /--motion-dist:\s*0;/);
});

test('CSS motion values come from the declared tokens', () => {
  const usage = css.replace(/\/\* @tokens \*\/[\s\S]*?\/\* @end-tokens \*\//g, '').replace(/\/\*[\s\S]*?\*\//g, '');
  const declarations = usage.matchAll(/(?:^|[;{\n])\s*((?:transition|animation)(?:-[\w-]+)?):\s*([^;}]+)/g);
  for (const [, property, value] of declarations) {
    assert.doesNotMatch(value, /(?:^|[^\w-])\d*\.?\d+(?:ms|s)\b|cubic-bezier\(/i, `${property}: ${value}`);
  }
});
