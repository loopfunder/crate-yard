#!/usr/bin/env node
import { credit, addedCredit } from './history.mjs';
import { loadProject } from '../desk-check/lib/common.mjs';
// Builds puzzles/index.json from the puzzle files and the git history. The file
// is never committed: .github/workflows/main.yml builds it when the site is
// deployed, and you build it locally to preview.
//   node tools/registry/build-puzzles-index.mjs           write puzzles/index.json
//   node tools/registry/build-puzzles-index.mjs --check   exit 1 if it would change
//
// Author: the GitHub handle of whoever added the file, taken from the commit
// that added it (git log --diff-filter=A). A puzzle can be removed by the desk
// and added again later, so the credit comes from the most recent addition:
// the file as it exists now. With squash merges made through the GitHub API
// that commit's author is the pull request author; the handle is read from the
// noreply e-mail when present, otherwise the author name is used if it looks
// like a handle.
//
// A builder without a GitHub account: the desk's GitHub App opens the pull
// request and squash-merges it with the message "Builder: ~name". Only when
// the adding commit was authored by that App (its noreply e-mail) and its
// message has that exact line is the author "~name". The same line in anyone
// else's commit is ignored.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePuzzleData } from '../desk-check/puzzle.mjs';
import { readRecords, writeThumbs } from '../make-thumbs.mjs';
import { directPushes } from '../desk-check/lib/room-quality.mjs';
import { solve, replay } from '../desk-check/lib/solver.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export { handleFrom, parseLog } from './history.mjs';
export function authorFrom(record) {
  return credit(record, loadProject(join(ROOT, 'desk/project.json')).desk_bot_id);
}

// entries: [{ file: 'k001.json', text, email, name, message }] -> { index, skipped }
export function buildPuzzlesIndex(entries) {
  const puzzles = [];
  const skipped = [];
  for (const e of [...entries].sort((a, b) => a.file.localeCompare(b.file))) {
    const id = e.file.replace(/\.json$/, '');
    try {
      const parsed = parsePuzzleData(e.text, { expectedId: id });
      if (!parsed.ok || !parsed.level) {
        skipped.push({ file: e.file, reason: parsed.errors[0] ?? 'invalid puzzle' });
        continue;
      }
      const res = solve(parsed.level);
      if (!res.solved) {
        skipped.push({ file: e.file, reason: res.reason === 'budget' ? 'solver budget exceeded' : 'unsolvable' });
        continue;
      }
      const verified = replay(parsed.level, res.solution);
      if (!verified.solved || verified.pushes !== res.pushes) {
        skipped.push({ file: e.file, reason: 'solution failed replay verification' });
        continue;
      }
      puzzles.push({
        id,
        title: parsed.puzzle.title,
        author_note: parsed.puzzle.author_note ?? '',
        author: authorFrom(e) ?? 'unknown',
        rows: parsed.puzzle.rows,
        width: parsed.level.width,
        height: parsed.level.height,
        crates: parsed.level.crates.length,
        min_pushes: res.pushes,
        detour: res.pushes - directPushes(parsed.level),
        floor: parsed.level.floorCount,
      });
    } catch (err) {
      skipped.push({ file: e.file, reason: err?.message ?? 'failed to process puzzle' });
    }
  }
  return { index: { version: 1, generated_by: 'tools/registry/build-puzzles-index.mjs', puzzles }, skipped };
}

export function serialize(index) {
  return `${JSON.stringify(index, null, 2)}\n`;
}

export function addedBy(file, cwd = ROOT) {
  return addedCredit("puzzles/" + file, cwd);
}

export function attachCommissions(index, items, seedIds) {
  const occupied = new Set(index.puzzles.map(p => p.id));
  const seeds = new Set(seedIds);
  index.open = items.filter(item => !occupied.has(item.item_id) && !seeds.has(item.item_id))
    .map(({ item_id, title, detail }) => ({ id: item_id, title, detail }));
  for (const puzzle of index.puzzles) puzzle.tier = items.find(item => item.item_id === puzzle.id)?.detail.tier;
}

export function main() {
  const dir = join(ROOT, 'puzzles');
  const files = readdirSync(dir).filter((f) => /^k[0-9]{3}\.json$/.test(f));
  const entries = files.map((file) => ({ file, text: readFileSync(join(dir, file), 'utf8'), ...addedBy(file) }));
  const { index, skipped } = buildPuzzlesIndex(entries);
  for (const s of skipped) console.log(`skipped ${s.file}: ${s.reason}`);
  const items = readRecords(join(ROOT, 'desk/items'));
  attachCommissions(index, items, JSON.parse(readFileSync(join(ROOT, 'desk/kit.json'))).seedIds);
  writeThumbs(items, index.puzzles, process.argv.includes('--check'));
  const next = serialize(index);
  const target = join(dir, 'index.json');
  let prev = '';
  try {
    prev = readFileSync(target, 'utf8');
  } catch {}
  if (process.argv.includes('--check')) {
    if (prev !== next) {
      console.log('puzzles/index.json is out of date');
      process.exit(1);
    }
    return;
  }
  if (prev !== next) writeFileSync(target, next);
  console.log(`puzzles/index.json: ${index.puzzles.length} puzzles${prev === next ? ' (unchanged)' : ''}`);
}
