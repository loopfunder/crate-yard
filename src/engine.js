const directions = new Map([
  ["u", [0, -1]],
  ["d", [0, 1]],
  ["l", [-1, 0]],
  ["r", [1, 0]],
]);

export function parse(rows) {
  if (!Array.isArray(rows) || !rows.length || typeof rows[0] !== "string" || !rows[0].length) {
    throw new Error("Expected a nonempty board");
  }

  const width = rows[0].length;
  const height = rows.length;
  const walls = new Set();
  const marks = new Set();
  const crates = new Set();
  let keeper;

  for (const [row, line] of rows.entries()) {
    if (typeof line !== "string" || line.length !== width || /[^# .$*@+]/.test(line)) {
      throw new Error("Expected a rectangular board with known squares");
    }

    for (const [column, square] of [...line].entries()) {
      const index = row * width + column;
      if (square === "#") walls.add(index);
      if (square === "." || square === "*" || square === "+") marks.add(index);
      if (square === "$" || square === "*") crates.add(index);
      if (square === "@" || square === "+") {
        if (keeper !== undefined) throw new Error("Expected exactly one keeper");
        keeper = index;
      }
    }
  }

  if (keeper === undefined) throw new Error("Expected exactly one keeper");
  return { width, height, walls, marks, crates, keeper };
}

function neighbor(position, index, [dx, dy]) {
  const column = index % position.width + dx;
  const row = Math.floor(index / position.width) + dy;
  if (column < 0 || column >= position.width || row < 0 || row >= position.height) return -1;
  return row * position.width + column;
}

export function isClosed(position) {
  const visited = new Set([position.keeper]);
  const pending = [position.keeper];
  while (pending.length) {
    const index = pending.pop();
    for (const offset of directions.values()) {
      const next = neighbor(position, index, offset);
      if (next === -1) return false;
      if (position.walls.has(next) || visited.has(next)) continue;
      visited.add(next);
      pending.push(next);
    }
  }
  return visited.size + position.walls.size === position.width * position.height;
}

export function move(position, dir) {
  const offset = typeof dir === "string" && directions.get(dir.toLowerCase());
  if (!offset) throw new Error("Unknown move direction");

  const next = neighbor(position, position.keeper, offset);
  if (next === -1 || position.walls.has(next)) return { position, outcome: "blocked" };
  if (!position.crates.has(next)) {
    return { position: { ...position, keeper: next }, outcome: "walked" };
  }

  const destination = neighbor(position, next, offset);
  if (destination === -1 || position.walls.has(destination) || position.crates.has(destination)) {
    return { position, outcome: "blocked" };
  }

  const crates = new Set(position.crates);
  crates.delete(next);
  crates.add(destination);
  return { position: { ...position, keeper: next, crates }, outcome: "pushed" };
}

export function countCovered(position) {
  let covered = 0;
  for (const crate of position.crates) {
    if (position.marks.has(crate)) covered++;
  }
  return covered;
}

export function isSolved(position) {
  return position.crates.size > 0 && countCovered(position) === position.crates.size;
}

export function applyMoves(position, moves) {
  if (typeof moves !== "string") throw new Error("Expected a move string");
  for (const [index, letter] of [...moves].entries()) {
    if (!/^[udlrUDLR]$/.test(letter)) throw new Error(`Invalid move at step ${index + 1}`);
    const expected = letter === letter.toLowerCase() ? "walked" : "pushed";
    const result = move(position, letter);
    if (result.outcome !== expected) {
      throw new Error(`Illegal move "${letter}" at step ${index + 1}: ${result.outcome}`);
    }
    position = result.position;
  }
  return position;
}
