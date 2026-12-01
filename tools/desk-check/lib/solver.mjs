// Pure box-pushing puzzle parser, push-optimal BFS solver, independent replay
// verifier and D4-symmetry canonical key. Zero I/O, zero dependencies.

export const DEFAULT_MAX_STATES = 2_000_000;
export const MIN_DIM = 3;
export const MAX_DIM = 12;

const VALID_CHARS = new Set(['#', ' ', '.', '$', '*', '@', '+']);
const DR = [-1, 1, 0, 0];
const DC = [0, 0, -1, 1];
const OPP = [1, 0, 3, 2];
const WALK_CHAR = ['u', 'd', 'l', 'r'];
const PUSH_CHAR = ['U', 'D', 'L', 'R'];

const MOVE_MAP = {
  u: { dr: -1, dc: 0, push: false },
  d: { dr: 1, dc: 0, push: false },
  l: { dr: 0, dc: -1, push: false },
  r: { dr: 0, dc: 1, push: false },
  U: { dr: -1, dc: 0, push: true },
  D: { dr: 1, dc: 0, push: true },
  L: { dr: 0, dc: -1, push: true },
  R: { dr: 0, dc: 1, push: true },
};

// Parse and validate rows against rules 1 to 4 of docs/PUZZLE.md.
// Throws an Error with a one-line message on any violation.
export function parseLevel(rows) {
  if (!Array.isArray(rows)) throw new Error('rows must be an array of strings');
  const height = rows.length;
  if (height < MIN_DIM || height > MAX_DIM) {
    throw new Error(`rows must have between ${MIN_DIM} and ${MAX_DIM} strings (got ${height})`);
  }
  for (let r = 0; r < height; r++) {
    if (typeof rows[r] !== 'string') throw new Error(`row ${r + 1} must be a string`);
  }
  const width = rows[0].length;
  if (width < MIN_DIM || width > MAX_DIM) {
    throw new Error(`each row must be ${MIN_DIM} to ${MAX_DIM} characters wide (got ${width})`);
  }
  for (let r = 1; r < height; r++) {
    if (rows[r].length !== width) {
      throw new Error(`all rows must have the same length (row 1 is ${width}, row ${r + 1} is ${rows[r].length})`);
    }
  }

  let keeperR = -1;
  let keeperC = -1;
  let keeperCount = 0;
  let crateCount = 0;
  let markCount = 0;
  let cratesOffMark = 0;

  for (let r = 0; r < height; r++) {
    const row = rows[r];
    for (let c = 0; c < width; c++) {
      const ch = row[c];
      if (!VALID_CHARS.has(ch)) {
        throw new Error(`invalid character at row ${r + 1}, column ${c + 1}`);
      }
      if (ch === '@' || ch === '+') {
        keeperCount++;
        keeperR = r;
        keeperC = c;
      }
      if (ch === '$' || ch === '*') crateCount++;
      if (ch === '$') cratesOffMark++;
      if (ch === '.' || ch === '*' || ch === '+') markCount++;
    }
  }

  // Rule 1: exactly one keeper.
  if (keeperCount !== 1) {
    throw new Error(`puzzle must have exactly one keeper (found ${keeperCount})`);
  }
  // Rule 2: at least one crate, equal crates and marks.
  if (crateCount < 1) {
    throw new Error('puzzle must have at least one crate');
  }
  if (crateCount !== markCount) {
    throw new Error(`crate count (${crateCount}) must equal mark count (${markCount})`);
  }

  // Rule 3: closed room, no reachable edge, no unreachable non-wall squares.
  const totalCells = height * width;
  const visited = new Uint8Array(totalCells);
  const queue = new Int16Array(totalCells);
  let qHead = 0;
  let qTail = 0;
  const startCell = keeperR * width + keeperC;
  visited[startCell] = 1;
  queue[qTail++] = startCell;

  while (qHead < qTail) {
    const cell = queue[qHead++];
    const r = (cell / width) | 0;
    const c = cell - r * width;
    if (r === 0 || r === height - 1 || c === 0 || c === width - 1) {
      throw new Error(`room is not closed: floor reaches the edge of the grid at row ${r + 1}, column ${c + 1}`);
    }
    for (let d = 0; d < 4; d++) {
      const nr = r + DR[d];
      const nc = c + DC[d];
      const nCell = nr * width + nc;
      if (!visited[nCell] && rows[nr][nc] !== '#') {
        visited[nCell] = 1;
        queue[qTail++] = nCell;
      }
    }
  }

  for (let r = 0; r < height; r++) {
    for (let c = 0; c < width; c++) {
      if (rows[r][c] !== '#' && !visited[r * width + c]) {
        throw new Error(`room has an unreachable non-wall square at row ${r + 1}, column ${c + 1}`);
      }
    }
  }

  // Rule 4: not solved at the start.
  if (cratesOffMark === 0) {
    throw new Error('puzzle is already solved at the start: at least one crate must be off its mark');
  }

  // Index every reachable floor square 0 .. N-1 in row-major order (N <= 100).
  const cellToFloor = new Int16Array(totalCells).fill(-1);
  const floorRowList = [];
  const floorColList = [];
  const markList = [];
  const crateList = [];
  let keeperFloor = -1;

  for (let r = 0; r < height; r++) {
    for (let c = 0; c < width; c++) {
      const cell = r * width + c;
      if (!visited[cell]) continue;
      const sq = floorRowList.length;
      cellToFloor[cell] = sq;
      floorRowList.push(r);
      floorColList.push(c);
      const ch = rows[r][c];
      markList.push(ch === '.' || ch === '*' || ch === '+' ? 1 : 0);
      if (ch === '@' || ch === '+') keeperFloor = sq;
      if (ch === '$' || ch === '*') crateList.push(sq);
    }
  }

  const floorCount = floorRowList.length;
  const floorRow = Uint8Array.from(floorRowList);
  const floorCol = Uint8Array.from(floorColList);
  const isMark = Uint8Array.from(markList);
  const crates = Uint8Array.from(crateList); // already sorted in ascending floor order

  const nbr = new Int16Array(floorCount * 4).fill(-1);
  for (let sq = 0; sq < floorCount; sq++) {
    const r = floorRow[sq];
    const c = floorCol[sq];
    for (let d = 0; d < 4; d++) {
      const nr = r + DR[d];
      const nc = c + DC[d];
      if (nr >= 0 && nr < height && nc >= 0 && nc < width) {
        nbr[sq * 4 + d] = cellToFloor[nr * width + nc];
      }
    }
  }

  return {
    rows: rows.slice(),
    width,
    height,
    floorCount,
    floorRow,
    floorCol,
    cellToFloor,
    nbr,
    isMark,
    keeper: keeperFloor,
    crates,
  };
}

