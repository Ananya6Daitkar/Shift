import assert from 'node:assert/strict';
import {
  appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { openJournal, readJson } from '../src/storage.js';

const run = { runId: 'test-run', model: null, tasks: [{ id: 'first' }, { id: 'second' }] };
const pass = { outcomeId: 'abstain', summary: 'Both passed.' };
const missing = { outcomeId: 'abstain', summary: 'No evidence.' };

function setup(t) {
  mkdirSync('.omega', { recursive: true });
  const root = mkdtempSync(join('.omega', 'journal-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, run.runId);
  return {
    open: () => openJournal(run, root),
    report: join(dir, 'report.json'),
    log: join(dir, 'events.jsonl'),
  };
}

test('publication requires all tasks and is idempotent in memory and across restarts', t => {
  const { open, report, log } = setup(t);
  const journal = open();
  journal.complete('second', missing);
  assert.throws(() => journal.publish(), /Missing result for first/);
  journal.complete('first', pass);
  journal.complete('first', { ...pass });
  assert.throws(() => journal.complete('first', missing), /Conflicting result/);
  const expected = journal.publish();
  assert.deepEqual(expected.tasks.map(row => row.taskId), ['first', 'second']);
  const original = statSync(report);
  assert.deepEqual(journal.publish(), expected);
  assert.deepEqual(open().publish(), expected);
  assert.equal(statSync(report).ino, original.ino);
  assert.deepEqual(readJson(report), expected);
  const events = readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(events.map(e => e.kind), ['task.completed', 'task.completed', 'report.published']);
});

test('repair a stale, malformed or missing report from committed outcomes without republishing', t => {
  const { open, report, log } = setup(t);
  const journal = open();
  journal.complete('first', pass);
  journal.complete('second', missing);
  const expected = journal.publish();
  const committed = readFileSync(log, 'utf8');
  for (const damaged of [JSON.stringify({ ...expected, tasks: [] }), '{']) {
    writeFileSync(report, damaged);
    open().publish();
    assert.deepEqual(readJson(report), expected);
  }
  rmSync(report);
  open().publish();
  assert.deepEqual(readJson(report), expected);
  assert.equal(readFileSync(log, 'utf8'), committed);
});

test('a torn publication marker is retried without duplicating the report', t => {
  const { open, report, log } = setup(t);
  const journal = open();
  journal.complete('first', pass);
  journal.complete('second', missing);
  const beforeMarker = readFileSync(log, 'utf8');
  const expected = journal.publish();
  const original = statSync(report);
  writeFileSync(log, beforeMarker);
  appendFileSync(log, '{"kind":"report.publ');
  assert.deepEqual(open().publish(), expected);
  assert.equal(statSync(report).ino, original.ino);
  const tail = readFileSync(log, 'utf8').slice(beforeMarker.length);
  assert.equal(JSON.parse(tail).kind, 'report.published');
});
