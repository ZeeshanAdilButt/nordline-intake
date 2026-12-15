// Small helpers used by many files: rounding, stable hashing, seeded random numbers, JSON files.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

// Round to cents.
export const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

// True when two money amounts are equal to the cent.
export const sameCents = (a, b) => Math.abs(a - b) < 0.005;

// A stable whole number made from any text. Used for canary assignment and chaos.
export function hashInt(text) {
  const hex = createHash('sha1').update(String(text)).digest('hex');
  return parseInt(hex.slice(0, 8), 16);
}

// A small seeded random number generator (mulberry32). Same seed, same numbers.
export function seededRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n');
}

export const exists = existsSync;

export const deepCopy = (value) => JSON.parse(JSON.stringify(value));

// Merge plain objects, the second one wins.
export function deepMerge(base, extra) {
  if (typeof base !== 'object' || base === null || Array.isArray(base)) return extra ?? base;
  const out = { ...base };
  for (const [key, value] of Object.entries(extra || {})) {
    out[key] = key in base && typeof value === 'object' && value !== null && !Array.isArray(value)
      ? deepMerge(base[key], value) : value;
  }
  return out;
}
