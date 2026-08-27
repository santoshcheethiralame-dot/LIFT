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
const MAY_SEE_THE_TRUTH: Record<string, string> = {
  'types.ts': 'declares it',
  'generate.ts': 'writes it',
  'world.ts': 'parameterises it',
  'outcome.ts': 'resolves it',
  'rng.ts': 'draws it',
  // Training is allowed to see labels; inference is not. A merchant does
  // eventually find out why a payment failed, and fitting on that history is
  // ordinary practice. What comes out of learn.ts is a JSON file of estimated
  // probabilities, and that file is the only thing the agent ever reads.
  'learn.ts': 'fits on labelled history, and emits a model the agent reads instead',
  // The loop resolves actions against the world, the way a rail would. What it
  // hands the agent is what a merchant dashboard holds: a decline code and a
  // date. Everything it knows beyond that stays on its side of the call.
  'run.ts': 'is the world; answers the agent only in what a rail would say',
};

const LIB = dirname(fileURLToPath(import.meta.url));

test('nothing on the agent side reads the hidden state', () => {
  const offenders: string[] = [];
  for (const file of readdirSync(LIB)) {
    if (!file.endsWith('.ts')) continue;
    if (file.endsWith('.test.ts')) continue;
    if (file in MAY_SEE_THE_TRUTH) continue;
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

test('every exemption names a file that exists and says why', () => {
  const present = new Set(readdirSync(LIB).filter((f) => f.endsWith('.ts')));
  for (const [named, why] of Object.entries(MAY_SEE_THE_TRUTH)) {
    assert.ok(present.has(named), `exemption names ${named}, which does not exist`);
    assert.ok(why.length > 5, `${named} is exempt for no stated reason`);
  }
});
