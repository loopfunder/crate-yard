import { countCovered, isClosed, isSolved, move, parse } from "./engine.js";
import { samples } from "./samples.js";

const progressKey = "crate-yard:best-pushes";
const directionNames = { u: "up", d: "down", l: "left", r: "right" };
const moveKeys = new Map([
  ["ArrowUp", "u"], ["w", "u"],
  ["ArrowDown", "d"], ["s", "d"],
  ["ArrowLeft", "l"], ["a", "l"],
  ["ArrowRight", "r"], ["d", "r"],
]);

export function startGame(position) {
  return { position, steps: 0, pushes: 0, previous: null };
}

export function takeTurn(turn, direction) {
  const { position, outcome } = move(turn.position, direction);
  if (outcome === "blocked") return { turn, outcome };
  return {
    turn: {
      position,
      steps: turn.steps + 1,
      pushes: turn.pushes + (outcome === "pushed" ? 1 : 0),
      previous: turn,
    },
    outcome,
  };
}

export function undo(turn) {
  return turn.previous ?? turn;
}

function isBookId(id) {
  return typeof id === "string" && /^k[0-9]{3}$/.test(id)
    && Number(id.slice(1)) >= 1 && Number(id.slice(1)) <= 120;
}

function isPushCount(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function validText(value, limit) {
  return typeof value === "string" && [...value].length <= limit;
}

export async function loadBook(fetchBook = fetch) {
  try {
    const response = await fetchBook("./puzzles/index.json");
    if (!response.ok) throw new Error("Book unavailable");
    const data = await response.json();
    if (!Array.isArray(data?.puzzles)) throw new Error("Invalid book");

    const ids = new Set();
    const puzzles = data.puzzles.map((entry) => {
      if (!entry || !isBookId(entry.id) || ids.has(entry.id)
        || !validText(entry.title, 60) || !entry.title.trim()
        || (entry.author !== undefined && typeof entry.author !== "string")
        || (entry.author_note !== undefined && !validText(entry.author_note, 200))
        || !isPushCount(entry.min_pushes)) {
        throw new Error("Invalid book entry");
      }

      const position = parse(entry.rows);
      const { width, height, crates, marks } = position;
      if (width < 3 || width > 12 || height < 3 || height > 12
        || width !== entry.width || height !== entry.height
        || crates.size !== entry.crates || crates.size !== marks.size
        || !crates.size || isSolved(position) || !isClosed(position)) {
        throw new Error("Invalid book board");
      }

      ids.add(entry.id);
      return { ...entry, position };
    });
    return { puzzles, fallback: false };
  } catch {
    return {
      puzzles: samples.map((sample) => ({ ...sample, position: parse(sample.rows) })),
      fallback: true,
    };
  }
}

export function readProgress(storage) {
  try {
    const saved = JSON.parse(storage?.getItem(progressKey) ?? "null");
    if (saved && typeof saved === "object" && !Array.isArray(saved)) {
      return new Map(Object.entries(saved).filter(([id, pushes]) => {
        return (isBookId(id) || samples.some((sample) => sample.id === id)) && isPushCount(pushes);
      }));
    }
  } catch {
    // Storage can be disabled or contain an older format.
  }
  return new Map();
}

export function saveResult(progress, storage, id, pushes) {
  for (const [savedId, savedPushes] of readProgress(storage)) {
    if (savedPushes < (progress.get(savedId) ?? Infinity)) progress.set(savedId, savedPushes);
  }
  if (pushes < (progress.get(id) ?? Infinity)) progress.set(id, pushes);
  try {
    storage?.setItem(progressKey, JSON.stringify(Object.fromEntries(progress)));
  } catch {
    // The result remains visible for this page session.
  }
}

function element(tag, className, label) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (label !== undefined) node.textContent = label;
  return node;
}

function renderAuthor(byline, author) {
  byline.replaceChildren();
  const hasHandle = author && /^[a-z0-9-]+$/i.test(author);
  const name = author?.startsWith("~") ? author.slice(1) : author;
  byline.hidden = !name;
  if (!name) return;

  const attribution = element(hasHandle ? "a" : "span", null, name);
  if (hasHandle) attribution.href = `https://github.com/${author}`;
  byline.append(element("span", null, "By "), attribution);
}

