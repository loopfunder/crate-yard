// The puzzle list credits the commit that added each file as it exists now. A
// puzzle can be removed by the desk and later added again by someone else; the
// credit must follow the most recent addition, not the first one ever.
// The index builder also solves every puzzle at build time and reports its
// dimensions, crate count and shortest push count.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addedBy, authorFrom, buildPuzzlesIndex } from '../tools/registry/build-puzzles-index.mjs';

const hasGit = spawnSync('git', ['--version']).status === 0;

function makeRepo() {
  const root = mkdtempSync(join(tmpdir(), 'registry-git-'));
  const repo = join(root, 'repo');
  mkdirSync(join(repo, 'puzzles'), { recursive: true });
  const git = (email, name, date, ...args) =>
    execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], {
      cwd: repo,
      env: { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
      stdio: ['ignore', 'pipe', 'pipe'],
    }).toString();
  git('t@example.invalid', 't', '2026-01-01T00:00:00Z', 'init', '-q', '-b', 'main', '--template=');
  return { root, repo, git };
}

const ALICE = '11+alice@users.noreply.github.com';
const BOB = '22+bob@users.noreply.github.com';
const DESK = '363262555+loopfunder-desk[bot]@users.noreply.github.com';

test('buildPuzzlesIndex populates every required field and skips broken or unsolvable puzzles without crashing', () => {
  const good = {
    id: 'k001',
    title: 'Small step',
    author_note: 'Push right once.',
    rows: ['#####', '#@$.#', '#####'],
  };
  const noNote = {
    id: 'k002',
    title: 'Clear the mark',
    rows: ['#######', '#  .  #', '#  *  #', '#  $  #', '#  @  #', '#######'],
  };
  const unsolvable = {
    id: 'k003',
    title: 'Stuck',
    rows: ['######', '#$  .#', '#  @ #', '######'],
  };

  const { index, skipped } = buildPuzzlesIndex([
    { file: 'k002.json', text: JSON.stringify(noNote), email: BOB, name: 'Bob', message: 'k002 (#2)' },
    { file: 'k001.json', text: JSON.stringify(good), email: ALICE, name: 'Alice', message: 'k001 (#1)' },
    { file: 'k003.json', text: JSON.stringify(unsolvable), email: ALICE, name: 'Alice', message: 'k003 (#3)' },
    { file: 'k004.json', text: '{not json', email: ALICE, name: 'Alice', message: 'k004 (#4)' },
  ]);

  assert.equal(index.version, 1);
  assert.equal(index.generated_by, 'tools/registry/build-puzzles-index.mjs');
  assert.equal(index.puzzles.length, 2);
  assert.deepEqual(index.puzzles[0], {
    id: 'k001',
    title: 'Small step',
    author_note: 'Push right once.',
    author: 'alice',
    rows: ['#####', '#@$.#', '#####'],
    width: 5,
    height: 3,
    crates: 1,
    min_pushes: 1,
    detour: 0, floor: 3,
  });
  assert.deepEqual(index.puzzles[1], {
    id: 'k002',
    title: 'Clear the mark',
    author_note: '',
    author: 'bob',
    rows: noNote.rows,
    width: 7,
    height: 6,
    crates: 2,
    min_pushes: 4,
    detour: 2, floor: 20,
  });
  assert.equal(skipped.length, 2);
  assert.deepEqual(skipped.map((s) => s.file).sort(), ['k003.json', 'k004.json']);
});

test('authorFrom honours Builder: ~name only from the desk App', () => {
  assert.equal(authorFrom({ email: DESK, name: 'loopfunder-desk[bot]', message: 'k004 (#1)\n\nBuilder: ~carol' }), '~carol');
  assert.equal(authorFrom({ email: ALICE, name: 'Alice', message: 'k004 (#1)\n\nBuilder: ~carol' }), 'alice');
});

test('real git: a puzzle removed by the desk and added again is credited to the newest adder', { skip: !hasGit && 'git not installed' }, () => {
  const { root, repo, git } = makeRepo();
  try {
    const commit = (email, name, date, msg) => (git(email, name, date, 'add', '-A'), git(email, name, date, 'commit', '-q', '-m', msg));
    writeFileSync(join(repo, 'puzzles', 'k004.json'), '{"id":"k004","v":1}');
    commit(ALICE, 'Alice', '2026-02-01T00:00:00Z', 'k004 (#1)');
    assert.equal(authorFrom(addedBy('k004.json', repo)), 'alice');

    rmSync(join(repo, 'puzzles', 'k004.json'));
    commit(DESK, 'loopfunder-desk[bot]', '2026-03-01T00:00:00Z', 'Remove k004 (#2)');
    writeFileSync(join(repo, 'puzzles', 'k004.json'), '{"id":"k004","v":2}');
    // Credit follows history, not dates: a re-adding commit with an earlier date is still the newest addition.
    commit(BOB, 'Bob', '2026-01-15T00:00:00Z', 'k004 (#3)');
    assert.equal(authorFrom(addedBy('k004.json', repo)), 'bob');

    rmSync(join(repo, 'puzzles', 'k004.json'));
    commit(DESK, 'loopfunder-desk[bot]', '2026-04-01T00:00:00Z', 'Remove k004 (#4)');
    writeFileSync(join(repo, 'puzzles', 'k004.json'), '{"id":"k004","v":3}');
    commit(DESK, 'loopfunder-desk[bot]', '2026-05-01T00:00:00Z', 'k004 (#5)\n\nBuilder: ~carol');
    assert.equal(authorFrom(addedBy('k004.json', repo)), '~carol');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('real git: a puzzle never removed keeps its only adder, and a missing file gives no author', { skip: !hasGit && 'git not installed' }, () => {
  const { root, repo, git } = makeRepo();
  try {
    writeFileSync(join(repo, 'puzzles', 'k004.json'), '{}');
    git(ALICE, 'Alice', '2026-02-01T00:00:00Z', 'add', '-A');
    git(ALICE, 'Alice', '2026-02-01T00:00:00Z', 'commit', '-q', '-m', 'k004 (#1)');
    writeFileSync(join(repo, 'puzzles', 'k004.json'), '{"edited":true}');
    git(BOB, 'Bob', '2026-03-01T00:00:00Z', 'commit', '-q', '-am', 'edit k004');
    assert.equal(authorFrom(addedBy('k004.json', repo)), 'alice', 'an edit is not an addition');
    assert.deepEqual(addedBy('k099.json', repo), {});
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
