"use strict";
const $ = (s) => document.querySelector(s);
const SIZE = 4;
const THEMES = [
  { id: "chai", name: "Chai" },
  { id: "mint", name: "Mint" },
  { id: "raat", name: "Raat" },
];
const LADDER = [2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048];

let tiles = [];          // {id,v,r,c,spawn,merged}
let nextId = 1;
let score = 0, moves = 0, merges = 0, seconds = 0;
let best = 0, won = false, keepGoing = false, over = false;
let history = [];        // undo snapshots
let locked = false;
let soundOn = false;
let stats = { games: 0, merges: 0, biggest: 0 };
const tileEls = new Map();

const els = {
  board: $("#board"), cells: $("#cells"), tiles: $("#tiles"),
  score: $("#score"), best: $("#best"), moves: $("#moves"), time: $("#time"),
  scorePop: $("#scorePop"), undo: $("#undoBtn"), overlay: $("#overlay"),
  overlayEmoji: $("#overlayEmoji"), overlayTitle: $("#overlayTitle"),
  overlayText: $("#overlayText"), keep: $("#keepBtn"),
  goalFill: $("#goalFill"), goalLabel: $("#goalLabel"), goalWrap: $("#goalBarWrap"),
  ladder: $("#ladder"), statsLine: $("#statsLine"), toast: $("#toast"),
  live: $("#live"), themeName: $("#themeName"), sound: $("#soundBtn"),
};

/* ---------- storage ---------- */
function save() {
  try {
    localStorage.setItem("joddost-state", JSON.stringify({
      tiles: tiles.map(({ id, v, r, c }) => ({ id, v, r, c })),
      nextId, score, moves, merges, seconds, won, keepGoing, over,
    }));
    localStorage.setItem("joddost-best", String(best));
    localStorage.setItem("joddost-stats", JSON.stringify(stats));
  } catch (e) { /* private mode: game still works */ }
}
function load() {
  try {
    best = parseInt(localStorage.getItem("joddost-best") || "0", 10) || 0;
    const st = JSON.parse(localStorage.getItem("joddost-stats") || "null");
    if (st) stats = { games: st.games | 0, merges: st.merges | 0, biggest: st.biggest | 0 };
    const theme = localStorage.getItem("joddost-theme");
    if (THEMES.some((t) => t.id === theme)) applyTheme(theme, false);
    soundOn = localStorage.getItem("joddost-sound") === "1";
    const s = JSON.parse(localStorage.getItem("joddost-state") || "null");
    if (s && Array.isArray(s.tiles) && s.tiles.length && !s.over) {
      tiles = s.tiles; nextId = s.nextId || tiles.length + 1;
      score = s.score | 0; moves = s.moves | 0; merges = s.merges | 0;
      seconds = s.seconds | 0; won = !!s.won; keepGoing = !!s.keepGoing;
      return true;
    }
  } catch (e) { /* fresh start */ }
  return false;
}

/* ---------- helpers ---------- */
const fmt = (n) => n.toLocaleString("en-IN");
const fmtTime = (s) => Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
const biggestTile = () => tiles.reduce((m, t) => Math.max(m, t.v), 0);
let toastTimer = null;
function toast(msg) {
  els.toast.textContent = msg;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { els.toast.hidden = true; }, 2600);
}
function announce(msg) { els.live.textContent = msg; }

/* tiny WebAudio blips, only after user turns sound on */
let audioCtx = null;
function blip(freq, dur) {
  if (!soundOn) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = "sine"; o.frequency.value = freq;
    g.gain.setValueAtTime(0.12, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
    o.connect(g).connect(audioCtx.destination);
    o.start(); o.stop(audioCtx.currentTime + dur);
  } catch (e) { /* no audio, no problem */ }
}

