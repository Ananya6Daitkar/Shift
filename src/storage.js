import {
  appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, truncateSync, writeFileSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

function serialize(data) {
  return `${JSON.stringify(data, null, 2)}\n`;
}

export function atomicJson(path, data) {
  const temp = `${path}.tmp`;
  writeFileSync(temp, serialize(data), { mode: 0o600, flush: true });
  renameSync(temp, path);
}

export function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

const latest = '.omega/latest.json';

export function startRun(tasks, model) {
  const run = { runId: randomUUID(), model, tasks };
  const dir = join('.omega', run.runId);
  mkdirSync(dir, { recursive: true });
  atomicJson(join(dir, 'run.json'), run);
  atomicJson(latest, { runId: run.runId });
  return run;
}

export function loadRun(id) {
  if (!id && !existsSync(latest)) throw new Error('No run to resume. Start with npm run demo.');
  const runId = id ?? readJson(latest).runId;
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(runId)) throw new Error('Invalid run ID');
  return readJson(join('.omega', runId, 'run.json'));
}

function readEvents(path) {
  if (!existsSync(path)) return [];
  const data = readFileSync(path);
  // A killed append can leave a torn last line. Never discard a malformed committed line.
  const end = data.lastIndexOf(10) + 1;
  if (end < data.length) truncateSync(path, end);
  return data.toString('utf8', 0, end).split('\n').filter(Boolean).map(line => JSON.parse(line));
}

// Single writer per run. Task outcomes are the journal from which the report is materialized.
export function openJournal({ runId, model, tasks }, runsDir = 'runs') {
  const dir = join(runsDir, runId);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, 'events.jsonl');
  const reportPath = join(dir, 'report.json');
  const events = readEvents(path);
  const results = new Map(events.filter(e => e.kind === 'task.completed').map(e => [e.taskId, e.result]));
  let published = events.some(event => event.kind === 'report.published');

  function log(kind, taskId, stepId, outcomeId, summary, details = {}) {
    const entry = { timestamp: new Date().toISOString(), runId, taskId, stepId, outcomeId, kind, summary, ...details };
    appendFileSync(path, `${JSON.stringify(entry)}\n`, { mode: 0o600, flush: true });
  }

  function complete(taskId, result) {
    if (results.has(taskId)) {
      if (!isDeepStrictEqual(results.get(taskId), result)) throw new Error(`Conflicting result for ${taskId}`);
      return;
    }
    log('task.completed', taskId, 'final', result.outcomeId, result.summary, { result });
    results.set(taskId, result);
  }

  function publish() {
    const rows = tasks.map(({ id }) => {
      if (!results.has(id)) throw new Error(`Missing result for ${id}`);
      return { taskId: id, ...results.get(id) };
    });
    const report = { runId, model: model ?? 'scripted', tasks: rows };
    // The journal is authoritative, even after a crash between rename and marker append.
    if (!existsSync(reportPath) || readFileSync(reportPath, 'utf8') !== serialize(report)) {
      atomicJson(reportPath, report);
    }
    if (!published) {
      log('report.published', '$batch', 'report', 'published', `Published ${rows.length} task results to ${reportPath}`);
      published = true;
    }
    return report;
  }

  return { log, hasResult: id => results.has(id), complete, publish };
}
