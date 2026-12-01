import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../", import.meta.url);
const url = (path) => new URL(path, root);
const read = (path) => readFileSync(url(path), "utf8");

async function load(path) {
  assert.ok(existsSync(url(path)), `${path} should exist`);
  return import(url(path));
}

const engine = () => load("src/engine.js");
const player = () => load("src/main.js");
const exampleRows = JSON.parse(read("docs/PUZZLE.md").match(/```json\n([\s\S]*?)\n```/)[1]).rows;
const lane = ["########", "# @$ . #", "########"];

test("a walk moves the keeper one square without changing the original position", async () => {
  const { parse, move } = await engine();
  const start = parse(lane);
  const { position, outcome } = move(start, "l");
  assert.equal(outcome, "walked");
  assert.deepEqual(position, parse(["########", "#@ $ . #", "########"]));
  assert.deepEqual(start, parse(lane));
});

test("a push moves exactly one crate and its keeper", async () => {
  const { parse, move } = await engine();
  const start = parse(lane);
  const { position, outcome } = move(start, "r");
  assert.equal(outcome, "pushed");
  assert.deepEqual(position, parse(["########", "#  @$. #", "########"]));
  assert.deepEqual(start, parse(lane));
});

test("a wall blocks both walking and pushing", async () => {
  const { parse, move } = await engine();
  for (const [rows, direction] of [
    [lane, "u"],
    [["######", "#. @$#", "######"], "r"],
  ]) {
    const start = parse(rows);
    const { position, outcome } = move(start, direction);
    assert.equal(outcome, "blocked");
    assert.strictEqual(position, start);
  }
});

test("two crates in a line block a push", async () => {
  const { parse, move } = await engine();
  const start = parse(["########", "# @$$..#", "########"]);
  const { position, outcome } = move(start, "r");
  assert.equal(outcome, "blocked");
  assert.strictEqual(position, start);
});

test("a crate can move onto and off a mark, with the keeper staying on the exposed mark", async () => {
  const { parse, move, countCovered, isSolved } = await engine();
  const start = parse(lane);
  const firstPush = move(start, "r").position;
  const onMark = move(firstPush, "r").position;
  assert.equal(countCovered(start), 0);
  assert.equal(isSolved(firstPush), false);
  assert.equal(countCovered(onMark), 1);
  assert.equal(isSolved(onMark), true);
  assert.deepEqual(onMark, parse(["########", "#   @* #", "########"]));

  const offMark = move(onMark, "r").position;
  assert.deepEqual(offMark, parse(["########", "#    +$#", "########"]));
  assert.equal(isSolved(offMark), false);
  assert.equal(countCovered(offMark), 0);
});

test("a keeper on a mark does not cover it and can walk away to reveal it", async () => {
  const { parse, move, countCovered } = await engine();
  const start = parse(["########", "#  + $ #", "########"]);
  assert.equal(countCovered(start), 0);
  assert.deepEqual(move(start, "l").position, parse(["########", "# @. $ #", "########"]));
});

test("all crates must cover marks to solve the puzzle", async () => {
  const { parse, applyMoves, countCovered, isSolved } = await engine();
  const start = parse(exampleRows);
  const halfway = applyMoves(start, "L");
  assert.equal(countCovered(halfway), 1);
  assert.equal(isSolved(halfway), false);
  assert.equal(isSolved(applyMoves(halfway, "rddlluR")), true);
});

test("the documented example is solved by the hand-worked move string", async () => {
  const { parse, applyMoves, isSolved } = await engine();
  assert.equal(isSolved(applyMoves(parse(exampleRows), "LrddlluR")), true);
});

test("move strings reject blocked moves, wrong case and unknown letters", async () => {
  const { parse, applyMoves } = await engine();
  const start = parse(lane);
  for (const moves of ["u", "r", "L", "Rx", "RRrR", " "]) {
    assert.throws(() => applyMoves(start, moves), /move/i);
  }
  assert.strictEqual(applyMoves(start, ""), start);
});

