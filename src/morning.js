import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { nightStatus } from './night.js';
import { readJson } from './storage.js';

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const SIX_HOURS = 6 * 60 * 60 * 1000;
const clock = value => new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short',
}).format(new Date(value));
const escapeHtml = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const inline = value => JSON.stringify(value).replaceAll('|', '\\|');

function records(path) {
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
}

function dossier(id) {
  const state = nightStatus(id);
  const events = records(state.log);
  const logHash = createHash('sha256').update(readFileSync(state.log)).digest('hex');
  const completed = new Map(events.filter(event => event.kind === 'cycle.completed')
    .map(event => [event.cycle, event]));
  const failed = events.filter(event => event.kind === 'cycle.failed');
  const abandoned = events.some(event => event.kind === 'night.abandoned');
  const finish = events.findLast(event => event.kind === 'night.completed');
  const elapsed = finish ? Date.parse(finish.timestamp) - Date.parse(state.startedAt) : 0;
  const sixHours = Boolean(state.completedAt && finish && elapsed >= SIX_HOURS &&
    Array.from({ length: 13 }, (_, cycle) => completed.has(cycle)).every(Boolean));
  const cycles = [...completed.values()].sort((a, b) => a.cycle - b.cycle).map(event => {
    if (!UUID.test(event.runId)) throw new Error('Invalid batch ID in night log');
    const report = readJson(join('runs', event.runId, 'report.json'));
    if (report.runId !== event.runId) throw new Error('Batch report ID does not match its log');
    return { ...event, tasks: report.tasks };
  });
  const replay = cycles.flatMap(cycle => cycle.tasks).find(task =>
    task.outcomeId === 'regression' && task.evidence)?.evidence;
  return { state, cycles, failed, abandoned, sixHours, elapsed, replay, logHash };
}

export function morningReport(id) {
  const { state, cycles, failed, abandoned, sixHours, elapsed, replay, logHash } = dossier(id);
  const lines = [
    '# THE DAWN CASE FILE',
    '### Contract Fossil · Night Shift field report',
    '',
    `**Verdict:** ${sixHours ? 'Six-hour benchmark completed' : 'Six-hour completion not established'}`,
    `**Watch:** ${clock(state.startedAt)} → ${state.completedAt ? clock(state.completedAt) : abandoned ? 'abandoned' : 'stopped or still running'} (IST)`,
    `**Evidence:** ${cycles.length}/13 scheduled cycles completed · ${failed.length} logged failures · ${state.model}`,
    `**Case number:** \`${state.id}\``,
    `**Log fingerprint (SHA-256):** \`${logHash}\``,
    '',
    '> A tiny behavior change left a visible trace. This is a deliberately seeded benchmark, not a newly discovered production bug.',
    '',
    '## 01 / The fingerprint',
    '',
  ];
  if (replay) {
    lines.push('| Same input | Baseline | Candidate |', '| --- | --- | --- |',
      `| ${inline(replay.input)} | ${inline(replay.baseline)} | ${inline(replay.candidate)} |`,
      '', 'Scout proposed the example. Verifier called the local comparison tool. The baseline matched the expected output; the candidate diverged.', '');
  } else lines.push('No verified baseline/candidate difference was recorded.', '');
  lines.push('## 02 / The night watch', '',
    '| Cycle | Completed (IST) | Agent results | Evidence |',
    '| ---: | --- | --- | --- |');
  for (const cycle of cycles) {
    const results = cycle.tasks.map(task => `${task.taskId}: ${task.outcomeId}`).join('; ');
    lines.push(`| ${cycle.cycle + 1} | ${clock(cycle.timestamp)} | ${results} | \`runs/${cycle.runId}/events.jsonl\` |`);
  }
  if (!cycles.length) lines.push('| — | — | No completed cycles | — |');
  lines.push('', '## 03 / What the clock proves', '',
    sixHours ? `All 13 cycles and a completion event appear after ${(elapsed / 3_600_000).toFixed(2)} real hours.`
      : `A completed six-hour run is not established. Last completed cycle: ${cycles.length ? clock(cycles.at(-1).timestamp) : 'none'}.`,
    'Timestamps alone cannot prove that no person interacted with the computer.', '');
  if (failed.length) {
    lines.push('## Pauses and failures', '');
    for (const event of failed) lines.push(`- Cycle ${event.cycle + 1} at ${clock(event.timestamp)}: ${event.error}`);
    lines.push('');
  }
  lines.push('## Needs you before submission', '',
    '- Recheck this report against the log fingerprint before sharing; the fingerprint detects changes to the night log, but is not a signature.',
    '- Check the current SonarQube Cloud main quality gate: https://sonarcloud.io/summary/overall?id=Ananya6Daitkar_Shift&branch=main',
    '- Add a real repository chore or present this clearly as a seeded benchmark.',
    '- Review raw logs for private data before publishing evidence.',
    '- Record the short demo and complete the hackathon submission.', '',
    `Source: \`${state.log}\`. Generated from saved events and batch reports; no dialogue, timestamp or finding was invented.`, '');
  return lines.join('\n');
}

