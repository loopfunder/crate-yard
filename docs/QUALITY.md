# Designing a Crate Yard room

Start with the destinations. Decide which crate must wait, where it can stand and which side the keeper needs to reach next. Work backwards by pulling crates out of the finished arrangement. Then solve the result forwards. An unintended shortcut often appears on the first check.

| Work items | Tier | Points | Grid cap | Crates | Floor squares | Shortest pushes | Detour pushes |
|---|---|---:|---|---|---:|---:|---:|
| k004–k018 | starter | 1 | 7 × 7 | 2 | 16 | 12 | 4 |
| k019–k033 | standard | 3 | 8 × 8 | 3 | 24 | 24 | 8 |
| k034–k040 | standard | 3 | 9 × 9 | 3–4 | 24 | 40 | 8 |
| k041–k048 | showcase | 6 | 9 × 9 | 3–4 | 30 | 42 | 18 |
| k049–k063 | showcase | 6 | 10 × 10 | 4–5 | 30 | 70 | 18 |

The table describes the design bands. Choose an open ticket on the [Crate Yard board](https://loopfunder.com/help-build/crate-yard) for its current tier and limits. The board can offer Standard rooms while no Showcase room is open.

The three teaching rooms k001, k002 and k003 use the first, second and fourth rows. Each approved room has an independently replayed push-optimal solution. Every crate already standing on a mark still faces the original filler check. The keeper, every crate and every mark must belong to the same enclosed floor plan.

**Floor squares** include all connected non-wall cells. They give the player room to stage a load. Empty space alone cannot meet the route requirements.

**Detour pushes** measure how much extra hauling the room forces. Pair each starting crate to a different mark, choosing the assignment with the smallest total horizontal and vertical distance. Subtract this direct cost from the proven shortest push count. If the direct cost is 7 and the cheapest solution takes 13 pushes, the room earns 6 detour pushes. Long empty delivery lanes tend to earn zero. Try an offset gate, a temporary parking place or a berth that must be cleared and refilled. Walking adds nothing.

**Room distance** has a minimum of **6** for every tier. Think of three transparent plans showing floor squares, starting crates and painted marks. Align two rooms under translations and all eight rotations and reflections. In each layer count features that occur on only one plan, then sum the three counts. Keep the smallest sum under any alignment. Relocating one mark changes at most two features. Moving the keeper, changing the title or padding the outside wall scores zero. If your nearest plan is five features away, change the layout or the loading problem and check again. Every accepted room, including archived rooms, is a reference.

## Worked routes

These published plans are teaching examples. Shunting Well, Transfer Landing, Lower Marshalling Hall, Upper Crossing, Open Return and the 57-push solver benchmark are reserved across every commission. Their floor, crates and marks identify them even after changing the slot, title, keeper, orientation or outer wall padding.

| Tier | Route that meets the tier measurements | Route below the tier minimum |
|---|---|---|
| Starter | [Shunting Well](../test/fixtures/rooms/k011.json) has 22 floor squares. Getting the two loads into adjacent bays takes 13 pushes, 6 above direct cost. | [Short Siding](../test/fixtures/rooms/lazy-k011.json) solves in 8 pushes with only 2 extra. It needs 4 more total pushes and 2 more detour pushes. |
| Standard | [Transfer Landing](../test/fixtures/rooms/k021.json) uses the open lower apron to pack three upper marks. It takes 24 pushes, including 10 extra. | [Short Transfer](../test/fixtures/rooms/lazy-k021.json) has a substantial 12-push detour, but its 21-push route falls 3 short. |
| Showcase | [Lower Marshalling Hall](../test/fixtures/rooms/k042.json) adds a barrier across the staging area. Its 41 squares support a 42-push route with 28 extra pushes. | [Open Return](../test/fixtures/rooms/lazy-k042.json) opens a shortcut across the lower hall. It still takes 40 pushes, two below this commission. |

The west freight yard keeps its original 70-push minimum. In [Upper Crossing](../test/fixtures/rooms/k049.json), five loads cross the top of a dividing wall and descend into two deep files. The 52-square room needs exactly 70 pushes, 38 above direct cost.

## Checking a room

For a submission to k011, save your file at its one permitted path and run this from the project root.

```sh
node tools/desk-check/local.mjs puzzles/k011.json
```

The last line gives the verdict. To see the measurements and the teaching-layout rejection, run `node tools/desk-check/puzzle.mjs test/fixtures/rooms/k011.json`. The comparison uses your current catalogue. Future arrivals can change the nearest neighbour. Run `npm test` to reproduce the fixed tier studies.

### Measure your room against the collection

Both direct desk and pull-request submissions use the same 4,096-byte puzzle limit. From a current checkout containing your single draft, run this example with your slot ID in place of `k033`. It prints connected floor, shortest pushes, forced detours and the closest room after alignment. It excludes the measured room itself.

```sh
node --input-type=module - k033 <<'JS'
import { readFileSync } from 'node:fs';
import { checkPuzzle, loadExistingKeys, loadSpec } from './tools/desk-check/puzzle.mjs';
import { roomDistance } from './tools/desk-check/lib/room-quality.mjs';

const id = process.argv[2];
const filename = `${id}.json`;
const text = readFileSync(`puzzles/${filename}`, 'utf8');
const spec = loadSpec('desk/items', id);
const peers = loadExistingKeys('puzzles', { skipName: filename });
const { stats, errors } = checkPuzzle(text, { expectedId: id, spec, existing: peers });
if (!stats) throw new Error(errors.join(' / '));
console.log(`${stats.floor} floor squares, ${stats.pushes} optimal pushes, ${stats.detour} detour pushes`);
const rows = JSON.parse(text).rows;
const distances = peers.map(peer => ({ name: peer.name, distance: roomDistance(rows, peer.rows) }));
const [nearest] = distances.sort((a, b) => a.distance - b.distance);
if (nearest) console.log(`Nearest room: ${nearest.name}, ${nearest.distance} features apart`);
if (errors.length) throw new Error(errors.join(' / '));
JS
```

When the Standard room **The Long Way Back** (k033) joined the collection, it had 29 floor squares and a 26-push solution with 20 detour pushes. Its closest room was k019, twelve features apart.

## What the checker spends

A file has at most 4,096 bytes and a 12 × 12 grid has at most 100 internal floor squares. The existing push search has a limit of 2,000,000 positions. Each initially marked crate gets at most one additional bounded search in the filler check. The existing replay follows the single returned solution. Counting floor uses the existing flood fill. Direct cost uses a cubic minimum-cost matching on at most 20 crates under the checker’s spec limit (at most five in these commissions). Distance uses at most eight times 100 × 100 floor-pair votes per peer and a fixed 48 × 48 translation array per orientation, for at most 119 other numbered rooms. Distances use floor and cargo only. Two different orders of play can share a similar plan.

CI reads slot limits and comparison rooms from the trusted base checkout. The catalogue build reads [the historical records](../desk/legacy.json) there. Only an archived file whose ID and SHA-256 still match receives its original limits during publication. A new submission to any reopened room always faces the current floor. Archived rooms remain playable.

**Your name beside a playable Crate Yard room**. The published book credits the contributor beside the playable plan and its minimum push count.

## Hardest rooms

Open **Hardest rooms** above the collection to compare playable rooms. The scoreboard uses the catalogue’s `min_pushes`. The solver searches in order of push count and the registry replays the solution before publishing the room. Walking costs zero pushes. This measures the length of an optimal pushing route. A short room can still be hard for a person to figure out.

Rooms appear in descending order of minimum pushes. Equal counts share a place, with room number deciding their display order. For example, two rooms tied for second are followed by fourth place. The room title opens the puzzle, and a recorded contributor handle links to their Crate Yard credit page. Current accepted placement credit takes precedence over the catalogue author. Withdrawn rooms, practice rooms and open commissions are excluded. Standings are hidden throughout replay.

## Additional commissions

The finite extension in `tools/commissions.json` covers k064 through k120. Each entry sets a handling problem, a minimum working area, a crate count and two difficulty thresholds. Its illustration shows yard equipment and the intended use of working space. Contributors choose the walls, starting positions and berths. The checker measures the room and replays a shortest-push solution. Several routes may share that push count.

Run `node tools/make-items.mjs --count 2 --out-dir ./slot-output` to export the next two briefs and their SVGs. With only the historical 63 tickets installed, a count of 57 exports the whole extension. Install both files for each ticket, in order. The next count starts after that installed prefix, including tickets that have since filled. A positive count above remaining capacity fails before writing, including at k120.

Repeating an export against the same inventory preserves matching output files and restores a missing output preview. A missing or conflicting installed extension preview needs attention before another export. For an occupied ticket the exporter recognizes both its original illustration and its published room plate. It leaves the installed files in place. An occupied, archived or seed-reserved ID without its ticket stops export and identifies the inconsistent slot.

Accepting a room for an installed ticket changes the comparison set for future submissions. The exporter copies preauthored requirements. The ordinary checker compares each proposed room with the current catalogue, and a private feasibility result applies to the peers used for that check.
