#!/usr/bin/env node
// Checks one plot file. Data only: parse, validate, measure. Nothing in the
// file is ever executed or rendered here. The format is documented in
// docs/PLOT.md and desk/plot.schema.json.
//
//   node tools/desk-check/plot.mjs plots/p004.json [--existing plots]          (local)
//   node base/tools/desk-check/plot.mjs --gate scratch/gate.json --existing base/plots --out scratch   (CI)
//
// --existing is a folder of plots that are already merged (in CI the BASE
// checkout's plots/, never anything from the pull request). An added plot
// with the same shapes as one of them is rejected; see lib/fingerprint.mjs.
import { readFileSync } from 'node:fs';
import { join, dirname, basename, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { parseStrictJson } from './lib/strict-json.mjs';
import { finish, safeText, summary, decodeUtf8 } from './lib/common.mjs';
import { shapeFingerprint, loadFingerprints } from './lib/fingerprint.mjs';

export const LIMITS = Object.freeze({
  half: 15, // footprint is 30 x 30 m, centred on the plot origin
  maxHeight: 100,
  minTower: 25, // the highest point of every plot is at least this
  minLight: 20, // at least one lit part has its top at least this high
  minPrimitives: 1,
  maxPrimitives: 64,
  maxBytes: 32768,
  titleMax: 60,
  noteMax: 200,
  minSize: 0.05,
  maxSize: 100,
  maxRotation: 360,
  maxDepth: 4,
});

// Size array meaning per shape (metres). position is the centre of the
// primitive's BOTTOM; the shape grows upward from there.
export const SHAPES = Object.freeze({
  box: ['width', 'height', 'depth'],
  cylinder: ['radius_top', 'radius_bottom', 'height'],
  cone: ['radius', 'height'],
  sphere: ['radius'],
  prism: ['width', 'height', 'depth'],
});

const TOP_KEYS = new Set(['id', 'title', 'author_note', 'primitives']);
const PRIM_KEYS = new Set(['shape', 'size', 'position', 'rotation_y', 'color', 'emissive', 'roughness']);
const HEX = /^#[0-9a-fA-F]{6}$/;
const ID = /^p(?:00[1-9]|0[1-9][0-9]|1[01][0-9]|120)$/;
const EPS = 1e-9;
// Control characters, bidi overrides and zero-width characters.
const BAD_CHARS = new RegExp('[\\x00-\\x1f\\x7f-\\x9f\\u200b-\\u200f\\u202a-\\u202e\\u2028\\u2029\\u2066-\\u2069\\ufeff]');
const URL_PATTERNS = [
  /[a-z][a-z0-9+.-]*:\/\//i,
  /\b(?:data|javascript|vbscript|file|blob|mailto|about|ws|wss):/i,
  /(?:^|[^a-z0-9])\/\/[a-z0-9-]+\./i,
  /\bwww\./i,
  /\b[a-z0-9-]+\.(?:com|net|org|io|ai|dev|app|xyz|co|me|gg|ly|to|sh|info|biz|site|online|link|click|page)\b/i,
];

const hasUrl = (s) => URL_PATTERNS.some((re) => re.test(s));
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

// Horizontal half-extents and height of a primitive after rotation_y.
export function extents(p) {
  const [a, b, c] = p.size;
  const theta = ((p.rotation_y ?? 0) * Math.PI) / 180;
  const cos = Math.abs(Math.cos(theta));
  const sin = Math.abs(Math.sin(theta));
  switch (p.shape) {
    case 'box':
    case 'prism':
      return { ex: cos * (a / 2) + sin * (c / 2), ez: sin * (a / 2) + cos * (c / 2), h: b };
    case 'cylinder':
      return { ex: Math.max(a, b), ez: Math.max(a, b), h: c };
    case 'cone':
      return { ex: a, ez: a, h: b };
    case 'sphere':
      return { ex: a, ez: a, h: 2 * a };
    default:
      throw new Error('unknown shape');
  }
}

const TRIANGLES = { box: 12, prism: 8, cylinder: 96, cone: 48, sphere: 768 };

function checkPrimitive(p, n, errors) {
  const at = `primitive ${n}`;
  if (!p || typeof p !== 'object' || Array.isArray(p)) return errors.push(`${at}: must be an object`), false;
  for (const k of Object.keys(p)) if (!PRIM_KEYS.has(k)) errors.push(`${at}: unknown key "${safeText(k, 40)}"`);
  const before = errors.length;
  const names = SHAPES[p.shape];
  if (typeof p.shape !== 'string' || !Object.hasOwn(SHAPES, p.shape)) errors.push(`${at}: shape must be one of ${Object.keys(SHAPES).join(', ')}`);
  else if (!Array.isArray(p.size) || p.size.length !== names.length) errors.push(`${at}: size must be [${names.join(', ')}] for ${p.shape}`);
  else if (!p.size.every((v) => isNum(v) && v >= LIMITS.minSize && v <= LIMITS.maxSize)) errors.push(`${at}: size values must be numbers from ${LIMITS.minSize} to ${LIMITS.maxSize}`);
  if (!Array.isArray(p.position) || p.position.length !== 3 || !p.position.every(isNum)) errors.push(`${at}: position must be [x, y, z] numbers`);
  else if (p.position[1] < 0) errors.push(`${at}: position y is below ground level`);
  if (p.rotation_y !== undefined && !(isNum(p.rotation_y) && Math.abs(p.rotation_y) <= LIMITS.maxRotation)) errors.push(`${at}: rotation_y must be a number of degrees from -360 to 360`);
  if (typeof p.color !== 'string' || !HEX.test(p.color)) errors.push(`${at}: color must be a 6-digit hex colour like "#a0b1c2"`);
  if (p.emissive !== undefined && (typeof p.emissive !== 'string' || !HEX.test(p.emissive))) errors.push(`${at}: emissive must be a 6-digit hex colour`);
  if (p.roughness !== undefined && !(isNum(p.roughness) && p.roughness >= 0 && p.roughness <= 1)) errors.push(`${at}: roughness must be a number from 0 to 1`);
  if (errors.length > before) return false;

  const { ex, ez, h } = extents(p);
  const [x, y, z] = p.position;
  if (x - ex < -LIMITS.half - EPS || x + ex > LIMITS.half + EPS || z - ez < -LIMITS.half - EPS || z + ez > LIMITS.half + EPS) {
    errors.push(`${at}: leaves the 30 x 30 m footprint (x ${round(x - ex)}..${round(x + ex)}, z ${round(z - ez)}..${round(z + ez)}; allowed -15..15)`);
    return false;
  }
  if (y + h > LIMITS.maxHeight + EPS) {
    errors.push(`${at}: top is at ${round(y + h)} m, above the 100 m limit`);
    return false;
  }
  return true;
}

const round = (v) => Math.round(v * 1000) / 1000;

function visitStrings(value, fn) {
  if (typeof value === 'string') fn(value);
  else if (Array.isArray(value)) value.forEach((v) => visitStrings(v, fn));
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) (fn(k), visitStrings(v, fn));
}

