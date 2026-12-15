// A tiny schema checker. It supports: type, required, properties, items, enum,
// additionalProperties false, and minItems. It returns plain sentences, not codes,
// so the sentences can be sent back to a model as feedback.

function typeOf(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (Number.isInteger(value)) return 'integer';
  return typeof value;
}

function typeMatches(wanted, value) {
  const actual = typeOf(value);
  if (wanted === 'number') return actual === 'number' || actual === 'integer';
  return wanted === actual;
}

// Returns a list of problems. An empty list means the value fits the schema.
export function validate(schema, value, path = 'answer') {
  const problems = [];
  const types = [].concat(schema.type || []);
  if (types.length && !types.some((t) => typeMatches(t, value))) {
    return [`${path} must be ${types.join(' or ')} but it is ${typeOf(value)}.`];
  }
  if (schema.enum && !schema.enum.includes(value)) {
    problems.push(`${path} must be one of: ${schema.enum.join(', ')}.`);
  }
  if (typeOf(value) === 'object') problems.push(...checkObject(schema, value, path));
  if (Array.isArray(value)) problems.push(...checkArray(schema, value, path));
  return problems;
}

function checkObject(schema, value, path) {
  const problems = [];
  for (const key of schema.required || []) {
    if (!(key in value)) problems.push(`${path}.${key} is missing.`);
  }
  const known = schema.properties || {};
  for (const [key, child] of Object.entries(value)) {
    if (key in known) problems.push(...validate(known[key], child, `${path}.${key}`));
    else if (schema.additionalProperties === false) problems.push(`${path}.${key} is not allowed.`);
  }
  return problems;
}

function checkArray(schema, value, path) {
  const problems = [];
  if (schema.minItems !== undefined && value.length < schema.minItems) {
    problems.push(`${path} must have at least ${schema.minItems} items.`);
  }
  if (schema.items) {
    value.forEach((item, i) => problems.push(...validate(schema.items, item, `${path}[${i}]`)));
  }
  return problems;
}
