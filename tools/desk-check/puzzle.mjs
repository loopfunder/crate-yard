#!/usr/bin/env node
// Checks one puzzle file. Data only: parse, validate, solve, verify. Nothing
// in the file is ever executed or rendered here. The format is documented in
// docs/PUZZLE.md.
//
//   node tools/desk-check/puzzle.mjs puzzles/k004.json [--existing puzzles] [--specs desk/items]          (local)
//   node base/tools/desk-check/puzzle.mjs --gate scratch/gate.json --existing base/puzzles --specs base/desk/items --out scratch   (CI)
//
// --existing is the folder of puzzles already merged (in CI, base/puzzles).
// --specs is the folder of work item files (in CI, base/desk/items).
// Both are fixed base paths written in the workflow, never values from the PR.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname, basename, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { parseStrictJson } from './lib/strict-json.mjs';
import { finish, safeText, summary, decodeUtf8 } from './lib/common.mjs';
import { parseLevel, solve, replay, canonicalKey, DEFAULT_MAX_STATES, MIN_DIM, MAX_DIM } from './lib/solver.mjs';

import { directPushes, roomDistance } from './lib/room-quality.mjs';

export const LIMITS = Object.freeze({
  maxBytes: 4096,
  titleMax: 60,
  noteMax: 200,
  minDim: MIN_DIM,
  maxDim: MAX_DIM,
  maxDepth: 4,
  maxStates: DEFAULT_MAX_STATES,
});

const TOP_KEYS = new Set(['id', 'title', 'author_note', 'rows']);
const SPEC_KEYS = ['max_width', 'max_height', 'min_crates', 'max_crates', 'min_pushes', 'quality'];
const ID_RE = /^k(?:00[1-9]|0[1-9][0-9]|1[01][0-9]|120)$/;
const PUZZLE_FILE_RE = /^k(?:00[1-9]|0[1-9][0-9]|1[01][0-9]|120)\.json$/;

// Exact public worked plans that would otherwise qualify for an open ticket.
// Keep these identities even if the teaching files are later edited or removed.
const TEACHING_LAYOUTS = new Set([
  '306be1f2ac63c89477f1ce35cfb42eb4b3b7ac3556295fa4afb114dcf4113c6b', // Shunting Well
  'f58a30108c21df1108168a1717b1fad3db2f000852d5209b4c45cc22ad80b1b7', // Transfer Landing
  'fb6d495de5555860b1aa1d75b0f863f58581f63d7c7630e9cbde43f0449ae161', // Lower Marshalling Hall
  '3ec8041d84ec75419a8c2087b201b0136526f799261828bc8bcb61f2fe698673', // Upper Crossing
  '0d99305b97493510634baf06f7da1d66fe738a1b9f981d90dbda69e32eeae007', // Open Return
  '6f0a1ffde05b1575c5e5ebf93b9733345aa030017588bdcfdd61f5ec9d9ae662', // Solver performance study
]);

function isTeachingLayout(level) {
  // The room-distance rule compares floor, crates and marks regardless of keeper.
  const rows = level.rows.map(row => row.replace('@', ' ').replace('+', '.'));
  const key = canonicalKey({ ...level, rows });
  return TEACHING_LAYOUTS.has(createHash('sha256').update(key).digest('hex'));
}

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

// Validates an item's `spec` object. Returns null if valid, else a one-line reason.
export function validateSpec(spec) {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return 'missing or invalid item spec';
  const keys = Object.keys(spec);
  if (keys.length !== SPEC_KEYS.length || !SPEC_KEYS.every((k) => Object.hasOwn(spec, k))) {
    return `item spec must have exact keys ${SPEC_KEYS.join(', ')}`;
  }
  if (!Number.isInteger(spec.max_width) || spec.max_width < MIN_DIM || spec.max_width > MAX_DIM) {
    return `item spec max_width must be an integer from ${MIN_DIM} to ${MAX_DIM}`;
  }
  if (!Number.isInteger(spec.max_height) || spec.max_height < MIN_DIM || spec.max_height > MAX_DIM) {
    return `item spec max_height must be an integer from ${MIN_DIM} to ${MAX_DIM}`;
  }
  if (!Number.isInteger(spec.min_crates) || spec.min_crates < 1) {
    return 'item spec min_crates must be a positive integer';
  }
  if (!Number.isInteger(spec.max_crates) || spec.max_crates < spec.min_crates || spec.max_crates > 20) {
    return 'item spec max_crates must be an integer at least min_crates and at most 20';
  }
  if (!Number.isInteger(spec.min_pushes) || spec.min_pushes < 1) {
    return 'item spec min_pushes must be a positive integer';
  }
  const q = spec.quality;
  const limits = { min_floor: 100, min_detour: 2000000, min_distance: 200 };
  if (!q || Object.keys(q).length !== 3 || !Object.entries(limits).every(([key, max]) =>
    Number.isInteger(q[key]) && q[key] >= (key === 'min_floor' ? 1 : 0) && q[key] <= max)) {
    return 'item spec needs valid min_floor, min_detour and min_distance limits';
  }
  return null;
}

