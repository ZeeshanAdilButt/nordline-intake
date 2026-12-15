// The stand-in ERP. It keeps customers, suppliers, the catalogue, open POs and the records
// it has created. It behaves like a real one in the ways that matter for this course:
// idempotency keys, lost answers, "in progress", rate limits (429) and signed callbacks.
// Chaos is deterministic: it depends on a hash of the message id, never on luck.
import { createHash } from 'node:crypto';
import { sign } from './callbacks.js';
import { hashInt } from './util.js';

export class ErpTimeout extends Error {}

const tick = () => new Promise((resolve) => setImmediate(resolve));
const bodyHash = (record) => createHash('sha1').update(JSON.stringify(record)).digest('hex');
const DAY_MS = 86400000;

// data is the seed plus { records: [], keys: {}, seq: 0, events: 0 }.
export function createErp(data, { config, clock }) {
  const pending = new Set();
  const chaosDone = new Set();
  const callTimes = [];
  const messageOf = (key, record) => record.source?.messageId || key || '';
  const chaosApplies = (kind, messageId, percent) => percent > 0 && !chaosDone.has(`${kind}:${messageId}`) && hashInt(`${kind}:${messageId}`) % 100 < percent;

  function rateLimited() {
    const limit = config.chaos.rateLimitPerMinute;
    const now = clock.nowMs();
    while (callTimes.length && now - callTimes[0] >= 60000) callTimes.shift();
    if (limit > 0 && callTimes.length >= limit) return Math.ceil((60000 - (now - callTimes[0])) / 1000);
    callTimes.push(now);
    return 0;
  }

  function expire() {
    const cutoff = clock.nowMs() - config.keyRetentionDays * DAY_MS;
    for (const [key, seen] of Object.entries(data.keys)) if (seen.at < cutoff) delete data.keys[key];
  }

  const erp = {
    data,
    get records() { return data.records; },

    async create(recordType, record, key = null) {
      const wait = rateLimited();
      if (wait) return { error: 'rate_limited', status: 429, retryAfterSeconds: wait };
      const messageId = messageOf(key, record);
      if (key) {
        expire();
        const seen = data.keys[key];
        if (seen) {
          return seen.hash === bodyHash(record)
            ? { recordId: seen.recordId, alreadyExisted: true }
            : { error: 'key_reused_with_different_body' };
        }
        if (pending.has(key)) return { error: 'in_progress' };
        if (chaosApplies('inprogress', messageId, config.chaos.inProgressOncePercent)) {
          chaosDone.add(`inprogress:${messageId}`);
          return { error: 'in_progress' };
        }
        pending.add(key);
      }
      try {
        await tick();
        const recordId = `R-${String(++data.seq).padStart(4, '0')}`;
        data.records.push({ recordId, recordType, key, ...record });
        if (key) data.keys[key] = { recordId, hash: bodyHash(record), at: clock.nowMs() };
        if (chaosApplies('lost', messageId, config.chaos.lostAnswerPercent)) {
          chaosDone.add(`lost:${messageId}`);
          throw new ErpTimeout('the ERP did not answer in time');
        }
        return { recordId, alreadyExisted: false };
      } finally {
        if (key) pending.delete(key);
      }
    },

    // The fallback when keys are off: look up by customer, record type and the customer's own reference.
    async findByReference({ recordType, customerId, customerPo }) {
      await tick();
      return data.records.find((r) => r.recordType === recordType && r.customerId === customerId && r.customerPo === customerPo) || null;
    },

    // Builds a signed callback, the way the ERP would send it to our webhook.
    callback(event) {
      const body = JSON.stringify(event);
      const timestamp = String(Math.floor(clock.nowMs() / 1000));
      const eventId = `evt-${String(++data.events).padStart(4, '0')}`;
      const signature = sign(config.callbackSecret, timestamp, eventId, body);
      return { body, headers: { 'x-nordline-signature': signature, 'x-nordline-timestamp': timestamp, 'x-nordline-event-id': eventId } };
    },
  };
  return erp;
}

export function seedErp(seed) {
  return { ...JSON.parse(JSON.stringify(seed)), records: [], keys: {}, seq: 0, events: 0 };
}
