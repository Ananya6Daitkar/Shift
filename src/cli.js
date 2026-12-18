import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { runBatch } from './batch.js';
import { loadRun, startRun } from './storage.js';
import { readTasks } from './tasks.js';
import { providersFor } from './workflow.js';

function selectRun(command, argument) {
  if (command === 'resume') {
    const run = loadRun(argument);
    if (run.model && existsSync('.env')) loadEnvFile();
    return run;
  }
  const tasks = readTasks(argument ?? 'fixtures/tasks.json');
  if (command === 'demo') return startRun(tasks, null);
  if (existsSync('.env')) loadEnvFile();
  const model = process.env.OMEGA_LIVE_MODEL?.trim();
  if (!model) throw new Error('Set OMEGA_LIVE_MODEL to a tool-capable vendor:model for a live run.');
  providersFor(model); // Validate the route and credentials before replacing the latest-run pointer.
  return startRun(tasks, model);
}

try {
  const [command, argument, extra] = process.argv.slice(2);
  if (!['demo', 'resume', 'live'].includes(command) || extra !== undefined) {
    throw new Error('Usage: node src/cli.js demo|live [fixtures/name.json] or resume [run-id]');
  }
  const run = selectRun(command, argument);
  console.log(`Run ${run.runId} (${run.model ?? 'scripted'})`);
  const report = await runBatch(run, { resume: command === 'resume' });
  for (const { taskId, outcomeId, summary } of report.tasks) {
    console.log(`${taskId}: ${outcomeId} — ${summary}`);
  }
  console.log(`Report: runs/${run.runId}/report.json`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
