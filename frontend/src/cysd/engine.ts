/**
 * 成語數獨的盤面邏輯：不碰 DOM，React 用 useReducer 接上 reducer()。
 *
 * 規則（和 NTTU-2026-3D-Game 範本相同）：
 * - 每個成語有 row、col（第一個字的位置）和 dir。四個字攤到格子上，兩個成語交叉的那一格同時屬於兩個成語。
 * - 出題：主角成語一個字都不給；交叉的那一格也不給（要靠兩個成語一起推出來）。
 *   每個交叉成語「只屬於自己的格子」裡隨機給 givens 個字，但至少留一格空白。
 * - 字盤＝所有空格的正確字＋挑戰關的干擾字，順序打亂。每個字只能用一次。
 * - 一個成語的四格填滿時馬上判斷對錯：對了就鎖住、打開答案卡；全部答對就通關。
 *
 * 為什麼狀態要整包不可變：React 的 useReducer 靠物件換新來重畫，而且 StrictMode 會把 reducer 呼叫兩次，
 * 直接改舊物件會讓第二次呼叫看到已經改過的狀態。
 */
import type { Dir, Level } from "./types";

export interface Cell {
  key: string;
  r: number;
  c: number;
  ch: string;
  /** 這一格的注音：第一個經過這一格的成語的讀音 */
  zy: string;
  /** 每個成語在這一格的讀音。交叉格兩個成語的讀音可能不同（例如「車」念ㄐㄩ和ㄔㄜ），畫面依正在填的成語顯示 */
  zyBy: Record<number, string>;
  /** 這一格屬於哪幾個成語（level.words 的索引） */
  words: number[];
  /** 哪個成語從這一格開始，用來在格子左上角標號碼 */
  start: number | null;
}

export interface Model {
  cells: Record<string, Cell>;
  /** 每個成語的四個格子，依字的順序 */
  wordCells: string[][];
  /** 所有格子，由上而下、由左而右 */
  order: string[];
}

export interface Tile {
  ch: string;
  zy: string;
}

export type GameEvent =
  | { kind: "start" }
  | { kind: "placed" }
  | { kind: "erased" }
  | { kind: "word-solved"; word: number }
  | { kind: "word-wrong"; word: number }
  | { kind: "level-solved" }
  | { kind: "checked"; wrong: number }
  | { kind: "reset" }
  | { kind: "nothing-to-fill" };

export interface GameState {
  level: Level;
  model: Model;
  given: Record<string, true>;
  tiles: Tile[];
  /** 每張字卡放在哪一格；null 是還在字盤上 */
  tileAt: (string | null)[];
  /** 每一格放的是哪一張字卡 */
  values: Record<string, number>;
  solvedWords: boolean[];
  selected: string | null;
  dir: Dir;
  wrong: Record<string, true>;
  hinted: Record<string, true>;
  hints: number;
  solved: boolean;
  /** 剛剛在這次遊玩中通關（不是重新打開已經解開的關卡） */
  justSolved: boolean;
  /** 右邊答案卡顯示哪一個成語；null 是還沒答對任何成語 */
  opened: number | null;
  /** 上一個動作的結果，畫面用它決定狀態列的文字 */
  event: GameEvent;
}

export type Action =
  | { type: "select"; key: string; preferDir: Dir | null }
  | { type: "focus-word"; word: number }
  | { type: "move"; dr: number; dc: number; dir: Dir }
  | { type: "toggle-dir" }
  | { type: "place"; tile: number }
  | { type: "place-nth"; n: number }
  | { type: "erase" }
  | { type: "fill" }
  | { type: "check" }
  | { type: "reset" }
  | { type: "open"; word: number };

export const keyOf = (r: number, c: number) => `${r},${c}`;