export function morningHtml(id) {
  const { state, cycles, sixHours, replay, logHash, abandoned } = dossier(id);
  const replayCards = replay ? [
    ['THE INPUT', replay.input], ['BASELINE PASSED', replay.baseline],
    ['CANDIDATE DIVERGED', replay.candidate],
  ].map(([label, value]) => `<div><small>${label}</small><code>${escapeHtml(JSON.stringify(value))}</code></div>`).join('')
    : '<p>No verified difference recorded.</p>';
  const rows = cycles.map(cycle => `<tr><td>${cycle.cycle + 1}</td><td>${escapeHtml(clock(cycle.timestamp))}</td><td>${escapeHtml(cycle.tasks.map(task => `${task.taskId}: ${task.outcomeId}`).join(' · '))}</td><td>${escapeHtml(cycle.runId.slice(0, 8))}</td></tr>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>The Dawn Case File</title><style>
:root{color-scheme:dark;font-family:ui-sans-serif,system-ui,sans-serif}*{box-sizing:border-box}body{margin:0;background:#0c1323;color:#e8eefb}main{max-width:1040px;margin:auto;padding:clamp(22px,5vw,70px)}header{border-top:5px solid #efad61;padding-top:22px}small,.eyebrow{letter-spacing:.18em;text-transform:uppercase;color:#efad61;font-size:.74rem}h1{font-family:Georgia,serif;font-size:clamp(3rem,9vw,6rem);line-height:.94;margin:18px 0}h2{font-family:Georgia,serif;font-size:2rem;margin:0 0 20px}p{line-height:1.6;color:#c8d5eb}.status{display:inline-block;border:1px solid #efad61;border-radius:100px;padding:9px 16px;color:#ffcd92;font-weight:700}section{margin:55px 0;padding-top:24px;border-top:1px solid #34425d}.meta{display:flex;gap:18px;flex-wrap:wrap;color:#aabbd6}.replay{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}.replay div{background:#17243a;border:1px solid #33415d;border-radius:12px;padding:20px;min-width:0}.replay code{display:block;white-space:pre-wrap;overflow-wrap:anywhere;margin-top:14px;font-size:1.05rem;color:#fff}table{border-collapse:collapse;width:100%;font-size:.88rem}td,th{text-align:left;border-bottom:1px solid #34425d;padding:12px 8px}th{color:#efad61}a{color:#ffd29c}aside{background:#18253b;border-left:4px solid #efad61;padding:20px;border-radius:0 12px 12px 0}li{margin:10px 0;line-height:1.5}footer{color:#91a4c2;font-size:.8rem;margin-top:55px}@media(max-width:650px){.replay{grid-template-columns:1fr}table{font-size:.72rem}td,th{padding:9px 4px}}
</style></head><body><main><header><div class="eyebrow">Contract Fossil / Night Shift / Evidence edition</div><h1>The Dawn<br>Case File</h1><span class="status">${sixHours ? 'SIX-HOUR BENCHMARK COMPLETED' : 'SIX-HOUR COMPLETION NOT ESTABLISHED'}</span><p>A deliberately seeded behavior change, examined by two Omega agents. Benchmark evidence, not a production discovery.</p><div class="meta"><span>${escapeHtml(clock(state.startedAt))} → ${state.completedAt ? escapeHtml(clock(state.completedAt)) : abandoned ? 'abandoned' : 'stopped or running'}</span><span>${cycles.length}/13 cycles</span><span>${escapeHtml(state.model)}</span></div></header><section><h2>01 / The fingerprint</h2><div class="replay">${replayCards}</div><p>The baseline and candidate ran on the same exact input. A local tool receipt backs the result.</p></section><section><h2>02 / The night watch</h2><table><thead><tr><th>#</th><th>Completed (IST)</th><th>Agent verdicts</th><th>Run ID</th></tr></thead><tbody>${rows}</tbody></table></section><section><h2>03 / The honest verdict</h2><aside><p>${sixHours ? 'All 13 scheduled cycles and the completion event are present after six real hours.' : 'The saved evidence does not establish six completed hours.'} Timestamps do not establish whether a person interacted with the computer.</p><p>Check the <a href="https://sonarcloud.io/summary/overall?id=Ananya6Daitkar_Shift&amp;branch=main">current SonarQube gate</a> separately. A real repository finding, demo video and submission review remain human work.</p></aside></section><footer>Case ${escapeHtml(state.id)} · Night log SHA-256 ${logHash} · Generated from saved events and reports. No dialogue, timestamps or findings invented.</footer></main></body></html>`;
}

export function saveMorningReport(id) {
  const state = nightStatus(id);
  const dir = join('runs', `night-${state.id}`);
  writeFileSync(join(dir, 'morning.md'), morningReport(state.id), { mode: 0o600 });
  writeFileSync(join(dir, 'morning.html'), morningHtml(state.id), { mode: 0o600 });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    saveMorningReport(process.argv[2]);
    console.log('Morning reports saved.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