/* ---------- rendering ---------- */
function tileClass(v) {
  const d = String(v).length;
  return "tile d" + Math.min(d, 5) + " " + (v <= 2048 ? "v" + v : "vbig");
}
function render() {
  const seen = new Set();
  for (const t of tiles) {
    seen.add(t.id);
    let el = tileEls.get(t.id);
    if (!el) {
      el = document.createElement("div");
      el.innerHTML = '<div class="tile-inner"></div>';
      tileEls.set(t.id, el);
      els.tiles.appendChild(el);
    }
    el.className = tileClass(t.v) + (t.spawn ? " spawn" : "") + (t.merged ? " merged" : "");
    el.style.setProperty("--r", t.r);
    el.style.setProperty("--c", t.c);
    el.firstChild.textContent = t.v;
  }
  for (const [id, el] of tileEls) {
    if (!seen.has(id)) { el.remove(); tileEls.delete(id); }
  }
  els.score.textContent = fmt(score);
  els.best.textContent = fmt(Math.max(best, score));
  els.moves.textContent = fmt(moves);
  els.time.textContent = fmtTime(seconds);
  els.undo.disabled = history.length === 0 || locked;
  const big = biggestTile() || 2;
  const pct = Math.min(100, Math.round((Math.log2(big) / 11) * 100));
  els.goalFill.style.width = pct + "%";
  els.goalWrap.setAttribute("aria-valuenow", String(pct));
  els.goalLabel.textContent = big >= 2048
    ? "2048 ban gaya — ab " + fmt(big) + " tak! 🏆"
    : "Sabse bada tile: " + fmt(big);
  [...els.ladder.children].forEach((chip, i) => {
    chip.className = LADDER[i] < big ? "done" : LADDER[i] === big ? "current" : "";
  });
  els.statsLine.textContent =
    "Abhi tak " + fmt(stats.games) + " games · " + fmt(stats.merges) +
    " merges · sabse bada tile kabhi: " + (stats.biggest ? fmt(stats.biggest) : "—");
}

/* ---------- game logic ---------- */
function emptyCells() {
  const taken = new Set(tiles.map((t) => t.r * SIZE + t.c));
  const out = [];
  for (let i = 0; i < SIZE * SIZE; i++) if (!taken.has(i)) out.push(i);
  return out;
}
function spawnTile() {
  const empty = emptyCells();
  if (!empty.length) return null;
  const idx = empty[Math.floor(Math.random() * empty.length)];
  const t = { id: nextId++, v: Math.random() < 0.9 ? 2 : 4, r: (idx / SIZE) | 0, c: idx % SIZE, spawn: true };
  tiles.push(t);
  return t;
}
function snapshot() {
  return JSON.stringify({ tiles: tiles.map(({ id, v, r, c }) => ({ id, v, r, c })), nextId, score, moves, merges, seconds, won, keepGoing });
}
function canMove() {
  if (emptyCells().length) return true;
  const grid = {};
  tiles.forEach((t) => { grid[t.r + "," + t.c] = t.v; });
  return tiles.some((t) =>
    grid[t.r + "," + (t.c + 1)] === t.v || grid[(t.r + 1) + "," + t.c] === t.v);
}