test("a malformed board cannot be parsed", async () => {
  const { parse } = await engine();
  for (const rows of [[], ["###", "#@", "###"], ["###", "#x#", "###"], ["###", "###", "###"], ["####", "#@@#", "####"]]) {
    assert.throws(() => parse(rows), /board|keeper/i);
  }
});

test("undo restores the exact position and both counters one turn at a time", async () => {
  const { parse } = await engine();
  const { startGame, takeTurn, undo } = await player();
  const start = startGame(parse(lane));
  const walked = takeTurn(start, "l").turn;
  const returned = takeTurn(walked, "r").turn;
  const pushed = takeTurn(returned, "r").turn;
  const blocked = takeTurn(pushed, "u");
  assert.equal(blocked.outcome, "blocked");
  assert.strictEqual(blocked.turn, pushed);
  assert.equal(pushed.steps, 3);
  assert.equal(pushed.pushes, 1);
  assert.strictEqual(undo(pushed), returned);
  assert.equal(returned.pushes, 0);
  assert.strictEqual(undo(returned), walked);
  assert.strictEqual(undo(walked), start);
  assert.strictEqual(undo(start), start);
  assert.deepEqual(start.position, parse(lane));
});

test("each original sample is solvable at its stated push count", async () => {
  const { parse, applyMoves, isSolved } = await engine();
  const { samples } = await load("src/samples.js");
  const solutions = ["RR", "RdrU", "lluuRdrUdRR"];
  assert.equal(samples.length, solutions.length);
  for (const [index, sample] of samples.entries()) {
    const solution = solutions[index];
    const position = parse(sample.rows);
    assert.equal(isSolved(position), false);
    assert.equal(isSolved(applyMoves(position, solution)), true, sample.title);
    assert.equal(sample.min_pushes, solution.match(/[UDLR]/g).length);
  }
});

const entry = {
  id: "k001",
  title: "<strong>First push</strong>",
  author_note: "One corner to get round.",
  author: "~Ada",
  rows: exampleRows,
  width: 7,
  height: 6,
  crates: 2,
  min_pushes: 2,
};

test("book loading falls back for missing responses, invalid JSON or malformed entries", async () => {
  const { loadBook } = await player();
  for (const fetchBook of [
    async () => { throw new Error("offline"); },
    async () => ({ ok: false }),
    async () => ({ ok: true, json: async () => { throw new SyntaxError(); } }),
    async () => ({ ok: true, json: async () => ({ puzzles: [{ ...entry, width: 8 }] }) }),
    async () => ({ ok: true, json: async () => ({ puzzles: [{ ...entry, id: "#old" }] }) }),
    async () => ({ ok: true, json: async () => ({ puzzles: [entry, entry] }) }),
    async () => ({ ok: true, json: async () => ({ puzzles: [{
      ...entry, rows: ["#######", "      #", ...entry.rows.slice(2)],
    }] }) }),
    async () => ({ ok: true, json: async () => ({ puzzles: [{
      ...entry, rows: ["#######", "#   # #", "# .$@##", ...entry.rows.slice(3)],
    }] }) }),
  ]) {
    const result = await loadBook(fetchBook);
    assert.equal(result.fallback, true);
    assert.equal(result.puzzles.length, 3);
  }
});

test("book loading preserves untrusted display text and permits absent attribution", async () => {
  const { loadBook } = await player();
  const { author, author_note, ...anonymous } = entry;
  const reply = (puzzles) => async (path) => {
    assert.equal(path, "./puzzles/index.json");
    return { ok: true, json: async () => ({ puzzles }) };
  };
  const { puzzles, fallback } = await loadBook(reply([entry, { ...anonymous, id: "k002" }]));
  assert.equal(fallback, false);
  assert.equal(puzzles[0].title, entry.title);
  assert.equal(puzzles[0].author, author);
  assert.equal(puzzles[0].author_note, author_note);
  assert.equal(puzzles[1].author, undefined);
  assert.deepEqual(await loadBook(reply([])), { puzzles: [], fallback: false });
});

