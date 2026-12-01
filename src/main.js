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
    const result = { puzzles, fallback: false };
    if (Array.isArray(data.open)) {
      result.open = data.open.filter(slot => {
        const d = slot?.detail;
        return isBookId(slot?.id) && !ids.has(slot.id) && validText(slot.title, 120)
          && ["starter", "standard", "showcase"].includes(d?.tier)
          && validText(d.summary, 600) && d.preview === `thumbs/slot-${slot.id}.svg`
          && Number.isInteger(d.effort?.minutes) && ["light","standard","heavy"].includes(d.effort.model)
          && validText(d.effort.why, 200) && Array.isArray(d.needs) && d.needs.every(line => validText(line, 120));
      });
    }
    return result;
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
  const name = author;
  if (!name || name === "unknown") {
    byline.textContent = "Builder unlisted";
    return;
  }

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

function puzzleFacts(puzzle) {
  const { width, height, crates } = puzzle.position;
  return `${width} × ${height} · ${crates.size} ${crates.size === 1 ? "crate" : "crates"}`;
}

function bookCard(puzzle, score) {
  const card = element("li", "puzzle-card");
  const link = element("a", "puzzle-link");
  link.href = `#${puzzle.id}`;
  const preview = element("div", "preview");
  preview.setAttribute("aria-hidden", "true");
  if (isBookId(puzzle.id)) {
    const image = element("img", "room-plate");
    image.src = `./thumbs/${puzzle.id}.svg`;
    image.alt = "";
    image.loading = "lazy";
    preview.append(image);
  } else {
    const board = element("div", "board board--preview");
    renderBoard(board, puzzle.position);
    preview.append(board);
  }

  const summary = element("div", "card-summary");
  summary.append(element("h3", "card-title", puzzle.title));
  const author = element("p", "byline card-author");
  renderAuthor(author, puzzle.author);
  const facts = element("div", "card-facts");
  facts.append(element("span", null, puzzleFacts(puzzle)), element("strong", null, `${pushCount(puzzle.min_pushes)} min`));
  link.append(preview, summary);
  card.append(link, author, facts);
  if (score !== undefined) card.append(element("p", "card-solved", `✓ Solved · Your best ${pushCount(score)}`));
  return { card, link };
}

function slotCard(slot) {
  const { detail } = slot;
  const card = element("li", "puzzle-card slot-card");
  const image = element("img", "study-plate");
  image.src = "./" + detail.preview;
  image.alt = `Proposed loading plan for ${slot.id}`;
  image.loading = "lazy";
  const body = element("div", "slot-body");
  const estimate = detail.effort;
  const requirements = element("details");
  const needs = element("ul");
  for (const line of detail.needs) needs.append(element("li", null, line));
  requirements.append(element("summary", null, "Room requirements"), needs, element("p", null, estimate.why));
  const link = element("a", "next", "Add this piece with your own agent ↗");
  link.href = "https://loopfunder.com/help-build/crate-yard";
  body.append(element("p", "mono", `${slot.id} · ${detail.tier} · ${estimate.minutes} min · ${estimate.model}`),
    element("h3", "card-title", slot.title), element("p", null, detail.summary), requirements, link);
  card.append(image, body);
  return card;
}

