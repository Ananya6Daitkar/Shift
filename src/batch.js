import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { atomicJson, openJournal, readJson } from './storage.js';
import { investigate, providersFor, verdict } from './workflow.js';

function saveEvent(event, observations, taskId, path, log) {
  const { kind, workflowRunId, nodeId, checkpoint, step } = event;
  if (kind === 'workflow.checkpointed') {
    // A partially executed Verifier must obtain fresh proof on retry.
    const receipts = checkpoint.completedNodeIds.includes('verifier') ? observations : [];
    atomicJson(path, { workflowRunId, checkpoint, observations: receipts });
    const stepId = checkpoint.completedNodeIds.at(-1) ?? 'input';
    log(kind, taskId, stepId, checkpoint.phase, `Checkpoint saved; next: ${checkpoint.nextNodeIds.join(', ') || 'none'}`, {
      workflowRunId, checkpointId: checkpoint.id, nextNodeIds: checkpoint.nextNodeIds,
    });
  } else if (kind.startsWith('workflow.step.')) {
    const outcome = kind.split('.').at(-1);
    log(kind, taskId, nodeId, outcome, `${nodeId} ${outcome}`, {
      workflowRunId, nodeKind: event.nodeKind, runtimeRunId: step?.runtimeRunId,
    });
  }
}

async function executeTask(run, task, journal, notify) {
  const path = join('.omega', run.runId, `${task.id}.checkpoint.json`);
  const saved = existsSync(path) ? readJson(path) : undefined;
  // Recovery can land after the output checkpoint but before the task journal append.
  if (saved?.checkpoint.completedNodeIds.includes('final')) return verdict(saved);
  const result = await investigate(task, {
    providers: providersFor(run.model), saved,
    onEvent(event, observations) {
      saveEvent(event, observations, task.id, path, journal.log);
      return notify?.(event);
    },
  });
  if (result.status !== 'succeeded') {
    throw new Error(`Workflow for ${task.id} ${result.status}. Check configuration and resume ${run.runId}.`);
  }
  return verdict(readJson(path));
}

export async function runBatch(run, { resume = false, notify } = {}) {
  const journal = openJournal(run);
  const action = resume ? 'resume' : 'start';
  journal.log(`run.${action}`, '$batch', 'batch', action, `${action} ${run.tasks.length} tasks (${run.model ?? 'scripted'})`);
  for (const task of run.tasks) {
    if (journal.hasResult(task.id)) continue;
    const result = await executeTask(run, task, journal, notify);
    journal.complete(task.id, result);
  }
  return journal.publish();
}
