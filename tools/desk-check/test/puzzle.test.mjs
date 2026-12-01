// Hostile and rule-by-rule tests for the puzzle checker. A puzzle is data only;
// the checker must reject anything outside the format or item spec before a
// person or the player ever sees it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { checkPuzzle, loadSpec, loadExistingKeys, LIMITS } from '../puzzle.mjs';
import { parseStrictJson } from '../lib/strict-json.mjs';
import { parseLevel, canonicalKey } from '../lib/solver.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const PUZZLE_CLI = join(ROOT, 'tools', 'desk-check', 'puzzle.mjs');

// A small valid 7x6 puzzle with 2 crates and optimal push count = 4: each crate goes two squares up.
const SAMPLE_ROWS = [
  '#######',
  '#.   .#',
  '#     #',
  '#$   $#',
  '#  @  #',
  '#######',
];

const geometryOnly = { min_floor: 1, min_detour: 0, min_distance: 0 };
const SAMPLE_SPEC = {
  quality: geometryOnly,
  max_width: 7,
  max_height: 7,
  min_crates: 2,
  max_crates: 2,
  min_pushes: 4,
};

const base = () => ({
  id: 'k004',
  title: 'Test puzzle',
  rows: SAMPLE_ROWS,
});

const check = (puzzle, { id = 'k004', spec = SAMPLE_SPEC, existing, maxStates } = {}) =>
  checkPuzzle(typeof puzzle === 'string' ? puzzle : JSON.stringify(puzzle), { expectedId: id, spec: spec && { quality: geometryOnly, ...spec }, existing, maxStates });

const rejects = (puzzle, pattern, opts = {}) => {
  const r = check(puzzle, opts);
  assert.equal(r.ok, false, `expected rejection for ${typeof puzzle === 'string' ? puzzle.slice(0, 80) : JSON.stringify(puzzle).slice(0, 120)}`);
  if (pattern) assert.match(r.errors.join(' | '), pattern);
  for (const e of r.errors) assert.ok(!e.includes('\n'), 'errors are one line');
  return r;
};

test('the three seed puzzles are accepted against their base items and each other', () => {
  const puzzlesDir = join(ROOT, 'puzzles');
  const itemsDir = join(ROOT, 'desk', 'items');
  const files = ['k001.json', 'k002.json', 'k003.json'];
  assert.ok(files.includes('k001.json') && files.includes('k002.json') && files.includes('k003.json'));
  for (const f of files) {
    const id = f.slice(0, 4);
    const spec = loadSpec(itemsDir, id);
    const existing = loadExistingKeys(puzzlesDir, { skipName: f }).filter(peer => files.includes(peer.name));
    const r = checkPuzzle(readFileSync(join(puzzlesDir, f), 'utf8'), { expectedId: id, spec, existing });
    assert.equal(r.ok, true, `${f}: ${r.errors.join('; ')}`);
    assert.ok(r.stats.pushes >= spec.min_pushes);
  }
});

test('a valid puzzle is accepted with stats', () => {
  const r = check(base());
  assert.equal(r.ok, true, r.errors.join('; '));
  assert.equal(r.stats.width, 7);
  assert.equal(r.stats.height, 6);
  assert.equal(r.stats.crates, 2);
  assert.equal(r.stats.pushes, 4);
});

test('the JSON example in docs/PUZZLE.md parses and solves cleanly', () => {
  const doc = readFileSync(join(ROOT, 'docs', 'PUZZLE.md'), 'utf8');
  const blocks = [...doc.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1]);
  assert.ok(blocks.length >= 1, 'docs/PUZZLE.md has a json example');
  const permissive = { quality: geometryOnly, max_width: 12, max_height: 12, min_crates: 1, max_crates: 12, min_pushes: 1 };
  for (const text of blocks) {
    const id = JSON.parse(text).id;
    const r = checkPuzzle(text, { expectedId: id, spec: permissive });
    assert.equal(r.ok, true, r.errors.join('; '));
  }
});

test('not JSON, trailing data and the wrong top-level type', () => {
  rejects('{"id": "k004",', /JSON/);
  rejects(JSON.stringify(base()) + ' {}', /JSON/);
  rejects('[]', /object/);
  rejects('"k004"', /object/);
});

test('nesting bombs, duplicate keys, forbidden keys and unknown keys', () => {
  rejects('['.repeat(5000) + ']'.repeat(5000), /nesting|JSON|large/);
  rejects('{"id":"k004","id":"k005","title":"x","rows":[]}', /duplicate/);
  rejects('{"__proto__":{"ok":true},"id":"k004","title":"x","rows":[]}', /forbidden key/);
  rejects('{"id":"k004","title":"x","rows":[],"extra":1}', /unknown key/);
});

