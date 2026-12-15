// The reader boxes (model). Order, PO confirmation and invoice readers share one runner.
// The runner builds the checks for the harness, calls it, and builds the working record.
import { documentText } from '../document.js';
import { checkRead } from './checks.js';
import { boxSettings, giveUp, modelBox } from './common.js';

// One builder per record type. To add a document type, add a builder here.
export const recordBuilders = {
  order: (run, out) => ({
    recordType: run.facts.kind, customerId: run.facts.sender.partyId, customerPo: out.customerPo,
    deliveryDate: out.deliveryDate, lines: out.lines.map((line) => ({ ...line, match: null })), total: out.total,
  }),
  po_confirmation: (run, out) => ({ recordType: 'po_confirmation', supplierId: run.facts.sender.partyId, lines: out.lines }),
  invoice: (run, out) => ({
    recordType: 'invoice', supplierId: run.facts.sender.partyId, invoiceNo: out.invoiceNo,
    invoiceDate: out.invoiceDate, poCode: out.poCode, lines: out.lines, total: out.total,
  }),
};
recordBuilders.inquiry = recordBuilders.order;

async function runReader(ctx, run, name, box) {
  const text = documentText(run.email);
  const format = run.facts.numberFormat || 'point';
  const settings = boxSettings(run, box);
  const extraChecks = settings.checks === false ? () => [] : (answer) => checkRead({ text, format, answer });
  const result = await modelBox(ctx, run, name, box, { input: run.email, extraChecks });
  if (!result.ok) return giveUp(run, name, result);
  run.record = recordBuilders[run.facts.kind](run, result.output);
  const rows = result.output.lines.length;
  return { outcome: 'ok', model: true, attempts: result.attempts, note: `${rows} row${rows === 1 ? '' : 's'} read` };
}

export const readOrder = runReader;
export const readPo = runReader;
export const readInvoice = runReader;
