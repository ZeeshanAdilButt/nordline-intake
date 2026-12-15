import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createContext } from '../src/context.js';
import { processEmail } from '../src/engine.js';
import { email } from '../test-support/helpers.js';

test('daily spending is saved in data/ and restored by the next command', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nordline-'));
  try {
    const first = createContext({ dataDir: dir });
    await processEmail(first, email('01-clean-order.json'), { bundle: 'b2' });
    const spent = first.budget.spentToday();
    assert.ok(spent > 0);
    first.save();
    const second = createContext({ dataDir: dir });
    assert.equal(second.budget.spentToday(), spent);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the day limit holds across commands', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nordline-'));
  try {
    const config = { budget: { perDay: 0.05 } };
    const first = createContext({ dataDir: dir, config });
    await processEmail(first, email('01-clean-order.json'), { bundle: 'b2' });
    first.save();
    const second = createContext({ dataDir: dir, config });
    const run = await processEmail(second, { ...email('01-clean-order.json'), messageId: 'later@x' }, { bundle: 'b2' });
    assert.equal(run.route, 'handoff');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
