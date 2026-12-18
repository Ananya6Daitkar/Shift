import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { nightStatus } from './night.js';
import { readJson } from './storage.js';

function records(path) {
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
}

export function morningReport(id) {
  const state = nightStatus(id);
  const events = records(state.log);
  const completed = events.filter(event => event.kind === 'cycle.completed');
  const failed = events.filter(event => event.kind === 'cycle.failed');
  const elapsed = Date.parse(state.completedAt ?? new Date().toISOString()) - Date.parse(state.startedAt);
  const sixHours = state.completedAt !== null && elapsed >= 6 * 60 * 60 * 1000;
  const lines = [
    '# Contract Fossil morning report',
    '',
    `Night ID: \`${state.id}\``,
    `Started: ${state.startedAt}`,
    `Ended: ${state.completedAt ?? 'Still running or stopped'}`,
    `Six-hour status: **${sixHours ? 'Completed' : 'Not established'}**`,
    `Model: ${state.model}`,
    `Cycles completed: ${completed.length}; failed: ${failed.length}`,
    '',
    '## Findings',
    '',
    'This run uses a deliberately seeded fixture benchmark. It does not claim an independent production finding.',
    '',
  ];
  for (const event of completed) {
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(event.runId)) {
      throw new Error('Invalid batch ID in night log');
    }
    const report = readJson(join('runs', event.runId, 'report.json'));
    lines.push(`### Cycle ${event.cycle + 1} at ${event.timestamp}`);
    lines.push('');
    for (const task of report.tasks) lines.push(`- ${task.taskId}: **${task.outcomeId}** — ${task.summary}`);
    lines.push(`- Evidence: \`runs/${event.runId}/events.jsonl\``, '');
  }
  if (!completed.length) lines.push('No completed cycles yet.', '');
  if (failed.length) {
    lines.push('## Failures requiring attention', '');
    for (const event of failed) lines.push(`- Cycle ${event.cycle + 1} at ${event.timestamp}: ${event.error}`);
    lines.push('');
  }
  lines.push('## Submission checks', '', '- SonarQube Cloud quality gate: **Not established by this report**',
    '- Real repository finding: **Not established by this benchmark**',
    '- Human review is required before claiming submission readiness.', '');
  return lines.join('\n');
}

if (process.argv[1]?.endsWith('/morning.js')) {
  try {
    const id = process.argv[2];
    const state = nightStatus(id);
    const path = join('runs', `night-${state.id}`, 'morning.md');
    writeFileSync(path, morningReport(id), { mode: 0o600 });
    console.log('Morning report saved.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