function checkText(name, value, max, required, errors) {
  if (value === undefined && !required) return;
  if (typeof value !== 'string') return errors.push(`${name} must be text`);
  if (required && value.trim().length === 0) return errors.push(`${name} must not be empty`);
  if ([...value].length > max) return errors.push(`${name} must be at most ${max} characters`);
  if (BAD_CHARS.test(value)) return errors.push(`${name} contains control, invisible or bidi characters`);
}

// Returns { ok, errors: [one-line strings], budget }. `existing` is the list
// from loadFingerprints(); a plot that passes every other rule is then
// rejected if its shapes match one of them.
export function checkPlot(text, { expectedId, existing } = {}) {
  const errors = [];
  const done = (budget = null) => ({ ok: errors.length === 0, errors, budget });
  if (typeof text !== 'string') return errors.push('file is not text'), done();
  if (Buffer.byteLength(text, 'utf8') > LIMITS.maxBytes) return errors.push(`file is too large (max ${LIMITS.maxBytes} bytes)`), done();
  if (hasUrl(text)) errors.push('the file contains a URL; plots may not reference anything outside themselves');

  let plot;
  try {
    plot = parseStrictJson(text, { maxDepth: LIMITS.maxDepth, maxLength: LIMITS.maxBytes });
  } catch (e) {
    errors.push(`not valid plot JSON: ${safeText(e.message, 120)}`);
    return done();
  }
  if (!plot || typeof plot !== 'object' || Array.isArray(plot)) return errors.push('the file must be a JSON object'), done();
  visitStrings(plot, (s) => {
    if (hasUrl(s) && !errors.some((e) => e.includes('URL'))) errors.push('the file contains a URL; plots may not reference anything outside themselves');
  });
  for (const k of Object.keys(plot)) if (!TOP_KEYS.has(k)) errors.push(`unknown key "${safeText(k, 40)}"`);

  if (typeof plot.id !== 'string' || !ID.test(plot.id)) errors.push('id must be a plot id from p001 to p120');
  else if (expectedId !== undefined && plot.id !== expectedId) errors.push(`id "${plot.id}" must equal the file name (${expectedId})`);
  checkText('title', plot.title, LIMITS.titleMax, true, errors);
  checkText('author_note', plot.author_note, LIMITS.noteMax, false, errors);

  const prims = plot.primitives;
  if (!Array.isArray(prims) || prims.length < LIMITS.minPrimitives || prims.length > LIMITS.maxPrimitives) {
    errors.push(`primitives must be a list of 1..64 shapes`);
    return done();
  }
  let allGood = true;
  prims.forEach((p, n) => {
    if (!checkPrimitive(p, n + 1, errors)) allGood = false;
  });
  if (!allGood) return done();

  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let triangles = 0;
  for (const p of prims) {
    const { ex, ez, h } = extents(p);
    const [x, y, z] = p.position;
    min[0] = Math.min(min[0], x - ex);
    min[1] = Math.min(min[1], y);
    min[2] = Math.min(min[2], z - ez);
    max[0] = Math.max(max[0], x + ex);
    max[1] = Math.max(max[1], y + h);
    max[2] = Math.max(max[2], z + ez);
    triangles += TRIANGLES[p.shape];
  }
  // The two rules of the city: every plot carries a tower, every tower a light.
  if (max[1] < LIMITS.minTower - EPS) errors.push(`every plot needs a tower: the highest point is ${Math.round(max[1] * 10) / 10} m, the minimum is ${LIMITS.minTower} m`);
  const lit = prims.some((p) => p.emissive !== undefined && p.emissive.toLowerCase() !== '#000000' && p.position[1] + extents(p).h >= LIMITS.minLight - EPS);
  if (!lit) errors.push(`every tower needs a light: add an emissive colour to a part whose top is ${LIMITS.minLight} m or higher`);
  if (errors.length === 0 && Array.isArray(existing)) {
    const mine = shapeFingerprint(plot);
    const same = existing.find((e) => e.fingerprint === mine);
    if (same) errors.push(`this plot has the same shapes as plots/${safeText(same.name, 40)}; build your own tower`);
  }
  return done({ primitives: prims.length, triangles, min: min.map(round), max: max.map(round), bytes: Buffer.byteLength(text, 'utf8') });
}

