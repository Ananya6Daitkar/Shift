import { readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

// Trusted, seeded JavaScript fixtures only. The manifest cannot supply executable code.
const baseline = value => value.trim();
const candidates = new Map([
  ['seeded-regression', value => value.trimStart()],
  ['control', value => value.trimStart().trimEnd()],
]);

function validSamples(samples) {
  return Array.isArray(samples) && samples.length > 0 && samples.length <= 16 &&
    samples.every(value => typeof value === 'string' && value.length <= 100);
}

export function readTasks(path) {
  if (!/^fixtures\/[a-zA-Z0-9_-]+\.json$/.test(path) || dirname(realpathSync(path)) !== resolve('fixtures')) {
    throw new Error('Use a local fixtures/<name>.json manifest');
  }
  const file = statSync(path);
  if (!file.isFile() || file.size > 256 * 1024) throw new Error('Expected a regular manifest up to 256 KiB');
  const tasks = JSON.parse(readFileSync(path, 'utf8'));
  if (!Array.isArray(tasks) || !tasks.length || tasks.length > 100) {
    throw new Error('Manifest must be an array of 1–100 tasks');
  }
  const seen = new Set();
  for (const task of tasks) {
    const { id, fixture, samples } = task ?? {};
    if (typeof id !== 'string' || !/^[a-z][a-z0-9-]{0,47}$/.test(id) || seen.has(id) ||
        !candidates.has(fixture) || !validSamples(samples) || Object.keys(task).length !== 3) {
      throw new Error('Invalid task: expected a unique slug, known fixture and bounded string samples only');
    }
    seen.add(id);
  }
  return tasks;
}

export function contextFor({ fixture, samples }) {
  return {
    specification: 'Clean a display name by removing outer whitespace, preserving internal spaces.',
    baseline: baseline.toString(),
    candidate: candidates.get(fixture).toString(),
    samples,
    expectedBySample: Object.fromEntries(samples.map(value => [value, baseline(value)])),
  };
}

export function compare({ fixture, samples }, input) {
  if (!samples.includes(input)) throw new Error('Input must be a listed sample');
  return { input, baseline: baseline(input), candidate: candidates.get(fixture)(input) };
}
