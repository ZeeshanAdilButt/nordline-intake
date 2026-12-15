// Golden scoring. Each golden case is an email with a known right answer: a record, or a
// route (desk with named rules, handoff, skipped). Every case runs on a fresh in-memory
// context, so cases cannot affect each other. Scores are kept per case and per field.
// gate() is the check that blocks a bundle that is not good enough or that breaks a case
// the live bundle passes.
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { createContext } from './context.js';
import { processEmail } from './engine.js';
import { readJson } from './util.js';

const same = isDeepStrictEqual;

// Returns { fields: { name: true/false }, route } for one finished run.
export function scoreRun(ctx, run, expect) {
  const fields = { route: run.route === expect.route };
  if (expect.record) {
    const made = ctx.erp.records[0] || {};
    for (const [field, want] of Object.entries(expect.record)) fields[field] = same(made[field], want);
  }
  if (expect.rules) {
    const failed = (run.facts.rules || []).filter((r) => !r.ok).map((r) => r.name).sort();
    fields.rules = same(failed, [...expect.rules].sort());
  }
  if (expect.reason) fields.reason = run.facts.skipReason === expect.reason;
  return fields;
}

export function loadCases(root) {
  return readJson(join(root, 'golden', 'cases.json'));
}

export async function runGolden(bundle, { root, config } = {}) {
  const base = createContext({ root, config });
  const cases = [];
  for (const item of loadCases(base.root)) {
    const ctx = createContext({ root, config });
    const email = readJson(join(ctx.root, 'fixtures', 'emails', item.email));
    const run = await processEmail(ctx, email, { bundle });
    const fields = scoreRun(ctx, run, item.expect);
    const failedFields = Object.keys(fields).filter((f) => !fields[f]);
    cases.push({ id: item.id, pass: failedFields.length === 0, route: run.route, fields, failedFields });
  }
  const passed = cases.filter((c) => c.pass).length;
  return { bundle, total: cases.length, passed, rate: passed / cases.length, cases };
}

// Refuse a candidate that scores under minScore, or that fails a case the live bundle passes.
export async function gate(candidate, live, minScore = 0.9, options = {}) {
  const [cand, base] = [await runGolden(candidate, options), await runGolden(live, options)];
  const broken = cand.cases.filter((c, i) => !c.pass && base.cases[i].pass).map((c) => c.id);
  const reasons = [];
  if (cand.rate < minScore) reasons.push(`score ${cand.passed}/${cand.total} is under the minimum ${minScore}`);
  if (broken.length) reasons.push(`breaks cases that ${live} passes: ${broken.join(', ')}`);
  return { candidate: cand, live: base, broken, reasons, allowed: reasons.length === 0 };
}
