/** Fits the diagnosis model and writes it where the agent can read it. */
import { writeFileSync } from 'node:fs';
import { generateBatch } from '../lib/generate.js';
import { fit } from '../lib/learn.js';

const TRAIN_SEED = 101;
const TRAIN_COUNT = 60_000;

const model = fit(generateBatch({ seed: TRAIN_SEED, count: TRAIN_COUNT }));
writeFileSync('models/causes.json', JSON.stringify(model, null, 2) + '\n');
console.log(
  `fitted on seed ${TRAIN_SEED}, ${TRAIN_COUNT} records -> models/causes.json`,
);