// Compute static dead squares: any floor square from which a single crate on an
// empty room can never be pushed onto any mark (backward pull reachability).
function computeDeadSquares(level) {
  const { floorCount: N, nbr, isMark } = level;
  const alive = new Uint8Array(N);
  const q = new Int16Array(N);
  let head = 0;
  let tail = 0;

  for (let sq = 0; sq < N; sq++) {
    if (isMark[sq]) {
      alive[sq] = 1;
      q[tail++] = sq;
    }
  }

  while (head < tail) {
    const curr = q[head++];
    for (let d = 0; d < 4; d++) {
      const opp = OPP[d];
      const prev = nbr[curr * 4 + opp];
      if (prev < 0 || alive[prev]) continue;
      // To push a crate from prev into curr in direction d, keeper must stand at prev - d.
      const kPos = nbr[prev * 4 + opp];
      if (kPos >= 0) {
        alive[prev] = 1;
        q[tail++] = prev;
      }
    }
  }

  const dead = new Uint8Array(N);
  for (let sq = 0; sq < N; sq++) dead[sq] = alive[sq] ? 0 : 1;
  return dead;
}

// Reconstruct a complete move string (walks + pushes) from the initial position
// given the chain of (fromSq, pushDir) pushes.
function reconstructSolution(level, pushChain) {
  const { floorCount: N, nbr } = level;
  const hasCrate = new Uint8Array(N);
  for (let i = 0; i < level.crates.length; i++) hasCrate[level.crates[i]] = 1;

  let keeper = level.keeper;
  const walkQ = new Int16Array(N);
  const walkPrev = new Int16Array(N);
  const walkDir = new Int8Array(N);
  const visited = new Int32Array(N);
  let vStamp = 0;
  const out = [];

  for (let step = 0; step < pushChain.length; step++) {
    const packed = pushChain[step];
    const crateSq = packed >>> 2;
    const dir = packed & 3;
    const target = nbr[crateSq * 4 + OPP[dir]];

    if (keeper !== target) {
      vStamp++;
      let qh = 0;
      let qt = 0;
      visited[keeper] = vStamp;
      walkPrev[keeper] = -1;
      walkQ[qt++] = keeper;
      let found = false;

      while (qh < qt) {
        const u = walkQ[qh++];
        if (u === target) {
          found = true;
          break;
        }
        const base = u * 4;
        for (let d = 0; d < 4; d++) {
          const v = nbr[base + d];
          if (v >= 0 && !hasCrate[v] && visited[v] !== vStamp) {
            visited[v] = vStamp;
            walkPrev[v] = u;
            walkDir[v] = d;
            walkQ[qt++] = v;
          }
        }
      }
      if (!found) throw new Error('internal solver error: could not reconstruct keeper walk');

      const walk = [];
      for (let cur = target; cur !== keeper; cur = walkPrev[cur]) {
        walk.push(WALK_CHAR[walkDir[cur]]);
      }
      for (let i = walk.length - 1; i >= 0; i--) out.push(walk[i]);
    }

    out.push(PUSH_CHAR[dir]);
    hasCrate[crateSq] = 0;
    hasCrate[nbr[crateSq * 4 + dir]] = 1;
    keeper = crateSq;
  }

  return out.join('');
}

