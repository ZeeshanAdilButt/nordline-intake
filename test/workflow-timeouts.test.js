// A real model takes seconds to answer. If a model box waits only a moment, every real call is aborted and
// booked as an unknown cost, and the intake gives up. This test keeps the timeouts long enough for a real model.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const workflow = JSON.parse(readFileSync(new URL('../workflow.json', import.meta.url), 'utf8'));

test('every model box waits at least 30 seconds', () => {
  const modelBoxes = Object.entries(workflow.boxes).filter(([, box]) => box.settings && box.settings.prompt);
  assert.ok(modelBoxes.length >= 5, 'expected the five model boxes');
  for (const [name, box] of modelBoxes) {
    assert.ok(box.settings.timeoutMs >= 30000, `${name} waits only ${box.settings.timeoutMs} ms; a real model needs seconds, so use 30000 or more`);
  }
});