test("saved results ignore corrupt storage and keep the lowest push count per puzzle", async () => {
  const { readProgress, saveResult } = await player();
  let data = "invalid";
  const storage = {
    getItem: () => data,
    setItem: (_key, value) => { data = value; },
  };
  assert.deepEqual([...readProgress(storage)], []);
  data = '{"k001":6,"k002":-2,"k003":"4","k004":1.5,"sample-1":2,"constructor":5}';
  const progress = readProgress(storage);
  assert.deepEqual([...progress], [["k001", 6], ["sample-1", 2]]);
  saveResult(progress, storage, "k001", 8);
  saveResult(progress, storage, "k001", 4);
  assert.equal(readProgress(storage).get("k001"), 4);
  const denied = {
    getItem: () => { throw new Error("storage unavailable"); },
    setItem: () => { throw new Error("storage unavailable"); },
  };
  assert.deepEqual([...readProgress(denied)], []);
  saveResult(progress, denied, "k005", 3);
  assert.equal(progress.get("k005"), 3);
});

test("the page has one h1, the requested head tags and a module entry point", () => {
  assert.ok(existsSync(url("index.html")), "index.html should exist");
  const html = read("index.html");
  const head = html.match(/<head>([\s\S]*?)<\/head>/i)?.[1];
  assert.ok(head);
  assert.equal([...html.matchAll(/<h1(?:\s|>)/gi)].length, 1);
  assert.match(html, /<html lang="en">/i);
  assert.match(head, /<title>Crate Yard<\/title>/);
  assert.match(head, /<meta name="viewport" content="width=device-width, initial-scale=1">/);
  assert.match(head, /<link rel="canonical" href="https:\/\/crates\.loopfunder\.com\/">/);
  assert.match(head, /<meta name="description" content="[^"]+">/);
  for (const tag of ["og:title", "og:description", "og:url", "twitter:title", "twitter:description", "twitter:url"]) {
    assert.match(head, new RegExp(`<meta (property|name)="${tag}" content="[^"]+">`));
  }
  assert.match(html, /<script type="module" src="\.\/src\/main\.js"><\/script>/);
});

test("player files contain neither the reserved name nor forbidden DOM insertion methods", () => {
  const forbidden = [
    ["Soko", "ban"],
    ["inner", "HTML"],
    ["outer", "HTML"],
    ["insert", "Adjacent", "HTML"],
    ["document", ".", "write"],
  ].map((parts) => parts.join("").toLowerCase());
  const files = [
    "index.html",
    ...readdirSync(url("src/"), { recursive: true, withFileTypes: true })
      .filter((item) => item.isFile())
      .map((item) => new URL(`file://${item.parentPath}/${item.name}`)),
    ...readdirSync(url("test/"))
      .filter((name) => /^player.*\.test\.mjs$/.test(name))
      .map((name) => `test/${name}`),
  ];
  for (const file of files) {
    if (!existsSync(url(file))) continue;
    const content = read(file).toLowerCase();
    for (const term of forbidden) {
      assert.equal(content.includes(term), false, `${file} contains a forbidden term`);
    }
  }
});

test("the board uses the requested palette, motion preference and touch target size", () => {
  assert.ok(existsSync(url("src/style.css")), "src/style.css should exist");
  const css = read("src/style.css");
  for (const color of ["#f6f3ea", "#111111", "#e09b2d"]) assert.ok(css.includes(color));
  assert.match(css, /min-height:\s*44px/);
  assert.match(css, /animation:[^;]*80ms/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(css, /:focus-visible\b/);
  assert.match(css, /touch-action:\s*none/);
  const html = read("index.html");
  assert.match(html, /aria-describedby="board-position"/);
  assert.match(html, /role="status" aria-live="polite"/);
  assert.equal([...html.matchAll(/data-direction="[udlr]"/g)].length, 4);
});