function renderBoard(board, position, direction, pushed) {
  const { width, height, walls, marks, crates, keeper } = position;
  board.style.setProperty("--columns", width);
  board.style.setProperty("--rows", height);
  const cells = document.createDocumentFragment();
  const offsets = { u: -width, d: width, l: -1, r: 1 };
  const movedCrate = pushed ? keeper + offsets[direction] : -1;

  for (let index = 0; index < width * height; index++) {
    const cell = element("span", "tile");
    if (walls.has(index)) cell.classList.add("tile--wall");
    if (marks.has(index)) cell.classList.add("tile--mark");

    if (crates.has(index) || keeper === index) {
      const piece = element("span", "piece");
      if (keeper === index) piece.classList.add("piece--keeper");
      else piece.classList.add(marks.has(index) ? "piece--covered" : "piece--crate");
      if (direction && (keeper === index || movedCrate === index)) {
        piece.classList.add(`slide-${direction}`);
      }
      cell.append(piece);
    }
    cells.append(cell);
  }
  board.replaceChildren(cells);
}

function describePosition(position) {
  const { width, height, walls, marks, crates, keeper } = position;
  const lines = [`${width} columns by ${height} rows. Read left to right, top to bottom.`];
  for (let row = 0; row < height; row++) {
    const groups = [];
    for (let column = 0; column < width; column++) {
      const index = row * width + column;
      let square = "floor";
      if (walls.has(index)) square = "wall";
      else if (keeper === index) square = marks.has(index) ? "keeper on a mark" : "keeper";
      else if (crates.has(index)) square = marks.has(index) ? "crate on a mark" : "crate";
      else if (marks.has(index)) square = "mark";

      const last = groups.at(-1);
      if (last?.square === square) last.count++;
      else groups.push({ square, count: 1 });
    }
    const columns = groups.map(({ square, count }) => count === 1 ? square : `${count} ${square} squares`);
    lines.push(`Row ${row + 1}. ${columns.join(", ")}.`);
  }
  return lines.join(" ");
}

function puzzleCount(count) {
  return `${count} ${count === 1 ? "puzzle" : "puzzles"}`;
}

function pushCount(count) {
  return `${count} ${count === 1 ? "push" : "pushes"}`;
}

function bookCard(puzzle, score) {
  const card = element("li", "puzzle-card");
  const link = element("a", "puzzle-link");
  link.href = `#${puzzle.id}`;

  const preview = element("div", "preview");
  preview.setAttribute("aria-hidden", "true");
  const board = element("div", "board board--preview");
  renderBoard(board, puzzle.position);
  preview.append(board);

  const summary = element("div", "card-summary");
  summary.append(
    element("h2", "card-title", puzzle.title),
    element("p", "card-best", `best: ${pushCount(puzzle.min_pushes)}`),
  );
  if (score !== undefined) {
    const solved = element("p", "card-solved");
    const tick = element("span", "tick", "✓");
    tick.setAttribute("aria-hidden", "true");
    solved.append(tick, element("span", null, `Solved · Your best: ${pushCount(score)}`));
    summary.append(solved);
  }

  const author = element("p", "byline card-author");
  renderAuthor(author, puzzle.author);
  link.append(preview, summary);
  card.append(link, author);
  return { card, link };
}

function browserStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function needsKeystrokes(target) {
  return target instanceof HTMLElement
    && (target.isContentEditable || target.matches("input, select, textarea"));
}