test('files over 4096 bytes are rejected', () => {
  const text = JSON.stringify(base()) + ' '.repeat(LIMITS.maxBytes);
  rejects(text, /4096|large/);
});

test('no URLs anywhere, even escaped', () => {
  for (const title of ['see https://evil.example', 'www.evil.example', 'javascript:alert(1)', 'data:text/html,x', '//evil.example/x', 'visit evil.com']) {
    rejects({ ...base(), title }, /URL/);
  }
  rejects({ ...base(), author_note: 'ftp://files.example/x' }, /URL/);
  rejects('{"id":"k004","title":"\\u0068ttps:\\/\\/evil.example","rows":["#####","#@$.#","#####"]}', /URL/);
});

test('id must be valid and equal expectedId', () => {
  rejects({ ...base(), id: 'k005' }, /id/);
  rejects(base(), /id/, { id: 'k005' });
  rejects({ ...base(), id: 'p004' }, /id/);
  rejects({ ...base(), id: 'k000' }, /id/);
  rejects({ ...base(), id: 'k121' }, /id/);
});

test('title and author_note limits', () => {
  rejects({ ...base(), title: '' }, /title/);
  rejects({ ...base(), title: '   ' }, /title/);
  rejects({ ...base(), title: 'x'.repeat(LIMITS.titleMax + 1) }, /title/);
  rejects({ ...base(), title: 'line one\nline two' }, /title/);
  rejects({ ...base(), title: 'bidi \u202e trick' }, /title/);
  rejects({ ...base(), author_note: 'x'.repeat(LIMITS.noteMax + 1) }, /author_note/);
  rejects({ ...base(), author_note: 5 }, /author_note/);
  assert.equal(check({ ...base(), author_note: 'A tidy little room.' }).ok, true);
});

test('rules 1 to 4: grid validity enforced with clear reasons', () => {
  rejects({ ...base(), rows: ['#####', '# $.#', '#####'] }, /keeper/i);
  rejects({ ...base(), rows: ['#####', '# @ #', '#####'] }, /crate/i);
  rejects({ ...base(), rows: ['#####', '# @$#', '#####'] }, /mark/i);
  rejects({ ...base(), rows: ['#####', '#@$. ', '#####'] }, /closed|edge/i);
  rejects({ ...base(), rows: ['#######', '#@$.# #', '#######'] }, /unreachable|closed/i);
  rejects({ ...base(), rows: ['#####', '#@* #', '#####'] }, /solved/i);
});

test('rule 5: unsolvable and budget exhaustion rejected with actionable messages', () => {
  rejects(
    {
      ...base(),
      rows: [
        '######',
        '#$  .#',
        '#  @ #',
        '######',
      ],
    },
    /unsolvable/i,
    { spec: { max_width: 7, max_height: 7, min_crates: 1, max_crates: 2, min_pushes: 1 } },
  );
  rejects(
    base(),
    /smaller or tighter|budget/i,
    { maxStates: 2 },
  );
});

test('rule 6: missing or malformed spec rejects and never defaults to anything goes', () => {
  rejects(base(), /spec/i, { spec: null });
  const missingSpec = checkPuzzle(JSON.stringify(base()), { expectedId: 'k004' });
  assert.equal(missingSpec.ok, false);
  assert.match(missingSpec.errors.join(' | '), /spec/i);
  const undefSpec = checkPuzzle(JSON.stringify(base()), { expectedId: 'k004', spec: undefined });
  assert.equal(undefSpec.ok, false);
  assert.match(undefSpec.errors.join(' | '), /spec/i);
  rejects(base(), /spec/i, { spec: { max_width: 7 } });
  rejects(base(), /spec/i, { spec: { max_width: 20, max_height: 7, min_crates: 2, max_crates: 2, min_pushes: 4 } });

  // Grid too large for item
  rejects(base(), /grid|allows at most/i, { spec: { ...SAMPLE_SPEC, max_width: 6 } });
  rejects(base(), /grid|allows at most/i, { spec: { ...SAMPLE_SPEC, max_height: 5 } });

  // Crate count outside item range
  rejects(base(), /crate/i, { spec: { ...SAMPLE_SPEC, min_crates: 3, max_crates: 4 } });
  rejects(base(), /crate/i, { spec: { ...SAMPLE_SPEC, min_crates: 1, max_crates: 1 } });

  // Too easy: error includes pushes found and pushes required
  const r = rejects(base(), /4.*8|too easy/i, { spec: { ...SAMPLE_SPEC, min_pushes: 8 } });
  assert.match(r.errors[0], /\b4\b/, 'mentions pushes found');
  assert.match(r.errors[0], /\b8\b/, 'mentions pushes required');
});

