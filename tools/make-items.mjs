#!/usr/bin/env node
// node tools/make-items.mjs --count N [--out-dir DIR]
// DIR holds ticket JSON at its top level and matching SVG plates in thumbs/.
// Counts select a prefix for this source snapshot. Extending a previous run
// retains identical files. The default destination is ./slot-output.
import { linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync,
  rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import commissions from './commissions.json' with { type: 'json' };
import { loadProject, matchSlot } from './desk-check/lib/common.mjs';
import { readLocalSlot } from './desk-check/local.mjs';
import { thumbnailSet } from './make-thumbs.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const itemsDir = join(root, 'desk', 'items');
const puzzlesDir = join(root, 'puzzles');
const fileFor = id => id + '.json';

function makeItem({ id, title, summary, crates, floor, pushes, detour }, profile) {
  const size = profile.spec.max_width;
  const spec = { ...profile.spec, min_crates: crates, max_crates: crates, min_pushes: pushes,
    quality: { min_floor: floor, min_detour: detour, min_distance: 6 } };
  const slot_path = 'puzzles/' + fileFor(id);
  const { tier, effort } = profile.detail;
  const needs = [
    `Work all ${crates} loads on at least ${floor} connected floor squares within ${size} × ${size}.`,
    `Require at least ${pushes} pushes on a shortest route and at least ${detour} above direct hauling cost.`,
    'Keep at least 6 floor, load or mark differences from every catalogue room after alignment.',
  ];
  const brief = summary + ' ' + needs.join(' ') + ' See docs/PUZZLE.md and docs/QUALITY.md. Add only ' +
    slot_path + ' and title the pull request ' + id + '. Check with node tools/desk-check/local.mjs ' + slot_path + '.';
  return { item_id: id, title, brief,
    acceptance: needs.join(' ') + ' Submit one room of at most 4,096 bytes. The local checker must return ACCEPTED.',
    slot_path, check_kind: 'auto', points: profile.points, depends_on: [], spec,
    detail: { summary, tier, effort, preview: 'thumbs/slot-' + id + '.svg', needs } };
}

function buildBatch(count) {
  const project = loadProject(join(root, 'desk/project.json'));
  const loadItem = id => JSON.parse(readFileSync(join(itemsDir, fileFor(id)), 'utf8'));
  const profiles = { 2: loadItem('k004'), 3: loadItem('k019') };
  const catalogue = commissions.map(entry => makeItem(entry, profiles[entry.crates]));
  const installed = readdirSync(itemsDir).filter(name => name.endsWith('.json')).sort();
  const occupied = new Set(readdirSync(puzzlesDir).filter(name => /^k\d{3}\.json$/.test(name)));
  for (const plate of readdirSync(join(root, 'thumbs')).filter(name => /^k\d{3}\.svg$/.test(name))) {
    if (!occupied.has(fileFor(plate.slice(0, -4)))) throw new Error('Room preview has no occupied slot: ' + plate);
  }
  const { seedIds } = JSON.parse(readFileSync(join(root, 'desk/kit.json'), 'utf8'));
  const archive = JSON.parse(readFileSync(join(root, 'desk/legacy.json'), 'utf8'));
  const reserved = [...seedIds, ...Object.keys(archive)].map(fileFor);
  for (const name of [...occupied, ...reserved]) {
    if (!installed.includes(name)) throw new Error('Occupied or reserved slot has no installed ticket: ' + name);
  }
  for (const [index, name] of installed.entries()) {
    if (name !== 'k' + String(index + 1).padStart(3, '0') + '.json' || index >= 63 + catalogue.length) {
      throw new Error('Unexpected installed prefix at ' + name);
    }
    if (index < 63) {
      const item = loadItem(name.slice(0, -5));
      if (fileFor(item.item_id) !== name || item.slot_path !== 'puzzles/' + name) {
        throw new Error('Installed slot conflict at ' + name);
      }
      continue;
    }
    const item = catalogue[index - 63];
    if (!alreadyWritten(join(itemsDir, name), JSON.stringify(item, null, 2) + '\n')) {
      throw new Error('Missing installed ticket ' + name);
    }
    const plateName = basename(item.detail.preview);
    const preview = join(root, item.detail.preview);
    const openPlate = thumbnailSet([item], []).get(plateName);
    const expected = [openPlate];
    if (occupied.has(name)) {
      const slot = readLocalSlot(root, join(puzzlesDir, name), project);
      const room = JSON.parse(slot.text);
      if (room.id !== item.item_id) throw new Error('Room ID conflict at ' + name);
      const filled = thumbnailSet([item], [room]).get(plateName);
      expected.push(filled);
      // Publication also creates a room-named plate. A fresh acceptance may lack it.
      alreadyWritten(join(root, 'thumbs', room.id + '.svg'), filled);
    }
    if (!alreadyWritten(preview, ...expected)) throw new Error('Missing installed preview for ' + name);
  }
  if (installed.length < 63) throw new Error('Incomplete historical prefix.');
  const remaining = catalogue.slice(installed.length - 63);
  if (count > remaining.length) throw new Error('Count exceeds remaining capacity of ' + remaining.length + ' IDs through k120.');
  const batch = remaining.slice(0, count);
  for (const item of batch) {
    if (matchSlot(project, item.slot_path)?.itemId !== item.item_id) throw new Error('Unknown project slot ' + item.item_id);
  }
  return batch;
}

function physicalPath(path) {
  if (lstatSync(path, { throwIfNoEntry: false })) return realpathSync(path);
  return join(physicalPath(dirname(path)), basename(path));
}

function checkOutput(dir) {
  const target = physicalPath(dir);
  for (const reserved of [itemsDir, puzzlesDir, join(root, 'thumbs')]) {
    const diff = relative(physicalPath(reserved), target);
    if (!isAbsolute(diff) && diff !== '..' && !diff.startsWith('..' + sep)) {
      throw new Error('Choose a dry output directory outside the source catalogue.');
    }
  }
}

// Preflight the entire batch. A matching file is left in place, including its
// timestamp. A different file belongs to its owner regardless of its contents.
function alreadyWritten(path, ...versions) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return false;
  if (stat.isFile()) {
    const candidates = versions.filter(contents => stat.size === Buffer.byteLength(contents));
    if (candidates.length) {
      const actual = readFileSync(path);
      if (candidates.some(contents => actual.equals(Buffer.from(contents)))) return true;
    }
  }
  throw new Error('Output conflict at ' + basename(path) + '.');
}