// Reads and validates desk/items/<itemId>.json from a fixed base folder.
// Throws a one-line Error if missing or malformed; never defaults.
export function loadSpec(specsDir, itemId) {
  if (!ID_RE.test(itemId ?? '')) throw new Error(`invalid item id "${safeText(itemId, 40)}"`);
  const path = join(specsDir, `${itemId}.json`);
  let raw;
  try {
    raw = readFileSync(path, 'utf8');
  } catch {
    throw new Error(`no item spec found at desk/items/${itemId}.json`);
  }
  let item;
  try {
    item = JSON.parse(raw);
  } catch {
    throw new Error(`desk/items/${itemId}.json is not valid JSON`);
  }
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    throw new Error(`desk/items/${itemId}.json must be a JSON object`);
  }
  if (item.item_id !== itemId) {
    throw new Error(`desk/items/${itemId}.json item_id does not match ${itemId}`);
  }
  const specErr = validateSpec(item.spec);
  if (specErr) throw new Error(`desk/items/${itemId}.json: ${specErr}`);
  return item.spec;
}

// Loads canonical keys for every existing puzzle in `dir`, optionally skipping `skipName`.
export function loadExistingKeys(dir, { skipName } = {}) {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    if (name === skipName || !PUZZLE_FILE_RE.test(name)) continue;
    try {
      const data = JSON.parse(readFileSync(join(dir, name), 'utf8'));
      const level = parseLevel(data?.rows);
      out.push({ name, key: canonicalKey(level), rows: level.rows });
    } catch {
      // Skip malformed files in existing dir without crashing the check.
    }
  }
  return out;
}

// Parse and validate puzzle JSON fields + grid structure (rules 1 to 4).
// Used both by checkPuzzle and by the registry index builder.
export function parsePuzzleData(text, { expectedId } = {}) {
  const errors = [];
  if (typeof text !== 'string') return { ok: false, errors: ['file is not text'], puzzle: null, level: null };
  const bytes = Buffer.byteLength(text, 'utf8');
  if (bytes > LIMITS.maxBytes) return { ok: false, errors: [`file is too large (${bytes} bytes, max ${LIMITS.maxBytes})`], puzzle: null, level: null };
  if (hasUrl(text)) errors.push('the file contains a URL; puzzles may not reference anything outside themselves');

  let puzzle;
  try {
    puzzle = parseStrictJson(text, { maxDepth: LIMITS.maxDepth, maxLength: LIMITS.maxBytes });
  } catch (e) {
    errors.push(`not valid puzzle JSON: ${safeText(e.message, 120)}`);
    return { ok: false, errors, puzzle: null, level: null };
  }
  if (!puzzle || typeof puzzle !== 'object' || Array.isArray(puzzle)) {
    errors.push('the file must be a JSON object');
    return { ok: false, errors, puzzle: null, level: null };
  }
  visitStrings(puzzle, (s) => {
    if (hasUrl(s) && !errors.some((e) => e.includes('URL'))) {
      errors.push('the file contains a URL; puzzles may not reference anything outside themselves');
    }
  });
  for (const k of Object.keys(puzzle)) {
    if (!TOP_KEYS.has(k)) errors.push(`unknown key "${safeText(k, 40)}"`);
  }

  if (typeof puzzle.id !== 'string' || !ID_RE.test(puzzle.id)) {
    errors.push('id must be a puzzle id from k001 to k120');
  } else if (expectedId !== undefined && puzzle.id !== expectedId) {
    errors.push(`id "${puzzle.id}" must equal the file name (${expectedId})`);
  }
  checkText('title', puzzle.title, LIMITS.titleMax, true, errors);
  checkText('author_note', puzzle.author_note, LIMITS.noteMax, false, errors);

  let level = null;
  try {
    level = parseLevel(puzzle.rows);
  } catch (e) {
    errors.push(safeText(e.message, 160));
  }

  return { ok: errors.length === 0, errors, puzzle, level, bytes };
}

// Full check enforcing rules 1 to 8 of docs/PUZZLE.md.
// Crates that start on a mark and never need to move: the puzzle can be solved in no more pushes
// with that crate fixed in place (treated as a wall). Returns their squares as [row, column],
// from 0. The answer does not depend on which of several shortest solutions the solver happens
// to find, so a puzzle and its mirror image are judged alike.
export function fillerCrates(rows, pushes, maxStates) {
  const out = [];
  rows.forEach((line, r) => [...line].forEach((ch, c) => {
    if (ch !== '*') return;
    const fixed = rows.map((row, i) => (i === r ? `${row.slice(0, c)}#${row.slice(c + 1)}` : row));
    let level;
    try { level = parseLevel(fixed); } catch { return; } // fixing it breaks the room, so it has to move
    const res = solve(level, { maxStates });
    if (res.solved && res.pushes <= pushes) out.push([r, c]);
  }));
  return out;
}

