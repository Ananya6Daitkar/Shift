import assert from 'node:assert/strict';
import test from 'node:test';
import { scriptedModel } from '@future-agi/omega-core/testing';
import { investigate, providersFor, verdict } from '../src/workflow.js';

test('a Verifier claiming a regression without using its tool cannot publish one', async () => {
  const [scout] = providersFor(null);
  const verifier = scriptedModel({ id: 'unsupported-claim', turns: ['regression'] });
  let saved;
  const result = await investigate({ fixture: 'seeded-regression', samples: ['Ada '] }, {
    providers: [scout, verifier],
    onEvent(event, observations) {
      if (event.kind === 'workflow.checkpointed') saved = { checkpoint: event.checkpoint, observations };
    },
  });
  assert.equal(result.status, 'succeeded');
  assert.equal(result.output, 'regression');
  assert.equal(scout.calls, 1);
  assert.equal(verifier.calls, 1);
  assert.deepEqual(saved.observations, []);
  assert.equal(verdict(saved).outcomeId, 'abstain');
});

test('malformed proposals, different inputs and failing baselines all require abstention', () => {
  const observations = [{ input: 'Ada ', baseline: 'Ada', candidate: 'Ada ' }];
  for (const content of [
    'not JSON', 'null', '{}',
    JSON.stringify({ input: 'Ada', expected: 'Ada' }),
    JSON.stringify({ input: 'Ada ', expected: 'Anna' }),
  ]) {
    const nodes = { scout: { content }, verifier: { content: 'regression' } };
    const result = verdict({ checkpoint: { state: { nodes } }, observations });
    assert.equal(result.outcomeId, 'abstain');
  }
});
