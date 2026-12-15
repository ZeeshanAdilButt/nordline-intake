// The check box (rules). Rules are plain code over facts. All applicable rules must be true
// to publish. Each rule has a name, so the desk and the golden set can say which one failed.
// To add a document type, add its rules to rulesFor at the bottom.
import { round2, sameCents } from '../util.js';

const DAY_MS = 86400000;
const daysFromToday = (clock, date) => (Date.parse(date) - Date.parse(clock.date())) / DAY_MS;
const rule = (name, ok, detail = '') => ({ name, ok, detail });

const senderKnown = (run) => rule('sender_known', run.facts.sender.found, `The sender is not known: ${run.facts.sender.reasons[0]}.`);
const noInjection = (run) => rule('no_injection', !run.facts.injection, 'The email contains instruction-like text.');

function linesMatched(run) {
  const bad = run.record.lines.map((l, i) => ({ l, n: i + 1 })).filter(({ l }) => l.match?.status !== 'matched');
  return rule('lines_matched', !bad.length, bad.map(({ l, n }) => `line ${n} (${l.code || l.description}) is ${l.match?.status}`).join('; '));
}

function quantitiesPositive(run) {
  const bad = run.record.lines.filter((l) => !(l.quantity > 0));
  return rule('quantities_positive', !bad.length, `${bad.length} line(s) have a quantity that is not above zero`);
}

function pricesPositive(run) {
  const bad = run.record.lines.filter((l) => l.unitPrice !== null && !(l.unitPrice > 0));
  return rule('prices_positive', !bad.length, `${bad.length} line(s) have a unit price that is not above zero`);
}

function pricesInBand(ctx, run) {
  const band = ctx.config.review.priceBand;
  const bad = [];
  for (const line of run.record.lines) {
    const product = ctx.erp.data.catalogue.find((p) => p.code === line.match?.code);
    if (!product || !(line.unitPrice > 0)) continue;
    if (Math.abs(line.unitPrice - product.price) / product.price > band) bad.push(`${product.code} at ${line.unitPrice} (list ${product.price})`);
  }
  return rule('prices_in_band', !bad.length, `outside the ${band * 100} percent band: ${bad.join(', ')}`);
}

// Orders and invoices must carry their money fields. A missing price or total is not a pass.
function amountsPresent(run) {
  const { lines, total } = run.record;
  const missing = lines.filter((l) => typeof l.unitPrice !== 'number' || typeof l.lineTotal !== 'number').length;
  const noTotal = typeof total !== 'number';
  return rule('amounts_present', !missing && !noTotal, `${missing} line(s) lack a price or line total${noTotal ? ', and there is no total' : ''}`);
}

function totalsAddUp(run) {
  const { lines, total } = run.record;
  const lineOff = lines.filter((l) => [l.quantity, l.unitPrice, l.lineTotal].every((v) => typeof v === 'number') && !sameCents(round2(l.quantity * l.unitPrice), l.lineTotal));
  const sum = round2(lines.reduce((s, l) => s + (l.lineTotal || 0), 0));
  const totalOff = typeof total === 'number' && lines.every((l) => typeof l.lineTotal === 'number') && !sameCents(sum, total);
  return rule('totals_add_up', !lineOff.length && !totalOff, totalOff ? `lines add up to ${sum} but the total is ${total}` : `${lineOff.length} line total(s) are wrong`);
}

function poCodesExist(ctx, run) {
  const codes = run.record.recordType === 'invoice' ? [run.record.poCode] : run.record.lines.map((l) => l.poCode);
  const unknown = [...new Set(codes)].filter((code) => !ctx.erp.data.openPos.some((po) => po.code === code));
  return rule('po_codes_exist', !unknown.length, `unknown PO code(s): ${unknown.join(', ')}`);
}

function poLinesOwnPo(run) {
  const bad = run.record.lines.filter((l) => !l.quote.includes(l.poCode));
  return rule('po_lines_own_po', !bad.length, `${bad.length} row(s) carry a PO code that is not on their own row`);
}

function datesSensible(ctx, run) {
  const { clock, config } = ctx;
  const { recordType, deliveryDate, invoiceDate, lines } = run.record;
  const max = config.review.deliveryMaxDays;
  const inFuture = (date) => { const d = daysFromToday(clock, date); return d >= 0 && d <= max; };
  let ok = true;
  if (deliveryDate) ok = ok && inFuture(deliveryDate);
  if (recordType === 'po_confirmation') ok = ok && lines.every((l) => !l.confirmedDate || inFuture(l.confirmedDate));
  if (invoiceDate) { const d = daysFromToday(clock, invoiceDate); ok = ok && d <= 0 && d >= -config.review.invoiceMaxAgeDays; }
  return rule('dates_sensible', ok, 'a date is in the past, too far ahead or not a date');
}

function invoiceLimit(ctx, run) {
  const limit = ctx.config.review.invoiceLimit;
  return rule('invoice_limit', typeof run.record.total === 'number' && run.record.total <= limit, `an invoice above ${limit}, or with no total, always goes to a person`);
}

const orderRules = (ctx, run) => [senderKnown(run), noInjection(run), linesMatched(run), quantitiesPositive(run), amountsPresent(run), pricesPositive(run), pricesInBand(ctx, run), totalsAddUp(run), datesSensible(ctx, run)];

// One list of rules per record type.
export const rulesFor = {
  order: orderRules,
  inquiry: (ctx, run) => [senderKnown(run), noInjection(run), linesMatched(run), quantitiesPositive(run), datesSensible(ctx, run)],
  po_confirmation: (ctx, run) => [senderKnown(run), noInjection(run), quantitiesPositive(run), poCodesExist(ctx, run), poLinesOwnPo(run), datesSensible(ctx, run)],
  invoice: (ctx, run) => [senderKnown(run), noInjection(run), quantitiesPositive(run), amountsPresent(run), pricesPositive(run), totalsAddUp(run), poCodesExist(ctx, run), datesSensible(ctx, run), invoiceLimit(ctx, run)],
};

export async function check(ctx, run) {
  const results = rulesFor[run.record.recordType](ctx, run);
  run.facts.rules = results;
  const failed = results.filter((r) => !r.ok);
  return {
    outcome: failed.length ? 'no' : 'yes',
    note: failed.length ? `failed: ${failed.map((r) => r.name).join(', ')}` : `all ${results.length} rules true`,
  };
}