// Returns { ok, errors: [one-line strings], stats }.
export function checkPuzzle(text, { expectedId, spec, existing, maxStates = LIMITS.maxStates } = {}) {
  const parsed = parsePuzzleData(text, { expectedId });
  const errors = [...parsed.errors];
  const done = (stats = null) => ({ ok: errors.length === 0, errors, stats });

  const specErr = validateSpec(spec);
  if (specErr) {
    errors.push(specErr);
    return done();
  }
  if (!parsed.level || errors.length > 0) return done();

  const level = parsed.level;
  const crateCount = level.crates.length;

  // Rule 6 (dimensions and crate count, before running the solver).
  if (level.width > spec.max_width || level.height > spec.max_height) {
    errors.push(`grid is ${level.width} x ${level.height}, this item allows at most ${spec.max_width} x ${spec.max_height}`);
  }
  if (crateCount < spec.min_crates || crateCount > spec.max_crates) {
    const req = spec.min_crates === spec.max_crates ? `exactly ${spec.min_crates}` : `${spec.min_crates} to ${spec.max_crates}`;
    errors.push(`puzzle has ${crateCount} ${crateCount === 1 ? 'crate' : 'crates'}, this item requires ${req}`);
  }
  if (errors.length > 0) return done();

  // Rule 5 (solvable within budget) + Rule 7 (follows from being solved).
  const res = solve(level, { maxStates });
  if (!res.solved) {
    if (res.reason === 'budget') {
      errors.push(`puzzle exceeded the solver budget (${maxStates} positions); make the room smaller or tighter`);
    } else {
      errors.push('puzzle is unsolvable');
    }
    return done();
  }

  // Independently verify the solver's answer before trusting it.
  try {
    const verified = replay(level, res.solution);
    if (!verified.solved || verified.pushes !== res.pushes) {
      errors.push('internal check failed: solver solution did not verify on replay');
      return done();
    }
  } catch (e) {
    errors.push(`internal check failed: replay rejected solver solution (${safeText(e.message, 120)})`);
    return done();
  }

  // Rule 7: a crate that starts on a mark must need to move. One that can stay where it is
  // is filler that only pads the crate count.
  const idle = fillerCrates(level.rows, res.pushes, maxStates);
  if (idle.length > 0) {
    const [r, c] = idle[0];
    errors.push(`the crate at row ${r + 1}, column ${c + 1} never needs to move: the puzzle solves in as few pushes with it left where it is; remove it or make it part of the puzzle`);
    return done();
  }

  const stats = {
    width: level.width,
    height: level.height,
    crates: crateCount,
    pushes: res.pushes,
    states: res.states,
    bytes: parsed.bytes,
  };

  // Rule 6 (minimum push count).
  if (res.pushes < spec.min_pushes) {
    errors.push(`too easy: shortest solution is ${res.pushes} ${res.pushes === 1 ? 'push' : 'pushes'}, this item requires at least ${spec.min_pushes}`);
  }

  // Rule 8 (not a copy or turn/mirror/wall-padded copy of an existing puzzle).
  if (errors.length === 0 && Array.isArray(existing)) {
    const mine = canonicalKey(level);
    const same = existing.find((e) => e.key === mine);
    if (same) {
      errors.push(`this puzzle is the same as puzzles/${safeText(same.name, 40)} (or a turn/mirror of it); build your own puzzle`);
    }
  }

  stats.floor = level.floorCount;
  stats.detour = res.pushes - directPushes(level);
  for (const [value, label, minimum] of [
    [stats.floor, 'connected floor squares', spec.quality.min_floor],
    [stats.detour, 'detour pushes', spec.quality.min_detour],
  ]) {
    if (value < minimum) errors.push(`${value} ${label}, this slot needs at least ${minimum} (short by ${minimum - value})`);
  }
  if (!errors.length && spec.quality.min_distance) {
    for (const peer of existing ?? []) {
      const distance = roomDistance(level.rows, peer.rows);
      if (distance < spec.quality.min_distance) {
        errors.push(`room distance ${distance} from puzzles/${safeText(peer.name, 40)}, this slot needs at least ${spec.quality.min_distance} (short by ${spec.quality.min_distance - distance})`);
        break;
      }
    }
  }
  if (!errors.length && isTeachingLayout(level)) {
    errors.push('published teaching layout: design an original room');
  }
  return done(stats);
}

