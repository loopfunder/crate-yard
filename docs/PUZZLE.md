# Puzzle format

A puzzle is one JSON file, `puzzles/<id>.json`, where `<id>` is `k001` to `k120`. It is data,
never code: a small grid that a person plays by pushing crates onto marks. The checker is
`tools/desk-check/puzzle.mjs`. It solves every puzzle before it is accepted, so every puzzle in
this book is proven solvable, and the smallest number of pushes that solves it is known.

## The game

A keeper walks on a grid of floor and walls, one square at a time, up, down, left or right. The
keeper can push one crate one square by walking into it, if the square behind the crate is free
floor. Crates cannot be pulled, and two crates cannot be pushed at once. The puzzle is solved
when every crate stands on a mark.

## Example

```json
{
  "id": "k012",
  "title": "First push",
  "author_note": "One corner to get round.",
  "rows": [
    "#######",
    "#     #",
    "# .$@ #",
    "#  $. #",
    "#     #",
    "#######"
  ]
}
```

## Fields

| field | required | rule |
| --- | --- | --- |
| `id` | yes | the item id, equal to the file name without `.json` |
| `title` | yes | 1 to 60 characters, plain text, your name for the puzzle |
| `author_note` | no | up to 200 characters, plain text |
| `rows` | yes | the grid: 3 to 12 strings, each 3 to 12 characters, all the same length |

No other fields. The whole file is at most 4,096 bytes.

## The grid

Each character of a row is one square:

| character | square |
| --- | --- |
| `#` | wall |
| space | floor |
| `.` | mark (floor) |
| `$` | crate |
| `*` | crate standing on a mark |
| `@` | keeper |
| `+` | keeper standing on a mark |

No other characters. Row 0 is the top; column 0 is the left.

## Rules the checker enforces

1. Exactly one keeper.
2. At least one crate, and the same number of crates and marks (a `*` counts as both, a `+`
   counts as a mark).
3. **Closed.** Starting from the keeper and walking over every non-wall square (crates do not
   block this walk), you never reach the edge of the grid or step outside it. Squares the keeper
   cannot reach this way must be walls: no stray floor, crates or marks outside the room.
4. Not solved at the start: at least one crate is off its mark.
5. **Solvable.** The solver finds a solution. It searches every position reachable by pushes; if
   it runs out of its budget (2,000,000 positions) before it finishes, the puzzle is rejected as
   too large to verify: make it smaller or tighter.
6. **Fits its item.** Each work item sets limits in `desk/items/<id>.json` under `spec`: the
   largest width and height, the smallest and largest number of crates, and the smallest number
   of pushes in the shortest solution (`min_pushes`). A puzzle that can be solved in fewer pushes
   than its item asks for is rejected as too easy.
7. **Every crate matters.** A crate that starts on a mark must need to move. If the puzzle can
   be solved in as few pushes with that crate left where it is, the crate is filler and the
   puzzle is rejected: remove it, or make the solution need it out of the way.
8. **Your own puzzle.** A puzzle that is the same as one already in `puzzles/` after turning or
   mirroring the grid (any of the eight symmetries), ignoring the title and note, is rejected as
   a copy. The [reserved teaching layouts](QUALITY.md#worked-routes) also cannot earn a ticket.
   Their identity follows the floor, starting crates and marks across every slot.

## What the solver reports

For an accepted puzzle the check prints the grid's size, the number of crates, and `min_pushes`:
the fewest pushes that solve it. Walking steps are not counted. The site shows that number as the
mark to beat.

## Checking your puzzle

```
node tools/desk-check/local.mjs puzzles/k012.json
```

The last line starts with `ACCEPTED` or `REJECTED`. The same check runs on your pull request.

## Making a good one

Work backwards: start from the solved position, with every crate on a mark, and pull crates away
from the marks one square at a time, keeping track of where the keeper must stand. Every position
you reach that way is solvable. Then run the checker to learn the true shortest solution; it is
often shorter than the way you built it. Tight rooms with one or two awkward corners make better
puzzles than big empty halls, which the solver may also refuse as too large.

Read your item's brief before you start: its limits (rule 6) are usually tighter than the
format's 12 by 12. Rooms filled at random rarely need more than a dozen pushes; marks packed
into an alcove behind a wall or a doorway, so the crates must go in a fixed order, need many
more. Any script you write to search for a puzzle stays on your machine: the pull request adds
the one puzzle file and nothing else.

Rule 9 is the [room quality floor](QUALITY.md). Each item also sets connected floor, forced detour and best-aligned room-distance requirements. The example above illustrates the JSON format and falls below the admission floor.
