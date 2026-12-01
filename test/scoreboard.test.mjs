import test from 'node:test';
import assert from 'node:assert/strict';
import { loadBook } from '../src/main.js';
import { Yard } from '../src/world.js';
import { rankRooms, contributorHref, liveStandings } from '../src/scoreboard.js';

const rooms = [
  { id: 'k010', min_pushes: 12 },
  { id: 'k002', min_pushes: 12 },
  { id: 'k020', min_pushes: 42 },
  { id: 'k003', min_pushes: 8 },
];

test('longest minimum comes first, equal minima share a place in room ID order', () => {
  for (const puzzles of [rooms, [...rooms].reverse()]) {
    const before = puzzles.slice();
    const rows = rankRooms({ puzzles, fallback: false });
    assert.deepEqual(rows.map(({ rank, room }) => [rank, room.id]), [
      [1, 'k020'], [2, 'k002'], [2, 'k010'], [4, 'k003'],
    ]);
    assert.deepEqual(puzzles, before, 'ranking must preserve collection and Next puzzle order');
  }
});

test('the practice book and an empty published book have no standings', async () => {
  const practice = await loadBook(async () => ({ ok: false }));
  assert.deepEqual(rankRooms(practice), []);
  assert.deepEqual(rankRooms({ puzzles: [], fallback: false }), []);
});

test('credit links address the project contributor, including desk builders', () => {
  assert.equal(contributorHref('crate-maker'), 'https://loopfunder.com/help-build/crate-yard/by/crate-maker');
  assert.equal(contributorHref('~yard-hand'), 'https://loopfunder.com/help-build/crate-yard/by/~yard-hand');
  for (const author of ['unknown', '', undefined, 'Workshop team']) {
    assert.equal(contributorHref(author), null);
  }
});

test('live standings follow publication, trusted placement credit and withdrawal', () => {
  const room = { ...rooms[0], author: 'first-builder', title: 'Loading dock' };
  const yard = new Yard({ puzzles: [], fallback: false });
  const activity = (seq, kind) => yard.activity({cursor: String(seq), live: [], events: [
    {seq, kind, item_id: room.id, handle: '~yard-hand'},
  ]});
  activity(1, 'accepted');
  assert.deepEqual(liveStandings(yard), []);
  yard.publish({ puzzles: [room], fallback: false });
  assert.deepEqual(liveStandings(yard), [{ rank: 1, room, credit: '~yard-hand' }]);
  activity(2, 'removed');
  assert.deepEqual(liveStandings(yard), []);
  yard.publish({ puzzles: [room], fallback: true });
  assert.deepEqual(liveStandings(yard), []);
});