// Push-optimal breadth-first solver.
// Returns { solved: true, pushes, solution, states } or
// { solved: false, reason: 'unsolvable' | 'budget', states }.
export function solve(level, { maxStates = DEFAULT_MAX_STATES } = {}) {
  const K = level.crates.length;
  const N = level.floorCount;
  const { nbr, isMark } = level;

  // Guard for already-solved level objects constructed outside parseLevel.
  let initSolved = true;
  for (let i = 0; i < K; i++) {
    if (!isMark[level.crates[i]]) {
      initSolved = false;
      break;
    }
  }
  if (initSolved) return { solved: true, pushes: 0, solution: '', states: 1 };

  const dead = computeDeadSquares(level);
  for (let i = 0; i < K; i++) {
    if (dead[level.crates[i]]) return { solved: false, reason: 'unsolvable', states: 1 };
  }

  // Reusable scratch buffers (zero per-state object allocations).
  const crateStamp = new Int32Array(N);
  const walkStamp = new Int32Array(N);
  const walkQ = new Int16Array(N);
  const nkVisited = new Int32Array(N);
  const nkQ = new Int16Array(N);
  const frozenStamp = new Int32Array(N);
  const frozenFlags = new Uint8Array(K);
  const curCrates = new Uint8Array(K);
  const nextCrates = new Uint8Array(K);
  let cStamp = 0;
  let wStamp = 0;
  let nkStamp = 0;
  let fStamp = 0;

  // Provably sound freeze deadlock check:
  // Computes the maximal set S of crates where every crate in S is blocked on
  // BOTH axes (horizontal and vertical) by a wall, another crate in S, or dead
  // squares on both sides. No crate in S can ever be pushed in any valid
  // solution; if any crate in S is off a mark, the position is dead.
  function hasFreezeDeadlock(cratesArr) {
    if (++fStamp === 0x7fffffff) {
      frozenStamp.fill(0);
      fStamp = 1;
    }
    for (let i = 0; i < K; i++) {
      frozenFlags[i] = 1;
      frozenStamp[cratesArr[i]] = fStamp;
    }
    let changed = true;
    while (changed) {
      changed = false;
      for (let i = 0; i < K; i++) {
        if (!frozenFlags[i]) continue;
        const sq = cratesArr[i];
        const base = sq * 4;
        const u = nbr[base];
        const d = nbr[base + 1];
        const vBlocked = u < 0 || d < 0 || frozenStamp[u] === fStamp || frozenStamp[d] === fStamp || (dead[u] && dead[d]);
        if (!vBlocked) {
          frozenFlags[i] = 0;
          frozenStamp[sq] = 0;
          changed = true;
          continue;
        }
        const l = nbr[base + 2];
        const r = nbr[base + 3];
        const hBlocked = l < 0 || r < 0 || frozenStamp[l] === fStamp || frozenStamp[r] === fStamp || (dead[l] && dead[r]);
        if (!hBlocked) {
          frozenFlags[i] = 0;
          frozenStamp[sq] = 0;
          changed = true;
        }
      }
    }
    for (let i = 0; i < K; i++) {
      if (frozenFlags[i] && !isMark[cratesArr[i]]) return true;
    }
    return false;
  }

  // Flood-fill keeper reachability from `startSq`, avoiding `crateStamp[sq] === cStamp`.
  // Stamps reachable squares in `walkStamp` with `wStamp` and returns min floor index.
  function floodKeeper(startSq) {
    if (++wStamp === 0x7fffffff) {
      walkStamp.fill(0);
      wStamp = 1;
    }
    let qh = 0;
    let qt = 0;
    walkStamp[startSq] = wStamp;
    walkQ[qt++] = startSq;
    let minSq = startSq;
    while (qh < qt) {
      const u = walkQ[qh++];
      const base = u * 4;
      for (let d = 0; d < 4; d++) {
        const v = nbr[base + d];
        if (v >= 0 && crateStamp[v] !== cStamp && walkStamp[v] !== wStamp) {
          walkStamp[v] = wStamp;
          walkQ[qt++] = v;
          if (v < minSq) minSq = v;
        }
      }
    }
    return minSq;
  }

  // Check if initial position is already freeze-deadlocked.
  if (hasFreezeDeadlock(level.crates)) {
    return { solved: false, reason: 'unsolvable', states: 1 };
  }

  // Compact typed-array state arena + open-addressing hash table.
  const stride = K + 1; // [kMin, c_0, c_1, ..., c_{K-1}]
  const budget = Math.max(1, maxStates | 0);
  let cap = Math.min(budget, 4096);
  let stateData = new Uint8Array(cap * stride);
  let parentIdx = new Int32Array(cap);
  let movePacked = new Uint16Array(cap);

  let hashCap = 8192;
  let hashMask = hashCap - 1;
  let hashTable = new Int32Array(hashCap); // stores stateId + 1 (0 = empty)
  let count = 0;

  function hashKey(kMin, cratesArr) {
    let h = 2166136261;
    h = Math.imul(h ^ kMin, 16777619);
    for (let i = 0; i < K; i++) h = Math.imul(h ^ cratesArr[i], 16777619);
    h ^= h >>> 16;
    h = Math.imul(h, 0x85ebca6b);
    h ^= h >>> 13;
    return h >>> 0;
  }

  function hashStateId(id) {
    const off = id * stride;
    let h = 2166136261;
    for (let i = 0; i < stride; i++) h = Math.imul(h ^ stateData[off + i], 16777619);
    h ^= h >>> 16;
    h = Math.imul(h, 0x85ebca6b);
    h ^= h >>> 13;
    return h >>> 0;
  }

  function growArena() {
    const nextCap = Math.min(budget, cap * 2);
    const nextData = new Uint8Array(nextCap * stride);
    nextData.set(stateData);
    stateData = nextData;
    const nextParent = new Int32Array(nextCap);
    nextParent.set(parentIdx);
    parentIdx = nextParent;
    const nextMove = new Uint16Array(nextCap);
    nextMove.set(movePacked);
    movePacked = nextMove;
    cap = nextCap;
  }

  function rehash() {
    hashCap *= 2;
    hashMask = hashCap - 1;
    hashTable = new Int32Array(hashCap);
    for (let id = 0; id < count; id++) {
      let slot = hashStateId(id) & hashMask;
      while (hashTable[slot] !== 0) slot = (slot + 1) & hashMask;
      hashTable[slot] = id + 1;
    }
  }

  // Returns: 1 if inserted, 0 if duplicate, -1 if budget exceeded.
  function tryInsert(kMin, cratesArr, parent, packedMove) {
    let slot = hashKey(kMin, cratesArr) & hashMask;
    while (true) {
      const entry = hashTable[slot];
      if (entry === 0) break;
      const otherOff = (entry - 1) * stride;
      if (stateData[otherOff] === kMin) {
        let same = true;
        for (let i = 0; i < K; i++) {
          if (stateData[otherOff + 1 + i] !== cratesArr[i]) {
            same = false;
            break;
          }
        }
        if (same) return 0;
      }
      slot = (slot + 1) & hashMask;
    }
    if (count >= budget) return -1;
    if (count === cap) growArena();
    if ((count + 1) * 10 >= hashCap * 6) {
      rehash();
      slot = hashKey(kMin, cratesArr) & hashMask;
      while (hashTable[slot] !== 0) slot = (slot + 1) & hashMask;
    }
    const id = count++;
    const off = id * stride;
    stateData[off] = kMin;
    for (let i = 0; i < K; i++) stateData[off + 1 + i] = cratesArr[i];
    parentIdx[id] = parent;
    movePacked[id] = packedMove;
    hashTable[slot] = id + 1;
    return 1;
  }

  // Insert root state (depth 0).
  cStamp = 1;
  for (let i = 0; i < K; i++) crateStamp[level.crates[i]] = cStamp;
  const rootKMin = floodKeeper(level.keeper);
  tryInsert(rootKMin, level.crates, -1, 0);

  // Level-by-level BFS over pushes.
  let head = 0;
  let levelEnd = 1;
  let depth = 0;

  while (head < count) {
    if (head === levelEnd) {
      depth++;
      levelEnd = count;
    }
    const id = head++;
    const off = id * stride;
    const kMin = stateData[off];

    if (++cStamp === 0x7fffffff) {
      crateStamp.fill(0);
      cStamp = 1;
    }
    for (let i = 0; i < K; i++) {
      const sq = stateData[off + 1 + i];
      curCrates[i] = sq;
      crateStamp[sq] = cStamp;
    }

    // Mark keeper's reachable area for this state in walkStamp === parentWStamp.
    floodKeeper(kMin);
    const parentWStamp = wStamp;

    for (let i = 0; i < K; i++) {
      const cSq = curCrates[i];
      const base = cSq * 4;
      for (let d = 0; d < 4; d++) {
        const dest = nbr[base + d];
        if (dest < 0 || dead[dest] || crateStamp[dest] === cStamp) continue;
        const from = nbr[base + OPP[d]];
        if (from < 0 || walkStamp[from] !== parentWStamp) continue;

        // Build sorted nextCrates by replacing curCrates[i] with dest.
        let p = 0;
        let inserted = false;
        let allOnMark = true;
        for (let j = 0; j < K; j++) {
          if (j === i) continue;
          const v = curCrates[j];
          if (!inserted && dest < v) {
            nextCrates[p++] = dest;
            if (!isMark[dest]) allOnMark = false;
            inserted = true;
          }
          nextCrates[p++] = v;
          if (!isMark[v]) allOnMark = false;
        }
        if (!inserted) {
          nextCrates[p] = dest;
          if (!isMark[dest]) allOnMark = false;
        }

        const packed = (cSq << 2) | d;
        if (allOnMark) {
          // Reconstruct push chain from root to this solved state.
          const chain = [packed];
          for (let cur = id; parentIdx[cur] !== -1; cur = parentIdx[cur]) {
            chain.push(movePacked[cur]);
          }
          chain.reverse();
          const solution = reconstructSolution(level, chain);
          return { solved: true, pushes: depth + 1, solution, states: count + 1 };
        }

        // Prune freeze deadlocks (provably dead).
        if (hasFreezeDeadlock(nextCrates)) continue;

        // Compute normalized keeper area after the push (keeper stands at cSq).
        crateStamp[cSq] = 0;
        crateStamp[dest] = cStamp;
        const nextKMin = computeNextKMin(cSq);
        crateStamp[dest] = 0;
        crateStamp[cSq] = cStamp;

        const status = tryInsert(nextKMin, nextCrates, id, packed);
        if (status === -1) {
          return { solved: false, reason: 'budget', states: count };
        }
      }
    }
  }

  return { solved: false, reason: 'unsolvable', states: count };

  // Separate visited array so computing nextKMin never clobbers parentWStamp.
  function computeNextKMin(startSq) {
    if (++nkStamp === 0x7fffffff) {
      nkVisited.fill(0);
      nkStamp = 1;
    }
    let qh = 0;
    let qt = 0;
    nkVisited[startSq] = nkStamp;
    nkQ[qt++] = startSq;
    let minSq = startSq;
    while (qh < qt) {
      const u = nkQ[qh++];
      const base = u * 4;
      for (let d = 0; d < 4; d++) {
        const v = nbr[base + d];
        if (v >= 0 && crateStamp[v] !== cStamp && nkVisited[v] !== nkStamp) {
          nkVisited[v] = nkStamp;
          nkQ[qt++] = v;
          if (v < minSq) minSq = v;
        }
      }
    }
    return minSq;
  }
}