function emit(items, dir) {
  const thumbs = join(dir, 'thumbs');
  checkOutput(dir);
  checkOutput(thumbs);
  const files = [];
  const plates = thumbnailSet(items, []);
  for (const item of items) {
    const name = basename(item.detail.preview);
    // A preview may already be installed ahead of its ticket. Only reuse identical bytes.
    alreadyWritten(join(root, item.detail.preview), plates.get(name));
    files.push([join(thumbs, name), plates.get(name)]);
    files.push([join(dir, fileFor(item.item_id)), JSON.stringify(item, null, 2) + '\n']);
  }
  const missing = files.filter(([path, contents]) => !alreadyWritten(path, contents));
  if (!missing.length) return 0;
  mkdirSync(thumbs, { recursive: true });
  let emitted = 0;
  const staging = mkdtempSync(join(dir, '.slot-write-'));
  const staged = join(staging, 'draft');
  try {
    for (const [path, contents] of missing) {
      try {
        writeFileSync(staged, contents, { flag: 'wx' });
        // Linking a complete file publishes it atomically without replacing
        // a concurrent writer's file. Each plate precedes its ticket.
        try {
          linkSync(staged, path);
          if (path.endsWith('.json')) emitted++;
        } catch (err) {
          if (err.code !== 'EEXIST') throw err;
          alreadyWritten(path, contents);
        }
      } finally {
        if (lstatSync(staged, { throwIfNoEntry: false })) unlinkSync(staged);
      }
    }
  } finally {
    rmdirSync(staging);
  }
  return emitted;
}

function main() {
  const { values } = parseArgs({ options: { count: { type: 'string' }, 'out-dir': { type: 'string' }, out: { type: 'string' } } });
  if (!/^[1-9]\d*$/.test(values.count ?? '') || !Number.isSafeInteger(Number(values.count))) {
    throw new Error('Count must be a positive whole number.');
  }
  if (values['out-dir'] !== undefined && values.out !== undefined) throw new Error('Specify a single output directory.');
  const dir = resolve(values['out-dir'] ?? values.out ?? 'slot-output');
  const items = buildBatch(Number(values.count));
  const emitted = emit(items, dir);
  console.log('Selected ' + items.length + ' tickets (' + items[0].item_id + ' through ' + items.at(-1).item_id +
    '). Emitted ' + emitted + ' new tickets.');
}

if (import.meta.main ?? (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))) {
  try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
