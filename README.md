# Contract Fossil Night Shift

An on-demand Node.js prototype for checking a proposed JavaScript behavior change. Two Omega agents select and test **one example per task**. The included demo is a short, deterministic, scripted experiment, not an autonomous overnight run.

## Run locally

Use Node.js **22.18+** and npm from the checkout root. On a fresh checkout run `npm ci` to install the locked `@future-agi` dependencies. Skip installation if they are already installed. The demo and tests need no provider key.

```sh
npm test
npm run demo
npm run resume
```

`demo` starts a new scripted batch and prints its UUID and report path. `resume` uses the latest batch; `npm run resume -- <run-id>` selects an older one. Resuming a finished batch checks the report without rerunning either agent. Resuming a **live** batch can make billable model calls.

For `fixtures/tasks.json` the expected results are:

| Task | Baseline | Candidate | Outcome |
| --- | --- | --- | --- |
| `seeded-trailing-space` (deliberately broken) | `trim()` | `trimStart()` | `regression` |
| `control-trim` (equivalent on this input) | `trim()` | `trimStart().trimEnd()` | `abstain` |

Both test `"  Ada Lovelace  "`, the single bounded benchmark sample. The expected result is `"Ada Lovelace"`; the seeded candidate leaves two trailing spaces. An abstention means no regression was established, **not** that two functions are equivalent.

## How the agents work

`src/workflow.js` builds an `AgentWorkflowRunner` over an `OmegaRuntime` with two real `agentStep` nodes, not a shell pipeline:

1. **Scout** has no tools. It receives the display-name specification, both trusted JavaScript function sources and the listed samples. It proposes JSON with `input` and `expected`. The scripted provider uses a whitespace heuristic; a live provider receives the same context.
2. **Verifier** receives Scout's output through `nodes.scout.content`. Its only tool, `compare`, runs both local functions on the same listed input. For local Ollama runs, the Verifier uses a deterministic scripted provider so it requests the comparison reliably. The tool captures the actual observation separately from the model response.
3. The output step completes the graph. The reporter requires an exact input match, a passing baseline, a differing candidate **and** a Verifier response of `regression`. Missing proof or an unsupported claim results in abstention. Workflow failures stop the batch for recovery rather than counting as passing tests.

The runtime and testing providers come from `@future-agi/omega-core`. This slice does not require an external memory service, SDK server or scheduler.

## Task input

`npm run demo -- fixtures/tasks.json` also accepts a different local `fixtures/<name>.json` file. Example single-task manifest:

```json
[
  { "id": "trailing-space", "fixture": "seeded-regression", "samples": ["Grace", "Grace "] }
]
```

Use a regular file up to 256 KiB, 1–100 tasks, a unique lowercase ID starting with a letter (letters, digits and hyphens, up to 48 characters), and 1–16 strings of at most 100 JavaScript code units per task. Only `seeded-regression` and `control` are registered. Extra fields, including commands, are rejected. The program does not import manifest-specified code, run repository instructions, or execute model-supplied commands. Adding a new behavior requires reviewed changes to `src/tasks.js` and the scripted strategy. This is not a sandbox for untrusted repositories.

## Recovery and evidence

`src/batch.js` follows cookbook 39's awaited `workflow.checkpointed` event and `runner.resume` pattern. `src/storage.js` flushes a temporary file beside its destination and renames it atomically. State and evidence are relative to the working directory:

- `.omega/latest.json` and `.omega/<run-id>/run.json` select a batch and freeze its manifest and model name, not provider keys.
- `.omega/<run-id>/<task-id>.checkpoint.json` holds the latest Omega checkpoint, workflow run ID and committed Verifier observations. A restart uses the checkpoint's original input and scheduled frontier. A completed output checkpoint can be reported even if the process died before journaling its outcome.
- `runs/<run-id>/events.jsonl` records real UTC timestamps, batch/task/step/outcome IDs, readable summaries, step starts and finishes, checkpoint IDs, resume events and results. Omega can allocate a new workflow run ID on resume; the batch UUID and task IDs stay stable.
- `runs/<run-id>/report.json` is derived from the journal's `task.completed` records in manifest order. Publication requires every task. Repeated publication leaves a matching file alone; recovery replaces stale, missing or malformed reports and appends a missing publication marker only once. A torn final JSONL fragment is discarded, not a malformed newline-terminated record.

