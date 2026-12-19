import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchNight, nextCycleAt, nightStatus, startNight } from '../src/night.js';
import { morningHtml, morningReport, saveMorningReport } from '../src/morning.js';

test('night start persists a six-hour local schedule and refuses a second start', () => {
  const oldCwd = process.cwd();
  const oldModel = process.env.OMEGA_LIVE_MODEL;
  const dir = mkdtempSync(join(tmpdir(), 'shift-night-'));
  try {
    process.chdir(dir);
    mkdirSync('fixtures');
    writeFileSync('fixtures/tasks.json', JSON.stringify([
      { id: 'regression', fixture: 'seeded-regression', samples: ['  Ada Lovelace  '] },
    ]));
    process.env.OMEGA_LIVE_MODEL = 'ollama:qwen3:1.7b';
    const state = startNight();
    const stored = nightStatus();
    assert.equal(stored.id, state.id);
    assert.equal(stored.nextCycle, 0);
    assert.equal(stored.currentRunId, null);
    assert.equal(nextCycleAt(state.startedAt, 12) - nextCycleAt(state.startedAt, 0), 6 * 60 * 60 * 1000);
    assert.match(readFileSync(stored.log, 'utf8'), /"kind":"night.started"/);
    assert.match(morningReport(state.id), /Six-hour completion not established/);
    assert.match(morningReport(state.id), /deliberately seeded benchmark/);
    assert.match(morningReport(state.id), /Log fingerprint \(SHA-256\):/);
    assert.match(morningHtml(state.id), /SIX-HOUR COMPLETION NOT ESTABLISHED/);
    saveMorningReport(state.id);
    assert.match(readFileSync(join('runs', `night-${state.id}`, 'morning.html'), 'utf8'), /The Dawn Case File/);
    assert.throws(() => startNight(), /unfinished/);
    const fresh = startNight({ replaceUnfinished: true });
    assert.notEqual(fresh.id, state.id);
    assert.throws(() => launchNight('2020-01-01'), /Scheduled start date has passed/);
    assert.match(readFileSync(stored.log, 'utf8'), /"kind":"night.abandoned"/);
    assert.match(morningReport(state.id), /→ abandoned \(IST\)/);
  } finally {
    process.chdir(oldCwd);
    if (oldModel === undefined) delete process.env.OMEGA_LIVE_MODEL;
    else process.env.OMEGA_LIVE_MODEL = oldModel;
    rmSync(dir, { recursive: true, force: true });
  }
});
