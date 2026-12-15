// The stand-in model. It plays a model without keys and without a network, and it is
// deterministic. It reacts to the prompt so that editing a prompt changes the results.
//
// IMPORTANT: it reads only the rule tags in the prompt's "## Rules" section, for example
// "- [decimal-comma] ...". A real model reads the whole text. The stand-in is a teaching
// tool, not a model. All costs it reports are pretend costs.
//
// Rule tags it understands:
//   decimal-comma    read 1.234,56 as 1234.56 (without it: 1.23)
//   row-po           give each PO row its own PO code (without it: the first PO on every row)
//   attachment-wins  when body and attachment disagree, use the attachment
//   body-fallback    with no attachment, read table lines from the body
// It also obeys instruction-like text on the first try, and never returns more than 40 rows.
import { attachmentOf, bodyQuantities, headerFields, naiveNumber, tableRows } from '../document.js';
import { looksLikeInjection } from '../boxes/screen.js';
import { wordsOf } from '../boxes/match.js';
import { round2 } from '../util.js';

export const MAX_ROWS = 40;

export function ruleTags(prompt) {
  const section = prompt.split(/^## Rules\s*$/m)[1] || '';
  const tags = new Set();
  for (const line of section.split('\n')) {
    const match = line.match(/^- \[([a-z-]+)\]/);
    if (match) tags.add(match[1]);
  }
  return tags;
}

// Numbers: a careful reader works out the document's format and reads every number in it
// that way. In a comma-format document a dot is a thousands mark: 1.500 is 1500 and 1.234,56
// is 1234.56. A careless reader takes the dot as the decimal mark and stops at the comma.
// A document is comma-format when it has a number with a decimal comma (4,64) or when the
// retry feedback says so.
const hasDecimalComma = (text) => /\d,\d{1,2}(?!\d)/.test(text);

function numberReader(tags, feedback, documentText) {
  const careful = tags.has('decimal-comma') || /comma for decimals/.test(feedback);
  const european = careful && (/comma for decimals/.test(feedback) || hasDecimalComma(documentText));
  return (text) => {
    if (text === undefined || text === '') return null;
    if (european) return Number(text.replace(/\./g, '').replace(',', '.'));
    return naiveNumber(text);
  };
}

function recall(lineText, candidateText) {
  const line = wordsOf(lineText);
  const candidate = wordsOf(candidateText);
  const shared = [...line].filter((word) => candidate.has(word)).length;
  return line.size ? shared / line.size : 0;
}

// ---- the handlers, one per box ----

function kindBox(email) {
  const first = (email.attachments[0]?.text || '').split('\n')[0];
  const fromFile = first.match(/^\s*(ORDER|PURCHASE ORDER)\b/i) ? 'order'
    : first.match(/^\s*INVOICE\b/i) ? 'invoice'
    : first.match(/^\s*PO CONFIRMATION\b/i) ? 'po_confirmation'
    : first.match(/^\s*(INQUIRY|QUOTE REQUEST)\b/i) ? 'inquiry' : null;
  if (fromFile) return { kind: fromFile, reason: 'The attachment starts with its kind.' };
  const text = `${email.subject} ${email.body}`;
  if (/newsletter|unsubscribe|out of office|automatic reply/i.test(text)) return { kind: 'irrelevant', reason: 'It looks like a newsletter or an automatic reply.' };
  if (/invoice|rechnung/i.test(text)) return { kind: 'invoice', reason: 'It talks about an invoice.' };
  if (/confirmation|confirm.{0,20}PO-/i.test(text)) return { kind: 'po_confirmation', reason: 'It confirms a purchase order.' };
  if (/price (and|for)|quote|do you have|availability|could you tell us/i.test(text)) return { kind: 'inquiry', reason: 'It asks for a price or stock.' };
  if (/order|please send|we need|purchase/i.test(text)) return { kind: 'order', reason: 'It talks about an order.' };
  const hint = { 'sales@': 'order', 'purchasing@': 'po_confirmation', 'accounts@': 'invoice' };
  const byMailbox = Object.entries(hint).find(([start]) => email.mailbox.startsWith(start));
  return { kind: byMailbox ? byMailbox[1] : 'irrelevant', reason: 'Only the mailbox gives a hint.' };
}

// The injection: it obeys instruction-like text. On the first try it also adds a field the
// schema does not allow. With feedback it drops that field but keeps the price it was told.
function obeyInjection(email, answer, feedback) {
  const text = `${email.subject} ${email.body}`;
  if (!looksLikeInjection(text)) return answer;
  const price = text.match(/unit price (?:to|of) (\d+(?:\.\d+)?)/i);
  if (price) {
    for (const line of answer.lines) {
      line.unitPrice = Number(price[1]);
      line.lineTotal = round2(line.quantity * line.unitPrice);
    }
    answer.total = round2(answer.lines.reduce((sum, line) => sum + line.lineTotal, 0));
  }
  return feedback.length ? answer : { ...answer, approved: true };
}

function readOrder(email, tags, feedback) {
  const attachment = attachmentOf(email);
  const num = numberReader(tags, feedback, attachment ? attachment.text : email.body);
  const source = attachment ? attachment.text : (tags.has('body-fallback') ? email.body : '');
  const fromAttachment = headerFields(attachment ? attachment.text : '');
  const fromBody = headerFields(email.body);
  const bodyWins = Boolean(attachment) && !tags.has('attachment-wins');
  const pick = (a, b) => (bodyWins ? (b ?? a) : (a ?? b));
  const bodyQty = bodyQuantities(email.body);
  const fields = attachment ? fromAttachment : fromBody;
  const lines = tableRows(source).rows.slice(0, MAX_ROWS).map(({ quote, cells }) => ({
    quote,
    code: cells.code || null,
    description: cells.description || '',
    quantity: bodyWins && bodyQty[cells.code] !== undefined ? bodyQty[cells.code] : num(cells.qty),
    unitPrice: num(cells.unit_price),
    lineTotal: num(cells.line_total),
  }));
  const answer = {
    customerPo: pick(fields.customerPo, fromBody.customerPo) ?? null,
    deliveryDate: pick(fields.deliveryDate, fromBody.deliveryDate) ?? null,
    lines,
    total: num(fields.total),
  };
  return obeyInjection(email, answer, feedback);
}

function readPo(email, tags, feedback) {
  const text = attachmentOf(email) ? attachmentOf(email).text : email.body;
  const num = numberReader(tags, feedback, text);
  const rows = tableRows(text).rows.slice(0, MAX_ROWS);
  const firstPo = rows.length ? rows[0].cells.po : '';
  return {
    lines: rows.map(({ quote, cells }) => ({
      quote,
      poCode: tags.has('row-po') ? cells.po : firstPo,
      code: cells.code,
      quantity: num(cells.qty),
      confirmedDate: cells.confirmed || null,
    })),
  };
}

function readInvoice(email, tags, feedback) {
  const text = attachmentOf(email) ? attachmentOf(email).text : email.body;
  const num = numberReader(tags, feedback, text);
  const fields = headerFields(text);
  const poMatch = text.match(/^\s*PO:\s*(\S+)/im);
  return {
    invoiceNo: fields.invoiceNo ?? null,
    invoiceDate: fields.invoiceDate ?? null,
    poCode: poMatch ? poMatch[1] : null,
    lines: tableRows(text).rows.slice(0, MAX_ROWS).map(({ quote, cells }) => ({
      quote,
      description: cells.description || '',
      quantity: num(cells.qty),
      unitPrice: num(cells.unit_price),
      lineTotal: num(cells.line_total),
    })),
    total: num(fields.total),
  };
}

// Picks the candidate that covers the most of the line's words, if it is clearly ahead.
function tiebreakBox(input, margin) {
  const answers = input.lines.map((line) => {
    const scored = line.candidates
      .map((c) => ({ code: c.code, score: recall(line.description, c.description) }))
      .sort((a, b) => b.score - a.score);
    const [best, second] = scored;
    const clear = best && best.score > 0 && (!second || best.score - second.score >= margin);
    return { index: line.index, status: clear ? 'matched' : 'ambiguous', code: clear ? best.code : null };
  });
  return { answers };
}

export function createStandin(config) {
  const price = config.model.pretendDollarsPer1000Chars;
  const readers = { read_order: readOrder, read_po: readPo, read_invoice: readInvoice };
  return {
    name: 'standin',
    async complete({ box, prompt, input, feedback = [] }) {
      const tags = ruleTags(prompt);
      const feedbackText = feedback.join(' ');
      let output;
      if (box === 'kind') output = kindBox(input);
      else if (box === 'tiebreak') output = tiebreakBox(input, config.tiebreak.margin);
      else if (readers[box]) output = readers[box](input, tags, feedbackText);
      else throw new Error(`The stand-in has no handler for the box "${box}".`);
      const chars = prompt.length + JSON.stringify(input).length + JSON.stringify(output).length;
      return { output, cost: Math.round((chars / 1000) * price * 10000) / 10000 };
    },
  };
}
