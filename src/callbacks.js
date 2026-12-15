// Signed callbacks from the ERP. The ERP signs "timestamp.eventId.body" with a shared secret.
// verifyCallback checks the signature in constant time, rejects old timestamps and
// rejects an event id it has seen before.
import { createHmac, timingSafeEqual } from 'node:crypto';

export const sign = (secret, timestamp, eventId, rawBody) =>
  createHmac('sha256', secret).update(`${timestamp}.${eventId}.${rawBody}`).digest('hex');

// seenIds is a Set that the receiver keeps between calls.
export function verifyCallback({ body, headers }, { secret, nowSeconds, seenIds, maxAgeSeconds = 300 }) {
  const signature = headers['x-nordline-signature'];
  const timestamp = headers['x-nordline-timestamp'];
  const eventId = headers['x-nordline-event-id'];
  if (!signature || !timestamp || !eventId) return { ok: false, reason: 'missing_headers' };
  if (!/^\d{1,15}$/.test(timestamp)) return { ok: false, reason: 'bad_timestamp' };

  const expected = Buffer.from(sign(secret, timestamp, eventId, body), 'hex');
  const given = Buffer.from(signature, 'hex');
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { ok: false, reason: 'bad_signature' };
  if (Math.abs(nowSeconds - Number(timestamp)) > maxAgeSeconds) return { ok: false, reason: 'old_timestamp' };
  if (seenIds.has(eventId)) return { ok: false, reason: 'repeated_event' };
  seenIds.add(eventId);
  return { ok: true };
}
