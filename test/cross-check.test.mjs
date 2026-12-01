// The check's solver and the page's rules were written separately, from docs/PUZZLE.md alone.
// These tests hold them to each other: a solution the solver reports must solve the puzzle under
// the page's rules, and on many small random rooms the solver's "fewest pushes" must equal the
// answer of a plain exhaustive search that uses only the page's move function.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { parseLevel, solve, replay } from '../tools/desk-check/lib/solver.mjs';
import { parse, move, isSolved, applyMoves } from '../src/engine.js';

const pushesIn = (solution) => [...solution].filter((c) => c !== c.toLowerCase()).length;

test('every puzzle in the book: the solver\'s solution solves it under the page\'s rules', () => {
  const names = readdirSync(new URL('../puzzles/', import.meta.url)).filter((n) => /^k[0-9]{3}\.json$/.test(n)).sort();
  assert.ok(names.length >= 3);
  for (const name of names) {
    const { rows } = JSON.parse(readFileSync(new URL(`../puzzles/${name}`, import.meta.url), 'utf8'));
    const result = solve(parseLevel(rows));
    assert.equal(result.solved, true, name);
    const end = applyMoves(parse(rows), result.solution);
    assert.equal(isSolved(end), true, `${name}: the page's rules agree it is solved`);
    assert.equal(pushesIn(result.solution), result.pushes, `${name}: push count matches the move string`);
    assert.deepEqual(replay(parseLevel(rows), result.solution), { solved: true, pushes: result.pushes }, name);
  }
});

// A small deterministic random number generator, so a failure can be reproduced.
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

// A random closed room: walls around, some walls inside, K crates and K marks and a keeper on
// squares the keeper can reach. Returns null when the draw does not give a usable room.
function randomRows(rand) {
  const w = 3 + Math.floor(rand() * 3), h = 3 + Math.floor(rand() * 3); // interior 3..5
  const grid = Array.from({ length: h + 2 }, (_, r) => Array.from({ length: w + 2 }, (_, c) =>
    (r === 0 || c === 0 || r === h + 1 || c === w + 1 || rand() < 0.18) ? '#' : ' '));
  const free = [];
  for (let r = 1; r <= h; r++) for (let c = 1; c <= w; c++) if (grid[r][c] === ' ') free.push([r, c]);
  if (free.length < 5) return null;
  const [kr, kc] = free[Math.floor(rand() * free.length)];
  const seen = new Set([`${kr},${kc}`]);
  const todo = [[kr, kc]];
  while (todo.length) {
    const [r, c] = todo.pop();
    for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const key = `${r + dr},${c + dc}`;
      if (grid[r + dr][c + dc] === ' ' && !seen.has(key)) { seen.add(key); todo.push([r + dr, c + dc]); }
    }
  }
  for (const [r, c] of free) if (!seen.has(`${r},${c}`)) grid[r][c] = '#'; // no stray floor outside the room
  const room = free.filter(([r, c]) => seen.has(`${r},${c}`) && !(r === kr && c === kc));
  const k = 1 + Math.floor(rand() * 3);
  if (room.length < 2 * k) return null;
  const pick = () => room.splice(Math.floor(rand() * room.length), 1)[0];
  const crates = Array.from({ length: k }, pick);
  // A mark may sit under the keeper or on any other square that is not one of the chosen crates.
  const markPool = [...room, [kr, kc]];
  const marks = Array.from({ length: k }, () => markPool.splice(Math.floor(rand() * markPool.length), 1)[0]);
  for (const [r, c] of crates) grid[r][c] = '$';
  for (const [r, c] of marks) grid[r][c] = (r === kr && c === kc) ? '+' : '.';
  if (grid[kr][kc] !== '+') grid[kr][kc] = '@';
  return grid.map((row) => row.join(''));
}

// Fewest pushes by exhaustive search over (keeper, crates), using only the page's move function.
// Walking costs nothing and a push costs one, so states are settled in order of pushes.
function bruteForce(rows) {
  const start = parse(rows);
  const keyOf = (p) => `${p.keeper}|${[...p.crates].sort((a, b) => a - b).join(',')}`;
  const best = new Map([[keyOf(start), 0]]);
  let frontier = [start];
  for (let pushes = 0; frontier.length; pushes++) {
    const next = [];
    // Everything reachable by walking alone from this frontier costs the same number of pushes.
    for (let i = 0; i < frontier.length; i++) {
      const p = frontier[i];
      if (isSolved(p)) return pushes;
      for (const dir of 'udlr') {
        const r = move(p, dir);
        if (r.outcome === 'blocked') continue;
        const key = keyOf(r.position);
        if (r.outcome === 'walked') {
          if (best.get(key) === undefined || best.get(key) > pushes) { best.set(key, pushes); frontier.push(r.position); }
        } else if (best.get(key) === undefined) {
          best.set(key, pushes + 1); next.push(r.position);
        }
      }
    }
    frontier = next.filter((p) => best.get(keyOf(p)) === pushes + 1);
  }
  return null; // every reachable position was seen and none was solved
}

test('on thousands of random small rooms the solver agrees with an exhaustive search built on the page\'s rules', () => {
  const rand = rng(20261201);
  let compared = 0, solvable = 0, unsolvable = 0;
  // Most random rooms cannot be solved, so keep drawing until 300 solvable ones have been compared.
  while (solvable < 300 && compared < 20000) {
    const rows = randomRows(rand);
    if (!rows) continue;
    let level;
    try { level = parseLevel(rows); } catch { continue; } // for example already solved: not a puzzle
    const expected = bruteForce(rows);
    const got = solve(level);
    const where = `\n${rows.join('\n')}`;
    if (expected === null) {
      assert.deepEqual({ solved: got.solved, reason: got.reason }, { solved: false, reason: 'unsolvable' }, where);
      unsolvable++;
    } else {
      assert.equal(got.solved, true, where);
      assert.equal(got.pushes, expected, `fewest pushes${where}`);
      assert.equal(isSolved(applyMoves(parse(rows), got.solution)), true, where);
      assert.equal(pushesIn(got.solution), expected, where);
      solvable++;
    }
    compared++;
  }
  // The sample must exercise both answers, or the comparison proves little.
  assert.equal(solvable, 300, `only ${solvable} solvable rooms in ${compared}`);
  assert.ok(unsolvable >= 300, `only ${unsolvable} unsolvable rooms`);
});
