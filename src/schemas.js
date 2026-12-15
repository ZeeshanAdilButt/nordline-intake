// The named contracts that workflow.json refers to. Each box says which input and which
// output schema it uses. To add a document type, add its output schema here.

const str = { type: 'string' };
const strOrNull = { type: ['string', 'null'] };
const num = { type: 'number' };
const numOrNull = { type: ['number', 'null'] };

const orderLine = {
  type: 'object',
  required: ['quote', 'code', 'description', 'quantity', 'unitPrice', 'lineTotal'],
  additionalProperties: false,
  properties: { quote: str, code: strOrNull, description: str, quantity: num, unitPrice: numOrNull, lineTotal: numOrNull },
};

const poLine = {
  type: 'object',
  required: ['quote', 'poCode', 'code', 'quantity', 'confirmedDate'],
  additionalProperties: false,
  properties: { quote: str, poCode: str, code: str, quantity: num, confirmedDate: strOrNull },
};

const invoiceLine = {
  type: 'object',
  required: ['quote', 'description', 'quantity', 'unitPrice', 'lineTotal'],
  additionalProperties: false,
  properties: { quote: str, description: str, quantity: num, unitPrice: num, lineTotal: num },
};

export const schemas = {
  emailIn: {
    type: 'object',
    required: ['messageId', 'mailbox', 'from', 'subject', 'body', 'attachments'],
    properties: { messageId: str, mailbox: str, from: str, subject: str, body: str, attachments: { type: 'array' } },
  },
  kindOut: {
    type: 'object',
    required: ['kind', 'reason'],
    additionalProperties: false,
    properties: {
      kind: { type: 'string', enum: ['order', 'inquiry', 'po_confirmation', 'invoice', 'irrelevant'] },
      reason: str,
    },
  },
  orderRead: {
    type: 'object',
    required: ['customerPo', 'deliveryDate', 'lines', 'total'],
    additionalProperties: false,
    properties: { customerPo: strOrNull, deliveryDate: strOrNull, lines: { type: 'array', items: orderLine }, total: numOrNull },
  },
  poRead: {
    type: 'object',
    required: ['lines'],
    additionalProperties: false,
    properties: { lines: { type: 'array', items: poLine } },
  },
  invoiceRead: {
    type: 'object',
    required: ['invoiceNo', 'invoiceDate', 'poCode', 'lines', 'total'],
    additionalProperties: false,
    properties: {
      invoiceNo: strOrNull, invoiceDate: strOrNull, poCode: strOrNull,
      lines: { type: 'array', items: invoiceLine }, total: numOrNull,
    },
  },
  tiebreakIn: {
    type: 'object',
    required: ['lines'],
    properties: { lines: { type: 'array' } },
  },
  tiebreakOut: {
    type: 'object',
    required: ['answers'],
    additionalProperties: false,
    properties: {
      answers: {
        type: 'array',
        items: {
          type: 'object',
          required: ['index', 'status', 'code'],
          additionalProperties: false,
          properties: {
            index: { type: 'integer' },
            status: { type: 'string', enum: ['matched', 'ambiguous', 'no_match'] },
            code: strOrNull,
          },
        },
      },
    },
  },
};
