// Tests for the pure box-pushing puzzle solver, verifier and canonical key.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPuzzle, loadSpec } from '../puzzle.mjs';
import { parseLevel, solve, replay, canonicalKey } from '../lib/solver.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

// Independent, unpruned 0-1 BFS over raw (keeper, sorted crates) states.
// Walking costs 0 (front of deque); pushing costs 1 (back of deque).
// No dead-square pruning, no freeze pruning, no keeper-area normalisation.
function bruteForceMinPushes(rows) {
  const h = rows.length;
  const w = rows[0].length;
  const wall = new Uint8Array(h * w);
  const mark = new Uint8Array(h * w);
  let keeper = -1;
  const initCrates = [];
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      const ch = rows[r][c];
      const idx = r * w + c;
      if (ch === '#') wall[idx] = 1;
      if (ch === '.' || ch === '*' || ch === '+') mark[idx] = 1;
      if (ch === '@' || ch === '+') keeper = idx;
      if (ch === '$' || ch === '*') initCrates.push(idx);
    }
  }
  initCrates.sort((a, b) => a - b);
  const keyOf = (k, cs) => `${k}:${cs.join(',')}`;
  const isSolved = (cs) => cs.every((c) => mark[c] === 1);
  if (isSolved(initCrates)) return 0;

  const dist = new Map();
  const startKey = keyOf(keeper, initCrates);
  dist.set(startKey, 0);

  // Two-array deque (head/tail with front stack + back queue) for O(1) ops.
  const front = [];
  const back = [{ k: keeper, cs: initCrates, d: 0 }];
  let backHead = 0;
  const dirs = [-w, w, -1, 1];

  while (front.length > 0 || backHead < back.length) {
    const cur = front.length > 0 ? front.pop() : back[backHead++];
    const curKey = keyOf(cur.k, cur.cs);
    if (cur.d !== dist.get(curKey)) continue;
    if (isSolved(cur.cs)) return cur.d;

    for (const delta of dirs) {
      const nextK = cur.k + delta;
      if (wall[nextK]) continue;
      const cratePos = cur.cs.indexOf(nextK);
      if (cratePos === -1) {
        // Walk (cost 0)
        const nk = keyOf(nextK, cur.cs);
        if ((dist.get(nk) ?? Infinity) > cur.d) {
          dist.set(nk, cur.d);
          front.push({ k: nextK, cs: cur.cs, d: cur.d });
        }
      } else {
        // Push (cost 1)
        const dest = nextK + delta;
        if (wall[dest] || cur.cs.includes(dest)) continue;
        const nextCs = cur.cs.slice();
        nextCs[cratePos] = dest;
        nextCs.sort((a, b) => a - b);
        const nk = keyOf(nextK, nextCs);
        if ((dist.get(nk) ?? Infinity) > cur.d + 1) {
          dist.set(nk, cur.d + 1);
          back.push({ k: nextK, cs: nextCs, d: cur.d + 1 });
        }
      }
    }
  }
  return null;
}