async function mount() {
  const get = (id) => document.getElementById(id);
  const book = get("book");
  const play = get("play");
  const list = get("puzzle-list");
  const title = get("puzzle-title");
  const author = get("puzzle-author");
  const note = get("puzzle-note");
  const counters = get("counters");
  const board = get("board");
  const boardPosition = get("board-position");
  const moveStatus = get("move-status");
  const result = get("result");
  const solved = get("solved");
  const matched = get("matched");
  const undoButton = get("undo");
  const nextButton = get("next");

  const { puzzles, fallback } = await loadBook();
  const storage = browserStorage();
  const progress = readProgress(storage);
  get("book-message").hidden = !fallback;
  get("book-count").textContent = puzzleCount(puzzles.length);

  let puzzle;
  let turn;
  let swipe;

  function renderTurn(message = "", direction, pushed = false) {
    const { position, pushes, steps } = turn;
    const finished = isSolved(position);
    renderBoard(board, position, direction, pushed);
    boardPosition.textContent = describePosition(position);
    counters.textContent = `Pushes ${pushes} · Steps ${steps} · Best ${puzzle.min_pushes}`;
    undoButton.setAttribute("aria-disabled", String(!turn.previous));
    result.hidden = !finished;
    solved.textContent = finished ? `Solved in ${pushCount(pushes)}` : "";
    matched.hidden = !finished || pushes !== puzzle.min_pushes;

    if (message) {
      const coverage = `${countCovered(position)} of ${position.crates.size} on marks.`;
      const finishMessage = finished ? ` ${solved.textContent}.` : "";
      const matchMessage = matched.hidden ? "" : ` ${matched.textContent}.`;
      moveStatus.textContent = `${message}; ${coverage}${finishMessage}${matchMessage}`;
    } else {
      moveStatus.textContent = "";
    }
  }

  function handleMove(direction) {
    if (!puzzle || isSolved(turn.position)) return;
    const next = takeTurn(turn, direction);
    const name = directionNames[direction];
    if (next.outcome === "blocked") {
      moveStatus.textContent = `Blocked ${name}.`;
      return;
    }

    turn = next.turn;
    const pushed = next.outcome === "pushed";
    renderTurn(pushed ? `Pushed a crate ${name}` : `Walked ${name}`, direction, pushed);
    if (isSolved(turn.position)) {
      saveResult(progress, storage, puzzle.id, turn.pushes);
      nextButton.focus();
    }
  }

  function handleUndo() {
    if (!puzzle || !turn.previous) return;
    turn = undo(turn);
    renderTurn("Undid the last move");
  }

  function handleRestart() {
    if (!puzzle) return;
    turn = startGame(puzzle.position);
    renderTurn("Puzzle restarted");
  }

  function route() {
    const previousPuzzle = puzzle;
    puzzle = puzzles.find(({ id }) => window.location.hash === `#${id}`);
    swipe = null;
    book.hidden = Boolean(puzzle);
    play.hidden = !puzzle;

    if (!puzzle) {
      const cards = puzzles.map((entry) => bookCard(entry, progress.get(entry.id)));
      list.replaceChildren(...cards.map(({ card }) => card));
      if (previousPuzzle) {
        const previousLink = cards[puzzles.indexOf(previousPuzzle)]?.link;
        (previousLink ?? get("book-title")).focus();
      }
      return;
    }

    turn = startGame(puzzle.position);
    title.textContent = puzzle.title;
    renderAuthor(author, puzzle.author);
    note.hidden = !puzzle.author_note;
    note.textContent = puzzle.author_note ?? "";
    renderTurn();
    title.focus();
  }

  function backToBook() {
    window.location.hash = "";
  }

  window.addEventListener("hashchange", route);
  undoButton.addEventListener("click", handleUndo);
  get("restart").addEventListener("click", handleRestart);
  get("back").addEventListener("click", backToBook);
  nextButton.addEventListener("click", () => {
    if (puzzles.length === 1) {
      backToBook();
      return;
    }
    const next = puzzles[(puzzles.indexOf(puzzle) + 1) % puzzles.length];
    window.location.hash = next.id;
  });

  for (const button of play.querySelectorAll("button[data-direction]")) {
    button.addEventListener("click", () => handleMove(button.dataset.direction));
  }

  document.addEventListener("keydown", (event) => {
    if (!puzzle || event.defaultPrevented || event.isComposing || event.altKey
      || event.ctrlKey || event.metaKey || needsKeystrokes(event.target)) return;

    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    const direction = moveKeys.get(key);
    if (direction) handleMove(direction);
    else if (key === "z" || key === "Backspace") handleUndo();
    else if (key === "r") handleRestart();
    else if (key === "Escape") backToBook();
    else return;
    event.preventDefault();
  });

  board.addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "touch" || !event.isPrimary) return;
    swipe = { id: event.pointerId, x: event.clientX, y: event.clientY };
    board.setPointerCapture(event.pointerId);
  });

  board.addEventListener("pointerup", (event) => {
    if (!swipe || event.pointerId !== swipe.id) return;
    const dx = event.clientX - swipe.x;
    const dy = event.clientY - swipe.y;
    swipe = null;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
    if (Math.abs(dx) >= Math.abs(dy)) handleMove(dx > 0 ? "r" : "l");
    else handleMove(dy > 0 ? "d" : "u");
  });

  board.addEventListener("lostpointercapture", (event) => {
    if (event.pointerId === swipe?.id) swipe = null;
  });

  route();
}

if (typeof document !== "undefined") void mount();