// Independent, simple move simulator directly over level.rows.
// Returns { solved, pushes } or throws on any illegal move.
export function replay(level, solution) {
  if (typeof solution !== 'string') throw new Error('solution must be a string');
  const rows = level.rows;
  const h = rows.length;
  const w = rows[0].length;

  const walls = Array.from({ length: h }, () => new Uint8Array(w));
  const marks = Array.from({ length: h }, () => new Uint8Array(w));
  const crates = Array.from({ length: h }, () => new Uint8Array(w));
  let kr = -1;
  let kc = -1;
  let crateCount = 0;

  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      const ch = rows[r][c];
      if (ch === '#') walls[r][c] = 1;
      if (ch === '.' || ch === '*' || ch === '+') marks[r][c] = 1;
      if (ch === '$' || ch === '*') {
        crates[r][c] = 1;
        crateCount++;
      }
      if (ch === '@' || ch === '+') {
        kr = r;
        kc = c;
      }
    }
  }

  let pushes = 0;
  for (let i = 0; i < solution.length; i++) {
    const ch = solution[i];
    const m = MOVE_MAP[ch];
    if (!m) throw new Error(`illegal move character "${ch}" at step ${i + 1}`);
    const nr = kr + m.dr;
    const nc = kc + m.dc;
    if (nr < 0 || nr >= h || nc < 0 || nc >= w || walls[nr][nc]) {
      throw new Error(`illegal move "${ch}" at step ${i + 1}: blocked by wall`);
    }
    if (!m.push) {
      if (crates[nr][nc]) {
        throw new Error(`illegal walk "${ch}" at step ${i + 1}: square holds a crate`);
      }
      kr = nr;
      kc = nc;
    } else {
      if (!crates[nr][nc]) {
        throw new Error(`illegal push "${ch}" at step ${i + 1}: no crate to push`);
      }
      const br = nr + m.dr;
      const bc = nc + m.dc;
      if (br < 0 || br >= h || bc < 0 || bc >= w || walls[br][bc]) {
        throw new Error(`illegal push "${ch}" at step ${i + 1}: crate blocked by wall`);
      }
      if (crates[br][bc]) {
        throw new Error(`illegal push "${ch}" at step ${i + 1}: crate blocked by another crate`);
      }
      crates[nr][nc] = 0;
      crates[br][bc] = 1;
      kr = nr;
      kc = nc;
      pushes++;
    }
  }

  let onMarks = 0;
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      if (crates[r][c] && marks[r][c]) onMarks++;
    }
  }

  return { solved: onMarks === crateCount, pushes };
}

