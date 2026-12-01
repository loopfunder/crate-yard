// Minimum-cost perfect matching of crates to marks on an empty plane.
// Successive augmenting paths (Hungarian algorithm), O(crates cubed).
export function directPushes(level) {
  const { crates, floorRow, floorCol, isMark } = level;
  const goals = [...isMark.keys()].filter(square => isMark[square]);
  const size = crates.length;
  const prices = new Int32Array(size + 1);
  const potentials = new Int32Array(size + 1);
  const owner = new Int32Array(size + 1);
  const previous = new Int32Array(size + 1);
  for (let i = 1; i <= size; i++) {
    owner[0] = i;
    let column = 0;
    const slack = new Array(size + 1).fill(Infinity);
    const visited = new Set();
    do {
      visited.add(column);
      const row = owner[column];
      const crate = crates[row - 1];
      let delta = Infinity, next = 0;
      for (let j = 1; j <= size; j++) {
        if (visited.has(j)) continue;
        const goal = goals[j - 1];
        const cost = Math.abs(floorRow[crate] - floorRow[goal]) + Math.abs(floorCol[crate] - floorCol[goal]);
        const reduced = cost - potentials[row] - prices[j];
        if (reduced < slack[j]) {
          slack[j] = reduced;
          previous[j] = column;
        }
        if (slack[j] < delta) { delta = slack[j]; next = j; }
      }
      for (let j = 0; j <= size; j++) {
        if (visited.has(j)) { potentials[owner[j]] += delta; prices[j] -= delta; }
        else slack[j] -= delta;
      }
      column = next;
    } while (owner[column]);
    do {
      const parent = previous[column];
      owner[column] = owner[parent];
      column = parent;
    } while (column);
  }
  return -prices[0];
}

// Count floor, crate and mark as separate features. Vote for every translation
// that aligns a pair of floors, adding the matching cargo and paint at that cell.
function features(rows) {
  const cells = [];
  let count = 0;
  rows.forEach((row, y) => [...row].forEach((c, x) => {
    if (c === '#') return;
    const crate = '$*'.includes(c), mark = '.*+'.includes(c);
    cells.push({ x, y, crate, mark });
    count += 1 + Number(crate) + Number(mark);
  }));
  return { cells, count };
}

export function roomDistance(left, right) {
  const a = features(left), b = features(right);
  let best = 0;
  for (const mirror of [1, -1]) {
    for (let rotation = 0; rotation < 4; rotation++) {
      const votes = new Uint16Array(48 * 48);
      for (const cell of a.cells) {
        let x = mirror * cell.x, y = cell.y;
        for (let i = 0; i < rotation; i++) [x, y] = [-y, x];
        for (const peer of b.cells) {
          const offset = (peer.y - y + 23) * 48 + peer.x - x + 23;
          votes[offset] += 1 + Number(cell.crate && peer.crate) + Number(cell.mark && peer.mark);
          best = Math.max(best, votes[offset]);
        }
      }
    }
  }
  return a.count + b.count - 2 * best;
}
