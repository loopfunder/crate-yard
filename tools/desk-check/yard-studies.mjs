// Five-square working sketches. The loading apron grows with the commission.
// Docks and partitions rotate together when the same study visits another wing.
const studies = [
  ['Switch house', 'Leave a passing pocket beside the central partition', ['..   ','  #  ','  #  ','     ','     ']],
  ['Split quay', 'Keep a walking lane between the two end berths', ['.   .',' # # ','     ','     ','     ']],
  ['Corner store', 'Pack the inside corner while keeping its approach clear', ['.    ','. #  ','  #  ','     ','     ']],
  ['Long shed', 'Stage one load behind the long divider before crossing to the marks', ['   ..',' ### ','     ','     ','     ']],
  ['Turntable', 'Route the loads around a central post and back to adjoining berths', ['     ',' .   ','  #  ',' .   ','     ']],
  ['Twin gates', 'Use the gap between the posts to approach the far berths', [' ..  ','     ',' # # ','     ','     ']],
  ['Pocket siding', 'Leave backing room outside the recessed berth', ['#.#  ','     ','   # ','    .','     ']],
  ['Offset pier', 'Thread an offset pair of posts before separating the loads', ['.    ','  #  ','   # ','    .','     ']],
  ['Cross aisle', 'Reserve the cross aisle for the last turn into the corner', ['..   ',' # # ','     ',' # # ','     ']],
  ['Bonded store', 'Work around the enclosed pier to reach two sides of the dock', ['  .  ',' ##  ',' ## .','     ','     ']],
  ['Relay shed', 'Give the loads a temporary berth between two staggered bays', [' .#  ','     ','  #. ','     ','     ']],
  ['Freight steps', 'Bring loads around the stair-shaped wall into the receiving bay', ['..   ','  ## ','   # ','     ','     ']],
  ['Double slip', 'Leave the mouth of each slip clear until its inner mark is filled', ['. # .','  #  ','     ','     ','     ']],
  ['Signal cabin', 'Work around the cabin before committing the final crate to the stub track', ['.    ',' #   ',' ##  ','   . ','     ']],
  ['Return loop', 'Keep an exit open around the island while packing the paired marks', ['  .. ','     ',' ### ','     ','     ']],
];

export function yardStudy(number, spec) {
  const seed = number <= 3;
  const index = seed ? [0, 2, 7][number - 1] : (number - 4) % studies.length;
  const wing = seed ? number - 1 : Math.floor((number - 4) / studies.length);
  const [name, instruction, sketch] = studies[index];
  const size = spec.max_width - 2;
  let grid = Array.from({ length: size }, (_, r) => [...(sketch[r] ?? '').padEnd(size, ' ')]);
  const bays = grid.flatMap((row, y) => row.flatMap((cell, x) => cell === '.' ? [[x, y]] : []));
  const free = grid.flatMap((row, y) => row.flatMap((cell, x) => cell === ' ' ? [[x, y]] : []));
  const distance = ([x, y]) => Math.min(...bays.map(([a, b]) => Math.abs(x - a) + Math.abs(y - b)));
  free.sort((a, b) => distance(a) - distance(b));
  for (let i = 2; i < spec.min_crates; i++) {
    const [x, y] = free.shift();
    grid[y][x] = '.';
  }
  const loads = free.filter(([x,y]) => x > 0 && y > 0 && x < size-1 && y < size-1);
  for (const [x,y] of loads.slice(-spec.min_crates)) grid[y][x] = '$';
  for (let turn = 0; turn < wing; turn++) grid = grid[0].map((_, x) => grid.map(row => row[x]).reverse());
  const wall = '#'.repeat(size+2);
  return { name, instruction, wing: ['North siding','East hall','South depot','West freight yard'][wing],
    rows: [wall,...grid.map(row => '#' + row.join('') + '#'),wall] };
}