function rotateGridCW(grid) {
  const h = grid.length;
  const w = grid[0].length;
  const out = [];
  for (let c = 0; c < w; c++) {
    let line = '';
    for (let r = h - 1; r >= 0; r--) line += grid[r][c];
    out.push(line);
  }
  return out;
}

function mirrorGridH(grid) {
  return grid.map((row) => {
    let s = '';
    for (let i = row.length - 1; i >= 0; i--) s += row[i];
    return s;
  });
}

// Canonical string identical across all 8 turns/mirrors and any extra outer
// wall rows or columns beyond the room's 1-cell enclosing wall.
export function canonicalKey(level) {
  const { rows, floorCount, floorRow, floorCol } = level;
  let minR = Infinity;
  let maxR = -Infinity;
  let minC = Infinity;
  let maxC = -Infinity;
  for (let sq = 0; sq < floorCount; sq++) {
    const r = floorRow[sq];
    const c = floorCol[sq];
    if (r < minR) minR = r;
    if (r > maxR) maxR = r;
    if (c < minC) minC = c;
    if (c > maxC) maxC = c;
  }
  // Because the room is closed (rule 3), [minR - 1 .. maxR + 1] x [minC - 1 .. maxC + 1]
  // is guaranteed to lie inside rows and hold the room plus its exact 1-cell outer wall.
  const trimmed = [];
  for (let r = minR - 1; r <= maxR + 1; r++) {
    trimmed.push(rows[r].slice(minC - 1, maxC + 2));
  }

  let best = null;
  let cur = trimmed;
  for (let rot = 0; rot < 4; rot++) {
    const k1 = cur.join('\n');
    if (best === null || k1 < best) best = k1;
    const k2 = mirrorGridH(cur).join('\n');
    if (k2 < best) best = k2;
    cur = rotateGridCW(cur);
  }
  return best;
}
