# Contract Fossil MVP plan

Chore: inspect a proposed JavaScript/TypeScript change overnight for an undocumented behavior regression. Two Omega agents cooperate: a Scout nominates a behavior contract from a fixture and source context; a Verifier runs the same assertion on the base and candidate revisions, records evidence, and refuses unproved claims. A later Tirion repair stage can be added after this core is reliable.

1. Use the official Omega checkpoint recipe to persist each completed workflow step atomically and resume after process termination.
2. Use the nightly recipe's scheduling pattern only where it adds value; the MVP runs on demand with a repeatable batch input.
3. Write structured timestamped JSONL events under `runs/`, including start, scout, verify, checkpoint, resume, and final report events.
4. Keep source code, fixtures, and tests in this repository. Keep runtime state and credentials out of Git.
5. Verify a base-pass/candidate-fail example and a no-regression example. Kill during a later step and show the first completed step was not repeated.
6. Keep a SonarQube Cloud connection and passing main quality gate as the submission gate. Do not claim it passes until the live project confirms it.

Implementation must use Tirion as the primary coding tool for hackathon eligibility. If Tirion is unavailable, setup and research can proceed, but a Codex-authored implementation must be disclosed and should not be presented as satisfying that requirement.
