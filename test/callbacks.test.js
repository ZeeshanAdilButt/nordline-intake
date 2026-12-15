import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verifyCallback } from '../src/callbacks.js';
import { createContext } from '../src/context.js';

const secret = createContext().config.erp.callbackSecret;
const setup = () => {
  const ctx = createContext();
  const callback = ctx.erp.callback({ type: 'record.updated', recordId: 'R-0001' });
  const options = { secret, nowSeconds: Math.floor(ctx.clock.nowMs() / 1000), seenIds: new Set() };
  return { ctx, callback, options };
};

test('a genuine callback is accepted', () => {
  const { callback, options } = setup();
  assert.deepEqual(verifyCallback(callback, options), { ok: true });
});

test('a callback with a changed body is refused', () => {
  const { callback, options } = setup();
  const tampered = { ...callback, body: callback.body.replace('R-0001', 'R-9999') };
  assert.equal(verifyCallback(tampered, options).reason, 'bad_signature');
});

test('a callback with a changed timestamp is refused', () => {
  const { callback, options } = setup();
  const headers = { ...callback.headers, 'x-nordline-timestamp': String(Number(callback.headers['x-nordline-timestamp']) + 1) };
  assert.equal(verifyCallback({ ...callback, headers }, options).reason, 'bad_signature');
});

test('a callback that is older than five minutes is refused', () => {
  const { callback, options } = setup();
  assert.equal(verifyCallback(callback, { ...options, nowSeconds: options.nowSeconds + 301 }).reason, 'old_timestamp');
  assert.equal(verifyCallback(callback, { ...options, nowSeconds: options.nowSeconds + 299 }).ok, true);
});

test('the same event id is refused the second time', () => {
  const { callback, options } = setup();
  verifyCallback(callback, options);
  assert.equal(verifyCallback(callback, options).reason, 'repeated_event');
});

test('a callback signed with another secret, or with missing headers, is refused', () => {
  const { callback, options } = setup();
  assert.equal(verifyCallback(callback, { ...options, secret: 'wrong' }).reason, 'bad_signature');
  assert.equal(verifyCallback({ body: callback.body, headers: {} }, options).reason, 'missing_headers');
});

test('a replay with a different event id is refused because the id is signed', () => {
  const { callback, options } = setup();
  const replay = { ...callback, headers: { ...callback.headers, 'x-nordline-event-id': 'evt-9999' } };
  assert.equal(verifyCallback(replay, options).reason, 'bad_signature');
});

test('a signed timestamp that is not a whole number is refused', async () => {
  const { sign } = await import('../src/callbacks.js');
  const { options } = setup();
  const body = '{"a":1}';
  for (const timestamp of ['abc', '1.5', '', 'NaN']) {
    const headers = { 'x-nordline-timestamp': timestamp, 'x-nordline-event-id': 'e1', 'x-nordline-signature': sign(secret, timestamp, 'e1', body) };
    assert.notEqual(verifyCallback({ body, headers }, options).ok, true, timestamp);
  }
});
