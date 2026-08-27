import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The agent must not be able to see the truth.
 *
 * Every number this project reports depends on the agent working from what a
 * merchant can actually observe. One stray `record.latent` anywhere on the
 * agent side and the lift figure becomes a measurement of nothing.
 *
 * The check is deliberately the wrong way round: files are forbidden from
 * touching the hidden state *unless named here*. A new file added tomorrow is
 * on the agent side by default and fails this test until someone decides
 * otherwise, on purpose, in a diff.
 */
const SIMULATOR_SIDE = new Set([
  'types.ts',      // declares it
  'generate.ts',   // writes it
  'world.ts',      // parameterises it
  'outcome.ts',    // resolves it
  'rng.ts',        // draws it
]);

const LIB = dirname(fileURLToPath(import.meta.url));

test('nothing on the agent side reads the hidden state', () => {
  const offenders: string[] = [];
  for (const file of readdirSync(LIB)) {
    if (!file.endsWith('.ts')) continue;
    if (file.endsWith('.test.ts')) continue;
    if (SIMULATOR_SIDE.has(file)) continue;
    const src = readFileSync(join(LIB, file), 'utf8');
    // Comments may discuss it; code may not reach for it.
    const stripped = src
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    if (/\blatent\b|\bLatent\b|conditionClearsDay|rescueProbability/.test(stripped)) {
      offenders.push(file);
    }
  }
  assert.deepEqual(
    offenders,
    [],
    `agent-side files reaching for hidden state: ${offenders.join(', ')}`,
  );
});

test('the allowlist names only files that exist', () => {
  const present = new Set(readdirSync(LIB).filter((f) => f.endsWith('.ts')));
  for (const named of SIMULATOR_SIDE) {
    assert.ok(present.has(named), `allowlist names ${named}, which does not exist`);
  }
});
