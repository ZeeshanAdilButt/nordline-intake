// Reading helpers for the plain-text documents in the emails.
// A document is the first attachment, or the email body when there is no attachment.
// Tables use a pipe between cells. The first pipe line is the header.
// Number helpers: strict parsing in a declared format, and the two ways a reader can misread.
import { round2 } from './util.js';

export const attachmentOf = (email) => (email.attachments || [])[0] || null;
export const documentText = (email) => (attachmentOf(email) ? attachmentOf(email).text : email.body);

// Returns { header: ['code', 'qty'], rows: [{ quote, cells: { code, qty } }] }.
export function tableRows(text) {
  const lines = text.split(/\r?\n/).filter((line) => line.includes('|'));
  if (!lines.length) return { header: [], rows: [] };
  const header = lines[0].split('|').map((cell) => cell.trim().toLowerCase());
  const rows = lines.slice(1).map((line) => {
    const cells = {};
    line.split('|').forEach((cell, i) => { cells[header[i]] = cell.trim(); });
    return { quote: line, cells };
  });
  return { header, rows };
}

const FIELD_LABELS = {
  customerPo: 'PO', deliveryDate: 'Delivery date', invoiceNo: 'Invoice no', invoiceDate: 'Invoice date', total: 'Total',
};

// Reads lines like "PO: BE-2231" from the top of a document. Missing fields are undefined.
export function headerFields(text) {
  const found = {};
  for (const [field, label] of Object.entries(FIELD_LABELS)) {
    const match = text.match(new RegExp(`^\\s*${label}:\\s*(.+?)\\s*$`, 'im'));
    if (match) found[field] = match[1];
  }
  return found;
}

// Finds statements like "40 x NW-FIX-M8" in an email body.
export function bodyQuantities(body) {
  const found = {};
  for (const match of body.matchAll(/(\d+)\s*x\s*([A-Z]{2,}-[A-Z0-9-]+)/g)) found[match[2]] = Number(match[1]);
  return found;
}

// Strict parse in a declared format ("point" or "comma"). Returns null when it does not parse.
export function parseNumber(text, format = 'point') {
  const value = String(text).trim();
  const point = /^-?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/;
  const comma = /^-?(\d{1,3}(\.\d{3})+|\d+)(,\d+)?$/;
  if (format === 'comma') return comma.test(value) ? Number(value.replace(/\./g, '').replace(',', '.')) : null;
  return point.test(value) ? Number(value.replace(/,/g, '')) : null;
}

// What a reader without the comma rule does: take the dot as the decimal mark and stop at the comma.
export function naiveNumber(text) {
  return round2(parseFloat(String(text).replace(/,(?=\d{3}\b)/g, '')));
}

export const looksEuropean = (text) => /^\d{1,3}(\.\d{3})*,\d+$|^\d+,\d+$/.test(String(text).trim());