// Deterministic PRNG (Mulberry32) so random-level tests are reproducible.
function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Build a small random solvable level by placing walls, placing crates on marks,
// and pulling crates backwards from the solved position.
function generateRandomSolvable(rng, h, w, numCrates, steps) {
  for (let attempt = 0; attempt < 200; attempt++) {
    const grid = Array.from({ length: h }, (_, r) =>
      Array.from({ length: w }, (_, c) => (r === 0 || r === h - 1 || c === 0 || c === w - 1 ? '#' : ' ')),
    );
    // Add a few interior walls.
    const interior = [];
    for (let r = 1; r < h - 1; r++) {
      for (let c = 1; c < w - 1; c++) interior.push([r, c]);
    }
    const wallCount = Math.floor(rng() * Math.max(1, Math.floor(interior.length / 4)));
    for (let i = 0; i < wallCount; i++) {
      const [r, c] = interior[Math.floor(rng() * interior.length)];
      grid[r][c] = '#';
    }
    // Check that all floor squares form one connected component.
    const floors = [];
    for (let r = 1; r < h - 1; r++) {
      for (let c = 1; c < w - 1; c++) {
        if (grid[r][c] === ' ') floors.push([r, c]);
      }
    }
    if (floors.length < numCrates + 3) continue;
    const seen = new Set([`${floors[0][0]},${floors[0][1]}`]);
    const q = [floors[0]];
    while (q.length) {
      const [r, c] = q.shift();
      for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const nr = r + dr;
        const nc = c + dc;
        const k = `${nr},${nc}`;
        if (grid[nr][nc] !== '#' && !seen.has(k)) {
          seen.add(k);
          q.push([nr, nc]);
        }
      }
    }
    if (seen.size !== floors.length) continue;

    // Shuffle floors to choose marks (= initial solved crate squares) and keeper.
    const pool = floors.slice();
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const marks = pool.slice(0, numCrates);
    let crates = marks.map(([r, c]) => [r, c]);
    let keeper = pool[numCrates];

    const hasCrate = (r, c) => crates.some(([cr, cc]) => cr === r && cc === c);
    const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];

    // Random reverse walk / pull steps from solved state.
    for (let s = 0; s < steps; s++) {
      // Find all squares keeper can walk to right now.
      const kSeen = new Set([`${keeper[0]},${keeper[1]}`]);
      const kq = [keeper];
      const reachable = [keeper];
      while (kq.length) {
        const [r, c] = kq.shift();
        for (const [dr, dc] of dirs) {
          const nr = r + dr;
          const nc = c + dc;
          const k = `${nr},${nc}`;
          if (grid[nr][nc] !== '#' && !hasCrate(nr, nc) && !kSeen.has(k)) {
            kSeen.add(k);
            kq.push([nr, nc]);
            reachable.push([nr, nc]);
          }
        }
      }
      // Collect valid pulls: keeper stands at (cr+dr, cc+dc) and steps back to (cr+2dr, cc+2dc),
      // pulling crate from (cr, cc) to (cr+dr, cc+dc).
      const pulls = [];
      for (let ci = 0; ci < crates.length; ci++) {
        const [cr, cc] = crates[ci];
        for (const [dr, dc] of dirs) {
          const pr = cr + dr;
          const pc = cc + dc;
          const kr = cr + 2 * dr;
          const kc = cc + 2 * dc;
          if (!kSeen.has(`${pr},${pc}`)) continue;
          if (kr < 0 || kr >= h || kc < 0 || kc >= w) continue;
          if (grid[kr][kc] === '#' || hasCrate(kr, kc)) continue;
          pulls.push({ ci, pr, pc, kr, kc });
        }
      }
      if (pulls.length === 0) break;
      const pick = pulls[Math.floor(rng() * pulls.length)];
      crates[pick.ci] = [pick.pr, pick.pc];
      keeper = [pick.kr, pick.kc];
    }

    // Must not still be solved at the start.
    const markSet = new Set(marks.map(([r, c]) => `${r},${c}`));
    if (crates.every(([r, c]) => markSet.has(`${r},${c}`))) continue;

    // Render rows.
    const crateSet = new Set(crates.map(([r, c]) => `${r},${c}`));
    const rows = [];
    for (let r = 0; r < h; r++) {
      let line = '';
      for (let c = 0; c < w; c++) {
        if (grid[r][c] === '#') {
          line += '#';
        } else {
          const k = `${r},${c}`;
          const isK = keeper[0] === r && keeper[1] === c;
          const isC = crateSet.has(k);
          const isM = markSet.has(k);
          if (isK && isM) line += '+';
          else if (isK) line += '@';
          else if (isC && isM) line += '*';
          else if (isC) line += '$';
          else if (isM) line += '.';
          else line += ' ';
        }
      }
      rows.push(line);
    }
    return rows;
  }
  throw new Error('failed to generate a random solvable level');
}

// Grid transforms for symmetry tests.
function rotateCW(rows) {
  const h = rows.length;
  const w = rows[0].length;
  const out = [];
  for (let c = 0; c < w; c++) {
    let line = '';
    for (let r = h - 1; r >= 0; r--) line += rows[r][c];
    out.push(line);
  }
  return out;
}

function mirrorH(rows) {
  return rows.map((row) => [...row].reverse().join(''));
}

// --- parseLevel rules ---

test('parseLevel accepts a valid minimal level', () => {
  const level = parseLevel(['#####', '#@$.#', '#####']);
  assert.equal(level.width, 5);
  assert.equal(level.height, 3);
  assert.equal(level.crates.length, 1);
});