function move(dir) {
  if (locked || over) return;
  if (won && !keepGoing) return;
  const vec = { up: [-1, 0], down: [1, 0], left: [0, -1], right: [0, 1] }[dir];
  if (!vec) return;
  const before = snapshot();

  // Build lines from the leading edge.
  const lines = [];
  for (let i = 0; i < SIZE; i++) {
    const line = [];
    for (let j = 0; j < SIZE; j++) {
      const r = vec[0] === 1 ? SIZE - 1 - j : vec[0] === -1 ? j : i;
      const c = vec[1] === 1 ? SIZE - 1 - j : vec[1] === -1 ? j : i;
      line.push([r, c]);
    }
    lines.push(line);
  }
  const at = (r, c) => tiles.find((t) => t.r === r && t.c === c && !t.gone);

  let changed = false, gained = 0, mergeCount = 0;
  const merging = []; // {a, b, v, r, c}
  for (const line of lines) {
    const inLine = line.map(([r, c]) => at(r, c)).filter(Boolean);
    let pos = 0;
    for (let k = 0; k < inLine.length; k++) {
      const t = inLine[k];
      const [tr, tc] = line[pos];
      const next = inLine[k + 1];
      if (next && next.v === t.v) {
        // both slide to the target, then become one doubled tile
        if (t.r !== tr || t.c !== tc || next.r !== tr || next.c !== tc) changed = true;
        t.r = tr; t.c = tc; next.r = tr; next.c = tc;
        t.gone = true; next.gone = true;
        merging.push({ a: t, b: next, v: t.v * 2, r: tr, c: tc });
        gained += t.v * 2; mergeCount++;
        k++; pos++;
      } else {
        if (t.r !== tr || t.c !== tc) changed = true;
        t.r = tr; t.c = tc;
        pos++;
      }
    }
  }
  if (!changed) { blip(140, 0.08); return; }

  history.push(before);
  if (history.length > 30) history.shift();
  locked = true;
  tiles.forEach((t) => { t.spawn = false; t.merged = false; });
  render();

  setTimeout(() => {
    tiles = tiles.filter((t) => !t.gone);
    for (const m of merging) {
      tiles.push({ id: nextId++, v: m.v, r: m.r, c: m.c, merged: true });
      if (m.v > stats.biggest) stats.biggest = m.v;
    }
    score += gained; merges += mergeCount; stats.merges += mergeCount;
    moves++;
    if (score > best) best = score;
    spawnTile();
    locked = false;
    if (gained > 0) {
      els.scorePop.textContent = "+" + fmt(gained);
      els.scorePop.classList.remove("show");
      void els.scorePop.offsetWidth;
      els.scorePop.classList.add("show");
      blip(420 + Math.min(mergeCount, 4) * 90, 0.14);
    } else {
      blip(300, 0.07);
    }
    render();
    announce("Score " + fmt(score) + ", sabse bada tile " + fmt(biggestTile()));
    checkEnd();
    save();
  }, 165);
}

function checkEnd() {
  if (!won && biggestTile() >= 2048) {
    won = true;
    showOverlay("🏆", "2048 ban gaya!",
      "Score " + fmt(score) + " · " + fmt(moves) + " moves · " + fmtTime(seconds) +
      ". Aage 4096 ka try karna hai?", true);
    blip(660, 0.25); setTimeout(() => blip(880, 0.3), 160);
    return;
  }
  if (!canMove()) {
    over = true;
    showOverlay("🧱", "Board bhar gaya!",
      "Final score " + fmt(score) + " · sabse bada tile " + fmt(biggestTile()) +
      " · " + fmt(moves) + " moves. Ek aur try?", false);
    blip(200, 0.3);
  }
}
function showOverlay(emoji, title, text, canKeep) {
  els.overlayEmoji.textContent = emoji;
  els.overlayTitle.textContent = title;
  els.overlayText.textContent = text;
  els.keep.hidden = !canKeep;
  els.overlay.hidden = false;
  (canKeep ? els.keep : $("#overlayNewBtn")).focus();
}

function newGame(countIt) {
  tiles = []; tileEls.forEach((el) => el.remove()); tileEls.clear();
  score = 0; moves = 0; merges = 0; seconds = 0;
  won = false; keepGoing = false; over = false; history = []; locked = false;
  els.overlay.hidden = true;
  spawnTile(); spawnTile();
  if (countIt) stats.games++;
  render(); save();
  announce("Naya game shuru. Do tiles board par hain.");
}
function undo() {
  if (locked || !history.length) return;
  const s = JSON.parse(history.pop());
  tiles = s.tiles; nextId = s.nextId; score = s.score; moves = s.moves;
  merges = s.merges; seconds = s.seconds; won = s.won; keepGoing = s.keepGoing;
  over = false; els.overlay.hidden = true;
  render(); save();
  toast("Ek move peeche ↩");
}

