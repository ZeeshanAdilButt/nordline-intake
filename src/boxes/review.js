// The review boxes. "desk" is for emails the rules did not pass. "handoff" is for emails
// that a reader could not read after its last try. Both pause the run and add an item to
// the review list. The engine resumes the run later, from the box after the pause.

export function createReview(items = []) {
  return {
    items,
    add(item) {
      const id = `rv-${String(items.length + 1).padStart(4, '0')}`;
      const full = { id, status: 'open', ...item };
      items.push(full);
      return full;
    },
    get: (id) => items.find((item) => item.id === id),
    openFor: (runId) => items.find((item) => item.runId === runId && item.status === 'open'),
    open: () => items.filter((item) => item.status === 'open'),
  };
}

export async function desk(ctx, run) {
  const failed = run.facts.rules.filter((r) => !r.ok).map(({ name, detail }) => ({ name, detail }));
  const item = ctx.review.add({
    runId: run.id, kind: 'desk', subject: run.email.subject, from: run.email.from,
    record: run.record, failed, evidence: run.record.lines.map((l) => l.quote),
  });
  run.route = 'desk';
  return { pause: true, outcome: 'waiting', note: `review item ${item.id}: ${failed.map((f) => f.name).join(', ')}` };
}

export async function handoff(ctx, run) {
  const info = run.facts.handoff || { box: 'unknown', reason: 'unknown', problems: [] };
  const item = ctx.review.add({
    runId: run.id, kind: 'handoff', subject: run.email.subject, from: run.email.from,
    failed: [{ name: `${info.box}_${info.reason}`, detail: info.problems.join(' ') }], record: null, evidence: [],
  });
  run.route = 'handoff';
  return { pause: true, outcome: 'waiting', note: `review item ${item.id}: ${info.box} ${info.reason}, a person reads it` };
}