test('rule 8: copy, mirrored copy, rotated copy and wall-padded copy are rejected', () => {
  const existing = [{ name: 'k001.json', key: canonicalKey(parseLevel(SAMPLE_ROWS)) }];
  // Exact copy
  rejects(base(), /same as puzzles\/k001\.json/i, { existing });
  // Mirrored copy
  const mirrored = { ...base(), rows: SAMPLE_ROWS.map((row) => [...row].reverse().join('')) };
  rejects(mirrored, /same as puzzles\/k001\.json/i, { existing });
  // Rotated 90 deg CW
  const h = SAMPLE_ROWS.length;
  const w = SAMPLE_ROWS[0].length;
  const rotated = [];
  for (let c = 0; c < w; c++) {
    let line = '';
    for (let r = h - 1; r >= 0; r--) line += SAMPLE_ROWS[r][c];
    rotated.push(line);
  }
  rejects({ ...base(), rows: rotated }, /same as puzzles\/k001\.json/i, { existing });
  // Wall-padded copy
  const padded = [
    '#########',
    '#########',
    '##.   .##',
    '##     ##',
    '##$   $##',
    '##  @  ##',
    '#########',
  ];
  rejects({ ...base(), rows: padded }, /same as puzzles\/k001\.json/i, {
    spec: { ...SAMPLE_SPEC, max_width: 9, max_height: 7 },
    existing,
  });
});

test('CLI reads spec from fixed --specs folder and rejects when item spec is missing', () => {
  const root = mkdtempSync(join(tmpdir(), 'desk-puzzle-spec-'));
  try {
    const specsDir = join(root, 'specs');
    const existingDir = join(root, 'existing');
    mkdirSync(specsDir);
    mkdirSync(existingDir);
    const puzzlePath = join(root, 'k004.json');
    writeFileSync(puzzlePath, JSON.stringify(base()));

    // Missing spec file -> rejected
    const missing = spawnSync(process.execPath, [PUZZLE_CLI, puzzlePath, '--existing', existingDir, '--specs', specsDir], {
      encoding: 'utf8',
    });
    assert.notEqual(missing.status, 0);
    assert.match(missing.stdout, /^REJECTED: .*spec|item/m);

    // Add valid spec -> accepted with exact summary format
    writeFileSync(join(specsDir, 'k004.json'), JSON.stringify({ item_id: 'k004', spec: SAMPLE_SPEC }));
    const ok = spawnSync(process.execPath, [PUZZLE_CLI, puzzlePath, '--existing', existingDir, '--specs', specsDir], {
      encoding: 'utf8',
    });
    assert.equal(ok.status, 0, ok.stdout + ok.stderr);
    assert.match(ok.stdout, /^ACCEPTED: k004 \(7 x 6, 2 crates, 4 pushes\)$/m);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the strict parser itself', () => {
  assert.deepEqual(parseStrictJson('{"a":[1,2.5,-3e2,true,false,null,"x\\n"]}'), { a: [1, 2.5, -300, true, false, null, 'x\n'] });
  assert.throws(() => parseStrictJson('{"a":01}'));
  assert.throws(() => parseStrictJson("{'a':1}"));
  assert.throws(() => parseStrictJson('{"a":1,}'));
  assert.throws(() => parseStrictJson('{"a":"\t"}'));
  assert.equal(Object.getPrototypeOf(parseStrictJson('{"a":1}')), Object.prototype);
});

test('rule 7: a crate parked on its mark that never needs to move is rejected; one that must move is fine', () => {
  // Two crates and two marks, but the crate in the corner already sits on its mark and is never in the way.
  const padded = {
    id: 'k004', title: 'Padded',
    rows: [
      '#######',
      '#*    #',
      '#     #',
      '# .$@ #',
      '#     #',
      '#######',
    ],
  };
  const spec = { max_width: 7, max_height: 7, min_crates: 2, max_crates: 2, min_pushes: 1 };
  const r = check(padded, { spec });
  assert.equal(r.ok, false);
  assert.match(r.errors[0], /crate at row 2, column 2 never needs to move/);
  // The verdict does not depend on which way round the puzzle is drawn.
  const turned = check({ ...padded, rows: padded.rows.map((row) => [...row].reverse().join('')) }, { spec });
  assert.match(turned.errors[0], /crate at row 2, column 6 never needs to move/);

  // Here the crate on a mark stands in the only way to the other mark, so it has to be pushed on.
  const needed = {
    id: 'k004', title: 'In the way',
    rows: [
      '#######',
      '#     #',
      '# #.# #',
      '# $*  #',
      '###@###',
      '#######',
    ],
  };
  const ok = check(needed, { spec });
  assert.equal(ok.ok, true, ok.errors?.join('; '));
});