function setupTheme(button, storage) {
  const system = window.matchMedia("(prefers-color-scheme: dark)");
  let preference;
  try { preference = storage?.getItem("crate-yard:theme"); } catch { /* Session only. */ }
  function apply() {
    const dark = preference === "dark" || (preference !== "light" && system.matches);
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    const label = dark ? "Use light theme" : "Use dark theme";
    button.setAttribute("aria-label", label);
    button.title = label;
  }
  button.addEventListener("click", () => {
    preference = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    try { storage?.setItem("crate-yard:theme", preference); } catch { /* Session only. */ }
    apply();
  });
  system.addEventListener("change", apply);
  apply();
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

  const storage = browserStorage();
  setupTheme(get("theme"), storage);
  document.querySelector(".skip").addEventListener("click", (event) => {
    event.preventDefault();
    get("content").focus();
  });
  const { puzzles, open = [], fallback } = await loadBook();
  get("commissions").hidden = !open.length;
  const filter = get("tier-filter");
  function renderSlots() {
    const slots = open.filter(slot => filter.value === "all" || slot.detail.tier === filter.value);
    get("slot-list").replaceChildren(...slots.map(slotCard));
    get("slot-count").textContent = `${slots.length} open rooms`;
  }
  renderSlots();
  filter.addEventListener("change", renderSlots);
  get("loading").hidden = true;
  get("empty").hidden = puzzles.length > 0;
  const first = puzzles.find(p => p.tier === "showcase") ?? puzzles[0];
  const start = get("start-puzzle");
  if (first) {
    start.href = `#${first.id}`;
    start.hidden = false;
    get("start-label").textContent = `Play ${first.title}`;
    get("start-info").textContent = `${pushCount(first.min_pushes)} minimum`;
  } else {
    get("start-info").textContent = "Awaiting the first puzzle";
  }
  const progress = readProgress(storage);
  get("book-message").hidden = !fallback;
  get("book-count").textContent = puzzleCount(puzzles.length);

  let puzzle;
  let turn;
  let swipe;
  let feedbackTimer;

  function renderTurn(message = "", direction, pushed = false) {
    const { position, pushes, steps } = turn;
    const finished = isSolved(position);
    renderBoard(board, position, direction, pushed);
    boardPosition.textContent = "Use arrows or WASD to move. Z undoes a move. " + describePosition(position);
    counters.replaceChildren(...[["Pushes", pushes], ["Steps", steps], ["Minimum", puzzle.min_pushes]].map(([label, value]) => {
      const stat = element("span", "stat");
      stat.append(element("small", null, label), element("strong", null, value));
      return stat;
    }));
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

  const shareTags = [...document.querySelectorAll('meta[property^="og:"],meta[name^="twitter:"]')]
    .map(tag => ({ tag, field: (tag.getAttribute("property") ?? tag.name).split(":")[1], initial: tag.content }));
  function route() {
    clearTimeout(feedbackTimer);
    get("copy-link").textContent = "Copy link";
    get("manual-copy").hidden = true;
    get("copy-status").textContent = "";
    const previousPuzzle = puzzle;
    puzzle = puzzles.find(({ id }) => window.location.hash === `#${id}`);
    const details = puzzle && {
      title: `${puzzle.title} · Crate Yard`,
      description: `${puzzleFacts(puzzle)} · ${pushCount(puzzle.min_pushes)} minimum. ${puzzle.author_note ?? ""}`.trim(),
      url: window.location.href,
    };
    for (const { tag, field, initial } of shareTags) tag.content = details?.[field] ?? initial;
    get("missing").hidden = Boolean(puzzle) || !/^#(?:k[0-9]+|sample-)/.test(location.hash);
    swipe = null;
    book.hidden = Boolean(puzzle);
    play.hidden = !puzzle;

    if (!puzzle) {
      const cards = puzzles.map((entry) => bookCard(entry, progress.get(entry.id)));
      list.replaceChildren(...cards.map(({ card }) => card));
      document.title = "Crate Yard";
      if (previousPuzzle) {
        const previousLink = cards[puzzles.indexOf(previousPuzzle)]?.link;
        (previousLink ?? get("book-title")).focus();
      }
      return;
    }

    turn = startGame(puzzle.position);
    title.textContent = puzzle.title;
    renderAuthor(author, puzzle.author);
    get("note-panel").open = true;
    get("note-panel").hidden = !puzzle.author_note;
    get("puzzle-id").textContent = `Room / ${puzzle.id}`;
    get("puzzle-facts").textContent = puzzleFacts(puzzle);
    const routeNote = get("route-note");
    routeNote.hidden = !Number.isInteger(puzzle.detour);
    routeNote.textContent = routeNote.hidden ? "" : `The room has ${puzzle.floor} floor squares. The direct crate-to-mark distances add up to ${puzzle.min_pushes - puzzle.detour} pushes. Here the layout adds ${puzzle.detour}, for a proven minimum of ${puzzle.min_pushes}.`;
    document.title = `${puzzle.title} · Crate Yard`;
    nextButton.href = puzzles.length === 1 ? "#collection" : `#${puzzles[(puzzles.indexOf(puzzle) + 1) % puzzles.length].id}`;
    nextButton.firstChild.textContent = puzzles.length === 1 ? "Collection " : "Next puzzle ";
    window.scrollTo(0, 0);
    note.textContent = puzzle.author_note ?? "";
    renderTurn();
    title.focus({ preventScroll: true });
  }

  function backToBook() {
    window.location.hash = "collection";
  }

  window.addEventListener("hashchange", route);
  undoButton.addEventListener("click", handleUndo);
  get("restart").addEventListener("click", handleRestart);
  get("copy-link").addEventListener("click", async () => {
    const address = window.location.href;
    const button = get("copy-link");
    try {
      await navigator.clipboard.writeText(address);
      if (window.location.href !== address) return;
      button.textContent = "Copied";
      get("copy-status").textContent = "Puzzle link copied.";
      clearTimeout(feedbackTimer);
      feedbackTimer = setTimeout(() => { button.textContent = "Copy link"; }, 2200);
    } catch {
      if (window.location.href !== address) return;
      const label = get("manual-copy");
      label.hidden = false;
      const input = label.querySelector("input");
      input.value = address;
      input.focus();
      input.select();
    }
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