test('parseLevel rejects non-array, wrong dimensions, ragged rows and unknown characters', () => {
  assert.throws(() => parseLevel('#####'), /array|rows/i);
  assert.throws(() => parseLevel(['#####', '#@$.#']), /3.*12|height|rows/i);
  assert.throws(() => parseLevel(Array(13).fill('#####')), /3.*12|height|rows/i);
  assert.throws(() => parseLevel(['##', '##', '##']), /3.*12|width|characters/i);
  assert.throws(() => parseLevel(['#'.repeat(13), '#' + ' '.repeat(11) + '#', '#'.repeat(13)]), /3.*12|width|characters/i);
  assert.throws(() => parseLevel(['#####', '#@$.#', '####']), /same length|rectangular/i);
  assert.throws(() => parseLevel(['#####', '#@$.X', '#####']), /character|invalid/i);
});

test('parseLevel enforces rule 1: exactly one keeper', () => {
  assert.throws(() => parseLevel(['#####', '# $.#', '#####']), /keeper/i);
  assert.throws(() => parseLevel(['######', '#@@$.#', '######']), /keeper/i);
  assert.throws(() => parseLevel(['######', '#@+$.#', '######']), /keeper/i);
});

test('parseLevel enforces rule 2: at least one crate and equal crates and marks (including * and +)', () => {
  assert.throws(() => parseLevel(['#####', '# @ #', '#####']), /crate/i);
  assert.throws(() => parseLevel(['#####', '# @$#', '#####']), /mark|crate/i);
  assert.throws(() => parseLevel(['######', '# @$.#', '#  . #', '######']), /mark|crate/i);
  assert.throws(() => parseLevel(['######', '# +$ #', '#  . #', '######']), /mark|crate/i);
  // + counts as mark, * counts as crate + mark -> 2 crates, 2 marks -> valid!
  assert.doesNotThrow(() => parseLevel(['######', '# +$*#', '######']));
});

test('parseLevel enforces rule 3: closed room and no unreachable non-wall squares', () => {
  // Open on the right edge
  assert.throws(() => parseLevel(['#####', '#@$. ', '#####']), /closed|edge|wall/i);
  // Open on top edge
  assert.throws(() => parseLevel(['## ##', '#@$.#', '#####']), /closed|edge|wall/i);
  // Keeper on the edge
  assert.throws(() => parseLevel(['#####', '@ $.#', '#####']), /closed|edge|wall/i);
  // Stray floor outside the room
  assert.throws(
    () =>
      parseLevel([
        '#######',
        '#@$.# #',
        '#######',
      ]),
    /reach|stray|closed|wall/i,
  );
  // Stray crate+mark pair in a disconnected room
  assert.throws(
    () =>
      parseLevel([
        '#########',
        '#@$.#$ .#',
        '#########',
      ]),
    /reach|stray|closed|wall/i,
  );
});

test('parseLevel enforces rule 4: not solved at the start', () => {
  assert.throws(() => parseLevel(['#####', '#@* #', '#####']), /solved/i);
  assert.throws(() => parseLevel(['######', '#@** #', '######']), /solved/i);
});

// --- Hand-worked small levels ---

test('solve: single push (hand-worked: 1 push)', () => {
  // Keeper at (1,1), crate at (1,2), mark at (1,3). Only push is R -> 1 push.
  const level = parseLevel(['#####', '#@$.#', '#####']);
  const res = solve(level);
  assert.equal(res.solved, true);
  assert.equal(res.pushes, 1);
  assert.equal(res.solution, 'R');
  assert.deepEqual(replay(level, res.solution), { solved: true, pushes: 1 });
});

test('solve: keeper starts on a mark (+), walk around and push (hand-worked: 1 push)', () => {
  // Keeper on mark at (1,2), crate at (1,3). Walk down, right, right, up, push left -> 1 push.
  const level = parseLevel([
    '######',
    '# +$ #',
    '#    #',
    '######',
  ]);
  const res = solve(level);
  assert.equal(res.solved, true);
  assert.equal(res.pushes, 1);
  assert.deepEqual(replay(level, res.solution), { solved: true, pushes: 1 });
});

test('solve: L-shaped two-push level (hand-worked: 2 pushes)', () => {
  // Crate at (2,2), mark at (1,1): Manhattan distance is 2 (up 1, left 1).
  // Push up to (1,2), walk around to (1,3), push left to (1,1) -> 2 pushes.
  const level = parseLevel([
    '#####',
    '#.  #',
    '# $ #',
    '# @ #',
    '#####',
  ]);
  const res = solve(level);
  assert.equal(res.solved, true);
  assert.equal(res.pushes, 2);
  assert.deepEqual(replay(level, res.solution), { solved: true, pushes: 2 });
});