/* ---------- theme & sound ---------- */
function applyTheme(id, persist) {
  document.documentElement.dataset.theme = id;
  els.themeName.textContent = THEMES.find((t) => t.id === id).name;
  if (persist) { try { localStorage.setItem("joddost-theme", id); } catch (e) {} }
}
function applySound() {
  els.sound.textContent = soundOn ? "🔊" : "🔇";
  els.sound.setAttribute("aria-pressed", String(soundOn));
  els.sound.setAttribute("aria-label", soundOn ? "Sound band karo" : "Sound on karo");
}

/* ---------- events ---------- */
document.addEventListener("keydown", (e) => {
  const map = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right",
    w: "up", s: "down", a: "left", d: "right", W: "up", S: "down", A: "left", D: "right" };
  if (map[e.key] && !e.metaKey && !e.ctrlKey && !e.altKey) {
    e.preventDefault(); move(map[e.key]);
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
    e.preventDefault(); undo();
  }
});
let touchStart = null;
els.board.addEventListener("touchstart", (e) => {
  touchStart = { x: e.touches[0].clientX, y: e.touches[0].clientY };
}, { passive: true });
els.board.addEventListener("touchmove", (e) => e.preventDefault(), { passive: false });
els.board.addEventListener("touchend", (e) => {
  if (!touchStart) return;
  const dx = e.changedTouches[0].clientX - touchStart.x;
  const dy = e.changedTouches[0].clientY - touchStart.y;
  touchStart = null;
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
  move(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : (dy > 0 ? "down" : "up"));
}, { passive: true });

document.querySelectorAll(".dpad button").forEach((b) =>
  b.addEventListener("click", () => move(b.dataset.dir)));
$("#newBtn").addEventListener("click", () => { newGame(true); toast("Naya game — all the best! 🍀"); });
$("#overlayNewBtn").addEventListener("click", () => newGame(true));
els.keep.addEventListener("click", () => {
  keepGoing = true; els.overlay.hidden = true; save();
  toast("Chalo, 4096 ka target! 🔥");
});
els.undo.addEventListener("click", undo);
$("#themeBtn").addEventListener("click", () => {
  const cur = THEMES.findIndex((t) => t.id === document.documentElement.dataset.theme);
  applyTheme(THEMES[(cur + 1) % THEMES.length].id, true);
});
els.sound.addEventListener("click", () => {
  soundOn = !soundOn; applySound();
  try { localStorage.setItem("joddost-sound", soundOn ? "1" : "0"); } catch (e) {}
  if (soundOn) blip(520, 0.12);
});
$("#shareBtn").addEventListener("click", async () => {
  const text = "🧩 TileMerge 2048 2048 — Score " + fmt(score) + " · sabse bada tile " +
    fmt(biggestTile() || 2) + " · " + fmt(moves) + " moves · " + fmtTime(seconds) +
    "\nKhel ke dikhao: https://siddhesh3586.github.io/2048-game/";
  try {
    await navigator.clipboard.writeText(text);
    toast("Result copy ho gaya — kahin bhi paste karo 📋");
  } catch (e) {
    toast(text);
  }
});
$("#resetStatsBtn").addEventListener("click", () => {
  stats = { games: 0, merges: 0, biggest: 0 }; best = score;
  render(); save(); toast("Stats saaf ho gaye 🧹");
});

setInterval(() => {
  if (!over && !(won && !keepGoing) && !document.hidden && moves > 0) {
    seconds++; els.time.textContent = fmtTime(seconds);
  }
}, 1000);

/* ---------- init ---------- */
for (let i = 0; i < SIZE * SIZE; i++) {
  const c = document.createElement("div");
  c.className = "cell"; els.cells.appendChild(c);
}
LADDER.forEach((v) => {
  const chip = document.createElement("i");
  chip.textContent = fmt(v); els.ladder.appendChild(chip);
});
const resumed = load();
applySound();
if (resumed) { render(); toast("Purana game wahin se shuru jahan chhoda tha ↩"); }
else newGame(false);
