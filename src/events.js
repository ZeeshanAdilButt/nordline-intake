// The run log and the fixed clock.
// Events are plain objects. With a file, each event is also appended as one JSON line.
// The clock never reads the real time, so demo output is the same every run.
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export function createClock(startIso) {
  let ms = Date.parse(startIso);
  return {
    nowMs: () => ms,
    now: () => new Date(ms).toISOString(),
    date: () => new Date(ms).toISOString().slice(0, 10),
    advance: (by) => { ms += by; },
  };
}

const MASKED_FIELDS = new Set(['subject', 'body', 'text', 'quote', 'from']);

function mask(event) {
  const out = {};
  for (const [key, value] of Object.entries(event)) out[key] = MASKED_FIELDS.has(key) ? '[masked]' : value;
  return out;
}

export function createLog({ file = null, clock, maskText = false }) {
  const events = [];
  if (file) mkdirSync(dirname(file), { recursive: true });
  return {
    events,
    emit(event) {
      const full = { t: clock.now(), ...event };
      const stored = maskText ? mask(full) : full;
      events.push(stored);
      if (file) appendFileSync(file, JSON.stringify(stored) + '\n');
    },
  };
}