export function statsSummary(itemId, stats) {
  if (!stats) return itemId;
  const crateWord = stats.crates === 1 ? 'crate' : 'crates';
  const pushWord = stats.pushes === 1 ? 'push' : 'pushes';
  return `${itemId} (${stats.width} x ${stats.height}, ${stats.crates} ${crateWord}, ${stats.pushes} ${pushWord})`;
}

export function reportMarkdown(itemId, r) {
  const lines = [`### desk-check: puzzle ${safeText(itemId, 10)} ${r.ok ? 'accepted' : 'rejected'}`, ''];
  if (r.stats) {
    lines.push('| metric | value |', '|---|---|');
    lines.push(`| grid | ${r.stats.width} x ${r.stats.height} |`);
    lines.push(`| crates | ${r.stats.crates} |`);
    lines.push(`| shortest solution | ${r.stats.pushes} pushes |`);
    lines.push(`| positions searched | ${r.stats.states} |`);
    lines.push(`| bytes | ${r.stats.bytes} / ${LIMITS.maxBytes} |`);
  }
  for (const e of r.errors.slice(0, 20)) lines.push(`- ${safeText(e)}`);
  return lines.join('\n');
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      gate: { type: 'string' },
      out: { type: 'string' },
      id: { type: 'string' },
      existing: { type: 'string' },
      specs: { type: 'string' },
    },
  });
  let file, itemId, slotName;
  const out = values.out ? resolve(values.out) : null;
  if (values.gate) {
    const gate = JSON.parse(readFileSync(values.gate, 'utf8'));
    if (gate.kind === 'remove') {
      // The gate proved this is the desk deleting one slot file. There is no
      // file to check, nothing is solved, and nothing from the PR is read here.
      if (typeof gate.path !== 'string' || typeof gate.item_id !== 'string') {
        process.exit(finish(out, { stage: 'puzzle', accepted: false, reason: 'gate.json for a removal has no path or item id' }));
      }
      const what = `removal of ${safeText(gate.path, 200)} by the desk`;
      summary(`### desk-check: ${what} accepted`);
      process.exit(finish(out, { stage: 'puzzle', kind: 'remove', accepted: true, item_id: gate.item_id, summary: what }));
    }
    if (gate.kind !== 'add') {
      process.exit(finish(out, { stage: 'puzzle', accepted: false, reason: 'gate.json has an unknown kind' }));
    }
    if (!values.existing) {
      process.exit(finish(out, { stage: 'puzzle', accepted: false, reason: 'the puzzle step was called without --existing (the folder of puzzles already merged)' }));
    }
    if (!values.specs) {
      process.exit(finish(out, { stage: 'puzzle', accepted: false, reason: 'the puzzle step was called without --specs (the folder of item specs on base)' }));
    }
    file = join(dirname(values.gate), gate.file);
    itemId = gate.item_id;
    slotName = typeof gate.path === 'string' ? basename(gate.path) : undefined;
  } else {
    file = positionals[0];
    itemId = values.id ?? basename(file ?? '', '.json');
    slotName = basename(file ?? '');
  }
  if (!file) {
    console.log('usage: node tools/desk-check/puzzle.mjs <puzzle.json> [--id k004] [--existing puzzles] [--specs desk/items]');
    process.exit(2);
  }

  const specsDir = values.specs ? resolve(values.specs) : resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'desk', 'items');
  let spec;
  try {
    spec = loadSpec(specsDir, itemId);
  } catch (e) {
    const reason = safeText(e.message, 160);
    summary(`### desk-check: puzzle ${safeText(itemId, 10)} rejected\n\n- ${reason}`);
    process.exit(finish(out, { stage: 'puzzle', accepted: false, item_id: itemId, reason }));
  }

  let existing;
  {
    try {
      existing = loadExistingKeys(resolve(values.existing ?? join(dirname(fileURLToPath(import.meta.url)), '../../puzzles')), { skipName: slotName });
    } catch {
      process.exit(finish(out, { stage: 'puzzle', accepted: false, item_id: itemId, reason: 'could not read the folder of existing puzzles given with --existing' }));
    }
  }

  const decoded = decodeUtf8(readFileSync(file));
  const r = decoded.reason ? { ok: false, errors: [decoded.reason], stats: null } : checkPuzzle(decoded.text, { expectedId: itemId, spec, existing });
  summary(reportMarkdown(itemId, r));
  for (const e of r.errors) console.log(`  - ${safeText(e)}`);
  if (r.stats) {
    console.log(`  stats: ${r.stats.width} x ${r.stats.height}, ${r.stats.crates} crates, ${r.stats.pushes} pushes (${r.stats.states} positions)`);
  }
  process.exit(
    finish(out, {
      stage: 'puzzle',
      accepted: r.ok,
      item_id: itemId,
      reason: r.errors[0],
      summary: statsSummary(itemId, r.stats),
      stats: r.stats,
    }),
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