test('solve: pillar detour (hand-worked: 4 pushes)', () => {
  // Crate at (2,3), wall at (2,4), mark at (2,5). Going up to row 1 traps crate against top wall
  // so it can never return to row 2. Thus it must go down 1 (to row 3), right 2 (to col 5),
  // and up 1 (to row 2): minimum 1 + 2 + 1 = 4 pushes.
  const level = parseLevel([
    '#######',
    '#     #',
    '# @$#.#',
    '#     #',
    '#     #',
    '#######',
  ]);
  const res = solve(level);
  assert.equal(res.solved, true);
  assert.equal(res.pushes, 4);
  assert.deepEqual(replay(level, res.solution), { solved: true, pushes: 4 });
});

test('solve: clearing a crate that starts on a mark (hand-worked: 4 pushes)', () => {
  // Mark at (1,3), crate-on-mark at (2,3), crate at (3,3), keeper at (4,3).
  // Either crate at (3,3) moves sideways (1), up 2, and back sideways (1) = 4 pushes;
  // or crate at (3,3) moves sideways (1), crate at (2,3) moves up (1), then displaced crate
  // returns sideways (1) and up (1) = 4 pushes. Lower bound in every case is 4.
  const level = parseLevel([
    '#######',
    '#  .  #',
    '#  *  #',
    '#  $  #',
    '#  @  #',
    '#######',
  ]);
  const res = solve(level);
  assert.equal(res.solved, true);
  assert.equal(res.pushes, 4);
  assert.deepEqual(replay(level, res.solution), { solved: true, pushes: 4 });
});

test('solve: unsolvable levels return { solved: false, reason: "unsolvable" }', () => {
  // Crate wedged in a non-mark corner
  const corner = parseLevel([
    '######',
    '#$  .#',
    '#  @ #',
    '######',
  ]);
  assert.equal(solve(corner).solved, false);
  assert.equal(solve(corner).reason, 'unsolvable');

  // Two crates stuck together against a wall with marks elsewhere
  const pair = parseLevel([
    '#######',
    '# $$  #',
    '#  @  #',
    '# ..  #',
    '#######',
  ]);
  assert.equal(solve(pair).solved, false);
  assert.equal(solve(pair).reason, 'unsolvable');
});

test('solve: tiny budget returns { solved: false, reason: "budget" }', () => {
  const level = parseLevel([
    '#######',
    '#     #',
    '# @$#.#',
    '#     #',
    '#     #',
    '#######',
  ]);
  const res = solve(level, { maxStates: 3 });
  assert.equal(res.solved, false);
  assert.equal(res.reason, 'budget');
});

// --- replay tests ---

test('replay rejects illegal moves and detects unsolved sequences', () => {
  const level = parseLevel([
    '######',
    '#    #',
    '# @$.#',
    '#    #',
    '######',
  ]);
  // Valid non-solving walk
  assert.deepEqual(replay(level, 'u'), { solved: false, pushes: 0 });
  // Valid solving push
  assert.deepEqual(replay(level, 'R'), { solved: true, pushes: 1 });
  // Bad character
  assert.throws(() => replay(level, 'x'), /move|character|illegal/i);
  // Walk into wall
  assert.throws(() => replay(level, 'll'), /wall|illegal/i);
  // Walk (lowercase) into crate
  assert.throws(() => replay(level, 'r'), /crate|illegal/i);
  // Push (uppercase) into empty floor
  assert.throws(() => replay(level, 'U'), /crate|illegal/i);
  // Push crate into wall
  assert.throws(() => replay(level, 'RR'), /wall|illegal/i);

  // Push crate into another crate
  const two = parseLevel([
    '#######',
    '#@$$..#',
    '#######',
  ]);
  assert.throws(() => replay(two, 'R'), /crate|illegal/i);
});

// --- Brute-force optimality comparison on 30 small random solvable levels ---

