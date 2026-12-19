import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { join } from 'node:path';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';
import { runBatch } from './batch.js';
import { atomicJson, loadRun, readJson, startRun } from './storage.js';
import { readTasks } from './tasks.js';
import { providersFor } from './workflow.js';

const ROOT = '.omega/night';
const LATEST = join(ROOT, 'latest.json');
const DURATION_MS = 6 * 60 * 60 * 1000;
const INTERVAL_MS = 30 * 60 * 1000;

function statePath(id) { return join(ROOT, id, 'state.json'); }
function nightLog(id) { return join('runs', `night-${id}`, 'events.jsonl'); }

function log(state, kind, details = {}) {
  appendFileSync(nightLog(state.id), `${JSON.stringify({
    timestamp: new Date().toISOString(), nightId: state.id, kind, ...details,
  })}\n`, { mode: 0o600, flush: true });
}

function save(state) { atomicJson(statePath(state.id), state); }

function load(id) {
  const selected = id ?? readJson(LATEST).id;
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(selected)) throw new Error('Invalid night ID');
  const state = readJson(statePath(selected));
  if (state.id !== selected) throw new Error('Night state ID does not match its directory');
  return state;
}

export function nextCycleAt(startedAt, cycle) {
  return Date.parse(startedAt) + cycle * INTERVAL_MS;
}

export function startNight({ replaceUnfinished = false } = {}) {
  if (existsSync(LATEST)) {
    const prior = load();
    if (!prior.completedAt) {
      if (!replaceUnfinished) throw new Error(`Night ${prior.id} is unfinished; use resume or start-fresh.`);
      log(prior, 'night.abandoned', { reason: 'Fresh run requested after an incomplete run' });
    }
  }
  if (existsSync('.env')) loadEnvFile();
  const model = process.env.OMEGA_LIVE_MODEL?.trim();
  if (!model?.startsWith('ollama:')) throw new Error('Night mode requires a local ollama:<model> route in .env.');
  providersFor(model);
  const tasks = readTasks('fixtures/tasks.json');
  const state = { id: randomUUID(), startedAt: new Date().toISOString(), model, tasks,
    nextCycle: 0, currentRunId: null, completedAt: null };
  mkdirSync(join(ROOT, state.id), { recursive: true });
  mkdirSync(join('runs', `night-${state.id}`), { recursive: true });
  save(state);
  atomicJson(LATEST, { id: state.id });
  log(state, 'night.started', { durationMs: DURATION_MS, intervalMs: INTERVAL_MS, model });
  return state;
}

export async function runNight(state) {
  if (state.completedAt) return state;
  log(state, state.nextCycle === 0 && !state.currentRunId ? 'night.running' : 'night.resumed',
    { nextCycle: state.nextCycle, currentRunId: state.currentRunId });
  // Thirteen real cycles: at start, every 30 minutes, and at the six-hour mark.
  while (state.nextCycle <= DURATION_MS / INTERVAL_MS) {
    const dueAt = nextCycleAt(state.startedAt, state.nextCycle);
    while (Date.now() < dueAt) await sleep(Math.min(dueAt - Date.now(), 60_000));
    if (!state.currentRunId) {
      const run = startRun(state.tasks, state.model);
      state.currentRunId = run.runId;
      save(state);
      log(state, 'cycle.started', { cycle: state.nextCycle, runId: run.runId, dueAt: new Date(dueAt).toISOString() });
    }
    const run = loadRun(state.currentRunId);
    try {
      const report = await runBatch(run, { resume: true });
      log(state, 'cycle.completed', { cycle: state.nextCycle, runId: run.runId,
        outcomes: report.tasks.map(({ taskId, outcomeId }) => ({ taskId, outcomeId })) });
    } catch (error) {
      log(state, 'cycle.failed', { cycle: state.nextCycle, runId: run.runId, error: String(error.message).slice(0, 500) });
      throw error;
    }
    state.nextCycle += 1;
    state.currentRunId = null;
    save(state);
  }
  state.completedAt = new Date().toISOString();
  save(state);
  log(state, 'night.completed', { completedAt: state.completedAt,
    elapsedMs: Date.parse(state.completedAt) - Date.parse(state.startedAt) });
  return state;
}

export function nightStatus(id) {
  const state = load(id);
  const events = existsSync(nightLog(state.id)) ? readFileSync(nightLog(state.id), 'utf8').trim().split('\n').length : 0;
  return { ...state, events, log: nightLog(state.id) };
}

function localDate(instant) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date(instant));
}

export function launchNight(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Expected an India-local date');
  const scheduledAt = Date.parse(`${date}T22:00:00+05:30`);
  if (Date.now() < scheduledAt) throw new Error('The 10 PM India start time has not arrived');
  const prior = existsSync(LATEST) ? load() : null;
  if (prior && Date.parse(prior.startedAt) >= scheduledAt && localDate(prior.startedAt) === date) return prior;
  if (localDate(new Date()) !== date) throw new Error('Scheduled start date has passed without a run');
  return startNight({ replaceUnfinished: true });
}

const [command, id] = process.argv.slice(2);
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    if (command === 'status') {
      console.log(JSON.stringify(nightStatus(id), null, 2));
    } else if (command === 'start' || command === 'start-fresh' || command === 'resume' || command === 'launch') {
      const state = command === 'resume' ? load(id) : command === 'launch' ? launchNight(id)
        : startNight({ replaceUnfinished: command === 'start-fresh' });
      console.log(`Night ${state.id}; log ${nightLog(state.id)}`);
      await runNight(state);
      const { saveMorningReport } = await import('./morning.js');
      saveMorningReport(state.id);
      console.log(`Completed ${state.id} at ${state.completedAt}`);
    } else {
      throw new Error('Usage: node src/night.js start|start-fresh|resume|status [night-id] or launch <YYYY-MM-DD>');
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
