// Child for the recovery test. Block inside Omega's awaited step-start event, not on a timer.
import { runBatch } from '../src/batch.js';
import { startRun } from '../src/storage.js';
import { readTasks } from '../src/tasks.js';

const run = startRun(readTasks('fixtures/tasks.json'), null);
await runBatch(run, {
  notify(event) {
    if (event.kind !== 'workflow.step.started' || event.nodeId !== 'verifier') return;
    return new Promise(resolve => {
      process.once('message', resolve); // Keep the IPC channel open until the parent kills us.
      process.send({ runId: run.runId, workflowRunId: event.workflowRunId });
    });
  },
});