test('solve matches unpruned brute-force 0-1 BFS on 30 small random solvable levels', () => {
  const rng = makeRng(20261130);
  for (let i = 0; i < 30; i++) {
    const h = i % 2 === 0 ? 6 : 7;
    const w = i % 3 === 0 ? 6 : 7;
    const crates = i < 15 ? 2 : 3;
    const rows = generateRandomSolvable(rng, h, w, crates, 14);
    const level = parseLevel(rows);
    const expected = bruteForceMinPushes(rows);
    assert.ok(expected !== null && expected >= 1, `random level ${i} must be solvable`);
    const res = solve(level);
    assert.equal(res.solved, true, `solver missed solution on random level ${i}:\n${rows.join('\n')}`);
    assert.equal(res.pushes, expected, `solver push count ${res.pushes} != brute-force ${expected} on level ${i}:\n${rows.join('\n')}`);
    assert.deepEqual(replay(level, res.solution), { solved: true, pushes: expected }, `replay failed on level ${i}`);
  }
});

// --- canonicalKey symmetries and wall padding ---

test('canonicalKey is identical across all 8 symmetries and wall padding, and differs for different levels', () => {
  const baseRows = [
    '#######',
    '#  #  #',
    '# @$. #',
    '#   $ #',
    '# .   #',
    '#######',
  ];
  const baseKey = canonicalKey(parseLevel(baseRows));

  // All 8 dihedral symmetries (4 rotations x 2 reflections)
  let cur = baseRows;
  for (let rot = 0; rot < 4; rot++) {
    assert.equal(canonicalKey(parseLevel(cur)), baseKey, `rotation ${rot * 90}`);
    assert.equal(canonicalKey(parseLevel(mirrorH(cur))), baseKey, `mirrored rotation ${rot * 90}`);
    cur = rotateCW(cur);
  }

  // Extra wall padding on top, bottom, left, right
  const padded = [
    '###########',
    '###########',
    '###  #  ###',
    '### @$. ###',
    '###   $ ###',
    '### .   ###',
    '###########',
  ];
  assert.equal(canonicalKey(parseLevel(padded)), baseKey, 'wall-padded copy has the same canonicalKey');

  // Different keeper position -> different key
  const diffKeeper = [
    '#######',
    '#  #  #',
    '#  $. #',
    '# @ $ #',
    '# .   #',
    '#######',
  ];
  assert.notEqual(canonicalKey(parseLevel(diffKeeper)), baseKey);

  // Different wall -> different key
  const diffWall = [
    '#######',
    '#     #',
    '# @$. #',
    '#   $ #',
    '# .   #',
    '#######',
  ];
  assert.notEqual(canonicalKey(parseLevel(diffWall)), baseKey);
});

// --- Verify replay agrees with solve on every puzzle in puzzles/ ---

test('replay agrees with solve on every puzzle in puzzles/', () => {
  const dir = join(ROOT, 'puzzles');
  const files = readdirSync(dir).filter((f) => /^k[0-9]{3}\.json$/.test(f)).sort();
  assert.ok(files.length >= 3, 'at least the 3 seed puzzles exist in puzzles/');
  for (const f of files) {
    const data = JSON.parse(readFileSync(join(dir, f), 'utf8'));
    const level = parseLevel(data.rows);
    const res = solve(level);
    assert.equal(res.solved, true, `${f} must be solvable`);
    const ver = replay(level, res.solution);
    assert.deepEqual(ver, { solved: true, pushes: res.pushes }, `${f}: replay agrees with solve`);
  }
});

// --- Performance test: 9x9 room with 4 crates, ~60 pushes, well under 20 seconds ---

const benchmarkRows = [
  '#########',
  '##  #####',
  '#@$ #####',
  '# #  $  #',
  '# $ ## ##',
  '# .$.   #',
  '#   #   #',
  '# .##.###',
  '#########',
];

test('performance: 9x9 room with 4 crates and ~60-push shortest solution solves well under 20s', () => {
  // 9x9 room with 4 crates whose true push-optimal solution is 57 pushes.
  const level = parseLevel(benchmarkRows);
  const t0 = performance.now();
  const res = solve(level);
  const elapsedMs = performance.now() - t0;
  assert.equal(res.solved, true, 'performance level must solve');
  assert.equal(res.pushes, 57);
  assert.deepEqual(replay(level, res.solution), { solved: true, pushes: 57 });
  assert.ok(elapsedMs < 15000, `expected < 15s (well under 20s), took ${elapsedMs.toFixed(0)} ms`);
});

test('the published solver benchmark cannot earn a commission', () => {
  const id = 'k042';
  const spec = loadSpec(join(ROOT, 'desk/items'), id);
  const text = JSON.stringify({ id, title: 'Performance study', rows: benchmarkRows });
  const result = checkPuzzle(text, { expectedId: id, spec });
  assert.match(result.errors.join(' '), /published teaching layout/);
});