A step interrupted **before its checkpoint commits can repeat**, including a paid model request. The comparison is local and repeatable. The journal guards final task and report effects, not external services. Future write tools need their own durable idempotency keys. Use one writer per batch, trusted local storage and unchanged code across recovery. There is no concurrent-writer lock, tamper protection, or guarantee against disk loss or power failure. Keep both state and journal for recovery.

Raw runs and `.omega/` are ignored. Checkpoints may contain prompts, sample data, model output or errors. Review and redact evidence manually before copying selected files to `runs/evidence/`, which is eligible for Git. Never publish credentials or raw state.

## Tests

`npm test` uses Node's built-in test runner. The recovery test forks a process, waits for Omega's Verifier-start notification after the Scout checkpoint, sends **SIGKILL**, then invokes the resume CLI in a new process. It checks the saved Scout runtime ID, the step history (one Scout start, two Verifier starts), proof and single publication. Tests also cover the control, unsupported model claims, unsafe task fields, repeated publication, stale reports and a torn journal tail. Scratch directories live under `.omega/` and are independent of the demo's latest-run pointer. No clock acceleration is used.

## Optional live model

For a local run without API charges, start Ollama, pull the tool-capable `qwen3:1.7b` model, and set `OMEGA_LIVE_MODEL=ollama:qwen3:1.7b` in a private `.env` using `.env.example` as a guide. The bounded benchmark passed a complete local smoke test: Scout selected the sample, Verifier compared both implementations, the seeded regression was confirmed and the control abstained. Local inference uses your computer's memory, power and disk space. Do not put credentials in the model name or manifest.

```sh
npm run live -- fixtures/tasks.json
```

For local Ollama mode, Scout uses Omega's `createLiveModel` with a one-call budget per task attempt and Verifier uses a deterministic scripted provider with a real comparison tool. Other live providers use a five-call budget shared by both agents per task attempt. These are not caps across restarts. Live mode sends fixture context and tool data to the configured provider; use only approved data. Missing configuration is an error. `demo` always selects scripted providers.

## Six-hour local run

With Ollama running and the model installed, use `npm run night -- start` from the checkout. It runs the two-agent live batch at the start and every 30 minutes through the six-hour mark. The command must remain alive on this Mac; on macOS, `caffeinate -i npm run night -- start` prevents idle sleep while it runs. Keep the Mac powered and connected. `npm run night -- status` shows the current night ID, cycle and log. If the process stops, `npm run night -- resume` uses the saved run ID and Omega checkpoint. A failed cycle stops the process and must be resumed after fixing its cause. The real log is `runs/night-<id>/events.jsonl`; each cycle also has its own `runs/<run-id>/events.jsonl` and report. Do not edit timestamps or claim a complete night before `night.completed` records at least six real hours. Raw logs remain ignored until reviewed for secrets and copied into `runs/evidence/`.

The current night command repeats the fixed fixture batch. It proves unattended timing and recovery, but still needs a real repository chore before it is a strong hackathon submission.

After a completed run, the supervisor writes `runs/night-<id>/morning.md` and a shareable `morning.html` from saved events and batch reports. `npm run morning -- <night-id>` regenerates both for any run, including an incomplete one. The Dawn Case File presents a same-input replay, a cycle-by-cycle watch, an honest six-hour verdict and a human-review list. It labels the seeded benchmark and does not claim a current SonarQube pass or a real repository finding without separate evidence. If an earlier run stopped with a long gap, `npm run night -- start-fresh` records its abandonment and starts a separate six-hour case; do not stitch logs from two nights.

## Hackathon status

Tirion authored the original checkpointed Omega workflow. Codex assisted with research, setup, review, and the local six-hour supervisor. Tirion remains the primary coding tool used for the original agent implementation.

This MVP includes an on-demand batch and a local six-hour supervisor. It does not inspect arbitrary Git revisions or repair code. A **genuine six-hour unattended run** with time-stamped evidence and a **passing SonarQube Cloud quality gate on `main`** remain outstanding hackathon requirements. Neither is established by local tests or the scripted demo.