export function budgetMarkdown(itemId, r) {
  const lines = [`### desk-check: plot ${safeText(itemId, 10)} ${r.ok ? 'accepted' : 'rejected'}`, ''];
  if (r.budget) {
    lines.push('| budget | value | limit |', '|---|---|---|');
    lines.push(`| primitives | ${r.budget.primitives} | 64 |`);
    lines.push(`| bounding box x | ${r.budget.min[0]} .. ${r.budget.max[0]} m | -15 .. 15 |`);
    lines.push(`| bounding box z | ${r.budget.min[2]} .. ${r.budget.max[2]} m | -15 .. 15 |`);
    lines.push(`| height | ${r.budget.min[1]} .. ${r.budget.max[1]} m | 0 .. 100 |`);
    lines.push(`| triangles (approx.) | ${r.budget.triangles} | - |`);
    lines.push(`| bytes | ${r.budget.bytes} | 32768 |`);
  }
  for (const e of r.errors.slice(0, 20)) lines.push(`- ${safeText(e)}`);
  return lines.join('\n');
}

function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { gate: { type: 'string' }, out: { type: 'string' }, id: { type: 'string' }, existing: { type: 'string' } } });
  let file, itemId, slotName;
  const out = values.out ? resolve(values.out) : null;
  if (values.gate) {
    const gate = JSON.parse(readFileSync(values.gate, 'utf8'));
    if (gate.kind === 'remove') {
      // The gate proved this is the desk deleting one slot file. There is no
      // file to check, and nothing from the pull request is read here.
      if (typeof gate.path !== 'string' || typeof gate.item_id !== 'string') {
        process.exit(finish(out, { stage: 'plot', accepted: false, reason: 'gate.json for a removal has no path or item id' }));
      }
      const what = `removal of ${safeText(gate.path, 200)} by the desk`;
      summary(`### desk-check: ${what} accepted`);
      process.exit(finish(out, { stage: 'plot', kind: 'remove', accepted: true, item_id: gate.item_id, summary: what }));
    }
    if (gate.kind !== 'add') process.exit(finish(out, { stage: 'plot', accepted: false, reason: 'gate.json has an unknown kind' }));
    if (!values.existing) process.exit(finish(out, { stage: 'plot', accepted: false, reason: 'the plot step was called without --existing (the folder of plots already merged)' }));
    file = join(dirname(values.gate), gate.file);
    itemId = gate.item_id;
    slotName = typeof gate.path === 'string' ? basename(gate.path) : undefined;
  } else {
    file = positionals[0];
    itemId = values.id ?? basename(file ?? '', '.json');
    slotName = basename(file ?? '');
  }
  if (!file) {
    console.log('usage: node tools/desk-check/plot.mjs <plot.json> [--id p004]');
    process.exit(2);
  }
  let existing;
  if (values.existing) {
    try {
      existing = loadFingerprints(resolve(values.existing), { skipName: slotName });
    } catch {
      process.exit(finish(out, { stage: 'plot', accepted: false, reason: 'could not read the folder of existing plots given with --existing' }));
    }
  }
  const decoded = decodeUtf8(readFileSync(file));
  const r = decoded.reason ? { ok: false, errors: [decoded.reason], budget: null } : checkPlot(decoded.text, { expectedId: itemId, existing });
  summary(budgetMarkdown(itemId, r));
  for (const e of r.errors) console.log(`  - ${safeText(e)}`);
  if (r.budget) console.log(`  budget: ${r.budget.primitives} primitives, x ${r.budget.min[0]}..${r.budget.max[0]}, z ${r.budget.min[2]}..${r.budget.max[2]}, height ${r.budget.max[1]} m`);
  process.exit(finish(out, { stage: 'plot', accepted: r.ok, item_id: itemId, reason: r.errors[0], summary: `${itemId} (${r.budget?.primitives ?? 0} primitives)`, budget: r.budget }));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
