import assert from 'node:assert/strict';
import { fork, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
  copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const seeded = 'seeded-trailing-space';

function workspace(t) {
  const root = resolve('.omega');
  mkdirSync(root, { recursive: true });
  const cwd = mkdtempSync(join(root, 'test-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, 'fixtures'));
  copyFileSync(new URL('../fixtures/tasks.json', import.meta.url), join(cwd, 'fixtures/tasks.json'));
  return cwd;
}

function run(cwd, ...args) {
  const child = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8', timeout: 30_000 });
  assert.equal(child.status, 0, child.error?.message ?? child.stderr);
}

function json(...parts) {
  return JSON.parse(readFileSync(join(...parts), 'utf8'));
}

function events(dir) {
  return readFileSync(join(dir, 'events.jsonl'), 'utf8').trimEnd().split('\n').map(line => JSON.parse(line));
}

async function interrupt(cwd) {
  const child = fork(new URL('../support/interrupt.js', import.meta.url), [], {
    cwd, execArgv: [], timeout: 30_000, killSignal: 'SIGKILL',
  });
  const exit = once(child, 'exit');
  const [notice] = await Promise.race([
    once(child, 'message'),
    exit.then(([code, signal]) => assert.fail(`Exited before Verifier started: ${code ?? signal}`)),
  ]);
  assert.ok(child.kill('SIGKILL'));
  assert.deepEqual(await exit, [null, 'SIGKILL']);
  return notice;
}

test('SIGKILL after the Scout checkpoint: resume retries Verifier, not Scout', async t => {
  const cwd = workspace(t);
  const { runId, workflowRunId } = await interrupt(cwd);
  const dir = join(cwd, 'runs', runId);
  const checkpointFile = join(cwd, '.omega', runId, `${seeded}.checkpoint.json`);
  const { checkpoint } = json(checkpointFile);
  assert.equal(checkpoint.phase, 'after_superstep');
  assert.deepEqual(checkpoint.completedNodeIds, ['input', 'scout']);
  assert.deepEqual(checkpoint.nextNodeIds, ['verifier']);
  const scout = checkpoint.state.steps.find(step => step.nodeId === 'scout');
  assert.equal(scout.kind, 'agent');
  assert.ok(scout.runtimeRunId);
  assert.ok(events(dir).some(e => e.kind === 'workflow.checkpointed' && e.checkpointId === checkpoint.id));

  // Resumption must use the snapshotted tasks, not the original manifest.
  rmSync(join(cwd, 'fixtures/tasks.json'));
  run(cwd, 'resume', runId);
  const after = json(checkpointFile).checkpoint;
  assert.equal(after.phase, 'finished');
  assert.equal(after.state.steps.find(s => s.nodeId === 'scout').runtimeRunId, scout.runtimeRunId);
  assert.deepEqual(after.state.nodes.scout, checkpoint.state.nodes.scout);
  const history = events(dir).filter(e => e.taskId === seeded);
  const starts = history.filter(e => e.kind === 'workflow.step.started');
  assert.deepEqual(starts.map(e => e.stepId), ['input', 'scout', 'verifier', 'verifier', 'final']);
  assert.equal(starts[2].workflowRunId, workflowRunId);
  assert.notEqual(starts[3].workflowRunId, workflowRunId);
  const agents = history.filter(e => e.kind === 'workflow.step.finished' && e.nodeKind === 'agent');
  assert.deepEqual(agents.map(e => e.stepId), ['scout', 'verifier']);
  assert.equal(agents[0].runtimeRunId, scout.runtimeRunId);
  assert.ok(agents[1].runtimeRunId);
  assert.notEqual(agents[0].runtimeRunId, agents[1].runtimeRunId);
  assert.equal(json(dir, 'report.json').tasks[0].outcomeId, 'regression');

  run(cwd, 'resume');
  const all = events(dir);
  assert.equal(all.filter(e => e.kind === 'report.published').length, 1);
  assert.equal(all.filter(e => e.kind === 'task.completed').length, 2);
  assert.deepEqual(all.filter(e => e.taskId === seeded), history);
});

test('CLI rejects unsafe or ambiguous manifests before starting a workflow', t => {
  const cwd = workspace(t);
  const valid = { id: 'sample', fixture: 'control', samples: [' Grace '] };
  for (const tasks of [
    [valid, valid], [{ ...valid, id: '../escape' }], [{ ...valid, fixture: 'unknown' }],
    [{ ...valid, command: 'not-executable' }], [{ ...valid, samples: [42] }],
  ]) {
    writeFileSync(join(cwd, 'fixtures/tasks.json'), JSON.stringify(tasks));
    const child = spawnSync(process.execPath, [cli, 'demo'], { cwd, encoding: 'utf8', timeout: 30_000 });
    assert.equal(child.status, 1);
    assert.match(child.stderr, /Invalid task/);
  }
});

test('demo records the same-input difference, a passing control and timestamped evidence', t => {
  const cwd = workspace(t);
  run(cwd, 'demo');
  const { runId } = json(cwd, '.omega/latest.json');
  const dir = join(cwd, 'runs', runId);
  const report = json(dir, 'report.json');
  assert.equal(report.model, 'scripted');
  assert.deepEqual(report.tasks.map(row => [row.taskId, row.outcomeId]), [
    [seeded, 'regression'], ['control-trim', 'abstain'],
  ]);
  const expected = { input: '  Ada Lovelace  ', expected: 'Ada Lovelace', baseline: 'Ada Lovelace' };
  assert.deepEqual(report.tasks[0].evidence, { ...expected, candidate: 'Ada Lovelace  ' });
  assert.deepEqual(report.tasks[1].evidence, { ...expected, candidate: 'Ada Lovelace' });
  const log = events(dir);
  assert.equal(log[0].kind, 'run.start');
  assert.equal(log.at(-1).kind, 'report.published');
  for (const e of log) {
    assert.equal(e.runId, runId);
    assert.equal(new Date(e.timestamp).toISOString(), e.timestamp);
    assert.ok(e.taskId && e.stepId && e.outcomeId && e.summary);
  }
});