export function buildModel(level: Level): Model {
  const cells: Record<string, Cell> = {};
  const wordCells: string[][] = [];
  level.words.forEach((w, wi) => {
    const keys: string[] = [];
    [...w.idiom].forEach((ch, k) => {
      const r = w.row + (w.dir === "down" ? k : 0);
      const c = w.col + (w.dir === "across" ? k : 0);
      const key = keyOf(r, c);
      const cell = cells[key] ?? (cells[key] = { key, r, c, ch, zy: w.zhuyin[k] ?? "", zyBy: {}, words: [], start: null });
      cell.words.push(wi);
      cell.zyBy[wi] = w.zhuyin[k] ?? "";
      if (k === 0 && cell.start === null) cell.start = wi;
      keys.push(key);
    });
    wordCells.push(keys);
  });
  const order = Object.keys(cells).sort((a, b) => cells[a].r - cells[b].r || cells[a].c - cells[b].c);
  return { cells, wordCells, order };
}

/** 固定種子的亂數：同一關、同一個「換盤面」次數，每次出的題目都一樣。 */
export function mulberry32(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(list: T[], rnd: () => number): T[] {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

export function seedFor(levelId: string, variant: number): number {
  let h = 0x811c9dc5;
  for (const ch of levelId) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193);
  return (h ^ Math.imul(variant + 1, 104729)) >>> 0;
}

export function makePuzzle(level: Level, model: Model, seed: number): { given: Record<string, true>; tiles: Tile[] } {
  const rnd = mulberry32(seed);
  const given: Record<string, true> = {};
  level.words.forEach((w, wi) => {
    if (w.role === "main") return;
    const own = model.wordCells[wi].filter((k) => model.cells[k].words.length === 1);
    const n = Math.min(level.givens, own.length - 1);
    shuffle(own.slice(), rnd)
      .slice(0, Math.max(0, n))
      .forEach((k) => (given[k] = true));
  });
  const tiles: Tile[] = model.order.filter((k) => !given[k]).map((k) => ({ ch: model.cells[k].ch, zy: model.cells[k].zy }));
  level.decoys.forEach((d) => tiles.push({ ch: d.ch, zy: d.zhuyin }));
  return { given, tiles: shuffle(tiles, rnd) };
}

// ---------------------------------------------------------------- 查詢

export const charAt = (s: GameState, k: string): string => {
  if (s.given[k]) return s.model.cells[k].ch;
  const v = s.values[k];
  return v === undefined ? "" : s.tiles[v].ch;
};
export const isEmpty = (s: GameState, k: string) => !s.given[k] && s.values[k] === undefined;
export const isLocked = (s: GameState, k: string) => !!s.given[k] || s.model.cells[k].words.some((wi) => s.solvedWords[wi]);
export const emptyCount = (s: GameState) => s.model.order.filter((k) => isEmpty(s, k)).length;
export const leftWords = (s: GameState) => s.solvedWords.filter((x) => !x).length;

export function wordIn(s: GameState, k: string, dir: Dir): number | null {
  const hit = s.model.cells[k].words.filter((wi) => s.level.words[wi].dir === dir);
  return hit.length ? hit[0] : null;
}

/** 目前選的格子、目前的方向，對應到哪一個成語 */
export function activeWord(s: GameState): number | null {
  if (s.solved || s.selected === null) return null;
  const wi = wordIn(s, s.selected, s.dir);
  return wi === null ? s.model.cells[s.selected].words[0] : wi;
}

function firstOpenCell(s: GameState, wi: number | null): string | null {
  const keys = wi === null ? s.model.order : s.model.wordCells[wi];
  return keys.find((k) => isEmpty(s, k)) ?? null;
}

// ---------------------------------------------------------------- 狀態變化（都回傳新的物件）

/** 選格子：同一格再點一次，如果它是交叉的那一格，就在「橫、直」之間切換 */
function select(s: GameState, k: string, preferDir: Dir | null): GameState {
  const cell = s.model.cells[k];
  if (!cell) return s;
  let dir: Dir;
  if (s.selected === k && preferDir === null && cell.words.length > 1) {
    dir = s.dir === "across" ? "down" : "across";
  } else {
    const want = preferDir ?? s.dir;
    dir = wordIn(s, k, want) !== null ? want : s.level.words[cell.words[0]].dir;
  }
  return { ...s, selected: k, dir };
}

function release(s: GameState, k: string): GameState {
  const v = s.values[k];
  if (v === undefined) return s;
  const values = { ...s.values };
  delete values[k];
  const tileAt = s.tileAt.slice();
  tileAt[v] = null;
  return { ...s, values, tileAt };
}

function without(map: Record<string, true>, k: string): Record<string, true> {
  if (!map[k]) return map;
  const next = { ...map };
  delete next[k];
  return next;
}

function put(s: GameState, k: string, t: number, hinted: boolean): GameState {
  let next = release(s, k);
  const tileAt = next.tileAt.slice();
  tileAt[t] = k;
  next = {
    ...next,
    tileAt,
    values: { ...next.values, [k]: t },
    wrong: without(next.wrong, k),
    hinted: hinted ? { ...next.hinted, [k]: true } : without(next.hinted, k),
  };
  return afterChange(next, k);
}

/** 每填一個字，就檢查這一格所屬的成語是不是填滿了、對不對 */
function afterChange(s: GameState, k: string): GameState {
  const newly: number[] = [];
  let badWord: number | null = null;
  const solvedWords = s.solvedWords.slice();
  for (const wi of s.model.cells[k].words) {
    if (solvedWords[wi]) continue;
    const keys = s.model.wordCells[wi];
    if (keys.some((key) => isEmpty(s, key))) continue;
    if (keys.every((key) => charAt(s, key) === s.model.cells[key].ch)) {
      solvedWords[wi] = true;
      newly.push(wi);
    } else {
      badWord = wi;
    }
  }
  let next: GameState = { ...s, solvedWords };
  if (newly.length) {
    const wi = newly[newly.length - 1];
    if (solvedWords.every(Boolean)) {
      return { ...next, solved: true, justSolved: true, opened: 0, selected: null, event: { kind: "level-solved" } };
    }
    const target = firstOpenCell(next, null);
    if (target) next = select(next, target, next.dir);
    return { ...next, opened: wi, event: { kind: "word-solved", word: wi } };
  }
  if (badWord !== null) return { ...next, event: { kind: "word-wrong", word: badWord } }; // 填錯的成語先停在原地，方便改
  // 往下一個空格：先找同一個成語「這一格後面」的空格，找不到再回頭找前面的，最後找整個盤面
  const aw = activeWord(next);
  const keys = aw === null ? [] : next.model.wordCells[aw];
  const at = keys.indexOf(k);
  const target =
    keys
      .slice(at + 1)
      .concat(keys.slice(0, Math.max(0, at)))
      .find((key) => isEmpty(next, key)) ?? firstOpenCell(next, null);
  if (target) next = select(next, target, next.dir);
  return { ...next, event: { kind: "placed" } };
}

export function initGame(level: Level, seed: number, alreadySolved: boolean): GameState {
  const model = buildModel(level);
  const { given, tiles } = makePuzzle(level, model, seed);
  let s: GameState = {
    level,
    model,
    given,
    tiles,
    tileAt: tiles.map(() => null),
    values: {},
    solvedWords: level.words.map(() => false),
    selected: null,
    dir: "across",
    wrong: {},
    hinted: {},
    hints: 0,
    solved: false,
    justSolved: false,
    opened: null,
    event: { kind: "start" },
  };
  if (alreadySolved) {
    // 已經解開過：把答案直接擺上去
    const tileAt = s.tileAt.slice();
    const values: Record<string, number> = {};
    for (const k of model.order) {
      if (given[k]) continue;
      const t = tiles.findIndex((tile, i) => tileAt[i] === null && tile.ch === model.cells[k].ch);
      if (t >= 0) {
        tileAt[t] = k;
        values[k] = t;
      }
    }
    return { ...s, tileAt, values, solvedWords: level.words.map(() => true), solved: true, opened: 0 };
  }
  const first = firstOpenCell(s, 0) ?? model.order[0];
  s = select(s, first, "across");
  return s;
}

function moveFrom(s: GameState, k: string, dr: number, dc: number): string {
  const cell = s.model.cells[k];
  const span = Math.max(s.level.rows, s.level.cols);
  for (let step = 1; step <= span; step++) {
    const next = keyOf(cell.r + dr * step, cell.c + dc * step);
    if (s.model.cells[next]) return next;
  }
  return k;
}

export function reducer(s: GameState, a: Action): GameState {
  if (a.type === "open") return { ...s, opened: a.word, justSolved: false };
  if (s.solved) return s;
  switch (a.type) {
    case "select":
      return select(s, a.key, a.preferDir);
    case "focus-word": {
      const target = firstOpenCell(s, a.word) ?? s.model.wordCells[a.word][0];
      return select(s, target, s.level.words[a.word].dir);
    }
    case "move":
      return s.selected === null ? s : select(s, moveFrom(s, s.selected, a.dr, a.dc), a.dir);
    case "toggle-dir":
      return s.selected === null ? s : select(s, s.selected, null);
    case "place": {
      const k = s.selected;
      if (k === null || isLocked(s, k) || !s.tiles[a.tile] || s.tileAt[a.tile] !== null) return s;
      return put(s, k, a.tile, false);
    }
    case "place-nth": {
      // 鍵盤數字鍵：第 n 張還在字盤上的字卡
      let seen = -1;
      const t = s.tiles.findIndex((_, i) => s.tileAt[i] === null && ++seen === a.n);
      return t < 0 ? s : reducer(s, { type: "place", tile: t });
    }
    case "erase": {
      const k = s.selected;
      if (k === null || isLocked(s, k)) return s;
      const next = release(s, k);
      return { ...next, wrong: without(next.wrong, k), hinted: without(next.hinted, k), event: { kind: "erased" } };
    }
    case "fill": {
      // 填一格：優先填選到的格子，其次是目前這個成語，最後是整個盤面裡第一個空的或錯的格子
      const needs = (k: string) => !isLocked(s, k) && charAt(s, k) !== s.model.cells[k].ch;
      const aw = activeWord(s);
      const pick =
        (s.selected !== null && needs(s.selected) ? s.selected : null) ??
        (aw !== null ? s.model.wordCells[aw].find(needs) : undefined) ??
        s.model.order.find(needs) ??
        null;
      if (pick === null) return { ...s, event: { kind: "nothing-to-fill" } };
      const want = s.model.cells[pick].ch;
      let next = s;
      let t = s.tiles.findIndex((tile, i) => s.tileAt[i] === null && tile.ch === want);
      if (t < 0) {
        // 正確的字被放在別的錯誤格子裡：先拿回來
        t = s.tiles.findIndex((tile, i) => {
          const at = s.tileAt[i];
          return tile.ch === want && at !== null && charAt(s, at) !== s.model.cells[at].ch;
        });
        if (t < 0) return s;
        next = release(next, s.tileAt[t]!);
      }
      next = select({ ...next, hints: next.hints + 1 }, pick, next.dir);
      return put(next, pick, t, true);
    }
    case "check": {
      const wrong: Record<string, true> = {};
      for (const k of s.model.order) {
        if (!isEmpty(s, k) && !isLocked(s, k) && charAt(s, k) !== s.model.cells[k].ch) wrong[k] = true;
      }
      return { ...s, wrong, event: { kind: "checked", wrong: Object.keys(wrong).length } };
    }
    case "reset": {
      const next: GameState = {
        ...s,
        tileAt: s.tiles.map(() => null),
        values: {},
        solvedWords: s.level.words.map(() => false),
        wrong: {},
        hinted: {},
        opened: null,
        event: { kind: "reset" },
      };
      return select(next, firstOpenCell(next, 0) ?? next.model.order[0], "across");
    }
  }
}
