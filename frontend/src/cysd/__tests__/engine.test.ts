// src/cysd/__tests__/engine.test.ts
import { describe, it, expect } from "vitest";
import { buildModel, charAt, initGame, makePuzzle, reducer, seedFor, type GameState } from "../engine";
import type { Level, Word } from "../types";

function word(o: Pick<Word, "idiom" | "role" | "row" | "col" | "dir" | "zhuyin">): Word {
  return {
    id: o.idiom,
    explain: "",
    clue: "",
    example: "",
    narration: "",
    moe: { definition: "", meanings: [], source: "", examples: [], synonyms: [], antonyms: [] },
    ...o,
  };
}

/**
 * build_cysd.py 排出來的 mid-01：
 *   ．．迫
 *   自強不息
 *   ．．及
 *   守株待兔   ← 主角成語（．是沒有格子的位置）
 */
function level(givens = 2, decoys: Level["decoys"] = []): Level {
  return {
    id: "mid-01",
    tier: "入門",
    givens,
    decoys,
    rows: 4,
    cols: 4,
    words: [
      word({ idiom: "守株待兔", role: "main", row: 3, col: 0, dir: "across", zhuyin: ["ㄕㄡˇ", "ㄓㄨ", "ㄉㄞˋ", "ㄊㄨˋ"] }),
      word({ idiom: "迫不及待", role: "cross", row: 0, col: 2, dir: "down", zhuyin: ["ㄆㄛˋ", "ㄅㄨˋ", "ㄐㄧˊ", "ㄉㄞˋ"] }),
      word({ idiom: "自強不息", role: "cross", row: 1, col: 0, dir: "across", zhuyin: ["ㄗˋ", "ㄑㄧㄤˊ", "ㄅㄨˋ", "ㄒㄧˊ"] }),
    ],
  };
}

/** 把每個空格的正確字一格一格填上去 */
function solveAll(s: GameState): { state: GameState; events: string[] } {
  const events: string[] = [];
  for (const k of s.model.order) {
    if (s.given[k] || s.values[k] !== undefined) continue;
    s = reducer(s, { type: "select", key: k, preferDir: null });
    const t = s.tiles.findIndex((tile, i) => s.tileAt[i] === null && tile.ch === s.model.cells[k].ch);
    s = reducer(s, { type: "place", tile: t });
    events.push(s.event.kind);
  }
  return { state: s, events };
}

describe("buildModel", () => {
  it("交叉的格子同時屬於兩個成語", () => {
    const m = buildModel(level());
    expect(m.order).toHaveLength(10); // 4 + 4 + 4 − 2 個交叉格
    expect(m.cells["3,2"]).toMatchObject({ ch: "待", words: [0, 1] });
    expect(m.cells["1,2"]).toMatchObject({ ch: "不", words: [1, 2], zy: "ㄅㄨˋ" });
    expect(m.wordCells[1]).toEqual(["0,2", "1,2", "2,2", "3,2"]);
  });
});

describe("makePuzzle", () => {
  it("主角成語和交叉格不給字，交叉成語至少留一格空白", () => {
    for (let variant = 0; variant < 20; variant++) {
      const lv = level();
      const m = buildModel(lv);
      const { given, tiles } = makePuzzle(lv, m, seedFor(lv.id, variant));
      for (const k of m.wordCells[0]) expect(given[k]).toBeUndefined();
      expect(given["1,2"]).toBeUndefined();
      expect(given["3,2"]).toBeUndefined();
      // 迫不及待有兩格和別人交叉，只剩兩格屬於自己 → 最多給 1 個字；自強不息只有一格交叉 → 給 2 個字
      expect(m.wordCells[1].filter((k) => given[k])).toHaveLength(1);
      expect(m.wordCells[2].filter((k) => given[k])).toHaveLength(2);
      // 字盤剛好是所有空格的正確字
      const blanks = m.order.filter((k) => !given[k]).map((k) => m.cells[k].ch).sort();
      expect(tiles.map((t) => t.ch).sort()).toEqual(blanks);
    }
  });

  it("同一個種子出同一個題目；干擾字會加進字盤", () => {
    const lv = level(1, [{ ch: "人", zhuyin: "ㄖㄣˊ" }]);
    const m = buildModel(lv);
    const a = makePuzzle(lv, m, 42);
    const b = makePuzzle(lv, m, 42);
    expect(a).toEqual(b);
    expect(a.tiles.some((t) => t.ch === "人" && t.zy === "ㄖㄣˊ")).toBe(true);
    expect(a.tiles).toHaveLength(10 - 2 + 1); // 兩個交叉成語各給 1 個字，加 1 個干擾字
  });
});

describe("reducer", () => {
  it("照順序填對，每個成語答對一次，最後通關", () => {
    const { state, events } = solveAll(initGame(level(), 7, false));
    expect(state.solved).toBe(true);
    expect(state.justSolved).toBe(true);
    expect(state.solvedWords).toEqual([true, true, true]);
    expect(events.filter((e) => e === "word-solved").length + 1).toBe(3); // 最後一個成語觸發 level-solved
    expect(events[events.length - 1]).toBe("level-solved");
  });

  it("填滿一個成語但有字錯，會停在原地並回報錯的是哪個成語；檢查會圈出錯的格子", () => {
    let s = initGame(level(), 7, false);
    // 主角成語四格都填，故意把「待」「兔」對調
    const keys = s.model.wordCells[0];
    const want = ["守", "株", "兔", "待"];
    keys.forEach((k, i) => {
      s = reducer(s, { type: "select", key: k, preferDir: "across" });
      const t = s.tiles.findIndex((tile, j) => s.tileAt[j] === null && tile.ch === want[i]);
      s = reducer(s, { type: "place", tile: t });
    });
    expect(s.event).toEqual({ kind: "word-wrong", word: 0 });
    expect(s.solvedWords[0]).toBe(false);
    s = reducer(s, { type: "check" });
    expect(s.event).toEqual({ kind: "checked", wrong: 2 });
    expect(Object.keys(s.wrong).sort()).toEqual(["3,2", "3,3"]);
  });

  it("填一格會把錯的字換掉，一直按到通關，並記下提示次數", () => {
    let s = initGame(level(), 3, false);
    // 先放一個錯的字
    s = reducer(s, { type: "select", key: "3,0", preferDir: "across" });
    const wrongTile = s.tiles.findIndex((t) => t.ch !== "守");
    s = reducer(s, { type: "place", tile: wrongTile });
    let guard = 0;
    while (!s.solved && guard++ < 20) s = reducer(s, { type: "fill" });
    expect(s.solved).toBe(true);
    expect(charAt(s, "3,0")).toBe("守");
    expect(s.hints).toBeGreaterThanOrEqual(7);
  });

  it("不會改到舊的狀態物件（StrictMode 會呼叫 reducer 兩次）", () => {
    const s0 = initGame(level(), 5, false);
    const snapshot = JSON.stringify(s0);
    const t = s0.tiles.findIndex((tile) => tile.ch === s0.model.cells[s0.selected!].ch);
    const s1 = reducer(s0, { type: "place", tile: t });
    expect(JSON.stringify(s0)).toBe(snapshot);
    expect(s1).not.toBe(s0);
    reducer(s1, { type: "erase" });
    reducer(s1, { type: "reset" });
    expect(JSON.stringify(s0)).toBe(snapshot);
  });

  it("點同一個交叉格兩次會切換橫直", () => {
    let s = initGame(level(), 5, false);
    s = reducer(s, { type: "select", key: "3,2", preferDir: null });
    const first = s.dir;
    s = reducer(s, { type: "select", key: "3,2", preferDir: null });
    expect(s.dir).not.toBe(first);
  });

  it("已經解開的關卡一打開就是完成的樣子", () => {
    const s = initGame(level(), 5, true);
    expect(s.solved).toBe(true);
    expect(s.justSolved).toBe(false);
    expect(s.model.order.every((k) => charAt(s, k) === s.model.cells[k].ch)).toBe(true);
  });
});

describe("4 個成語的關卡（自動分組時，排不進的成語會被加進某一關當第 4 個）", () => {
  /**
   * build_cysd.py 排出來的 all-001（6 列 × 4 欄）：
   *   火燒眉毛
   *   ．．飛．
   *   形形色色   ← 主角成語
   *   影．舞．
   *   不．．．
   *   離．．．
   */
  function fourWordLevel(): Level {
    return {
      id: "all-001",
      tier: "進階",
      givens: 1,
      decoys: [],
      rows: 6,
      cols: 4,
      words: [
        word({ idiom: "形形色色", role: "main", row: 2, col: 0, dir: "across", zhuyin: ["ㄒㄧㄥˊ", "ㄒㄧㄥˊ", "ㄙㄜˋ", "ㄙㄜˋ"] }),
        word({ idiom: "眉飛色舞", role: "cross", row: 0, col: 2, dir: "down", zhuyin: ["ㄇㄟˊ", "ㄈㄟ", "ㄙㄜˋ", "ㄨˇ"] }),
        word({ idiom: "火燒眉毛", role: "cross", row: 0, col: 0, dir: "across", zhuyin: ["ㄏㄨㄛˇ", "ㄕㄠ", "ㄇㄟˊ", "ㄇㄠˊ"] }),
        word({ idiom: "形影不離", role: "cross", row: 2, col: 0, dir: "down", zhuyin: ["ㄒㄧㄥˊ", "ㄧㄥˇ", "ㄅㄨˋ", "ㄌㄧˊ"] }),
      ],
    };
  }

  it("三個交叉格各屬於兩個成語，共 13 格", () => {
    const m = buildModel(fourWordLevel());
    expect(m.order).toHaveLength(16 - 3);
    expect(m.cells["0,2"].words.sort()).toEqual([1, 2]); // 眉
    expect(m.cells["2,2"].words.sort()).toEqual([0, 1]); // 色
    expect(m.cells["2,0"].words.sort()).toEqual([0, 3]); // 形
  });

  it("填完 4 個成語才通關", () => {
    const { state, events } = solveAll(initGame(fourWordLevel(), 11, false));
    expect(state.solvedWords).toEqual([true, true, true, true]);
    expect(events.filter((e) => e === "word-solved")).toHaveLength(3);
    expect(events[events.length - 1]).toBe("level-solved");
  });
});

describe("交叉格兩個成語讀音不同", () => {
  it("每個成語在交叉格的讀音分開記", () => {
    const lv: Level = {
      id: "all-x", tier: "進階", givens: 1, decoys: [], rows: 4, cols: 4,
      words: [
        word({ idiom: "杯水車薪", role: "main", row: 0, col: 0, dir: "across", zhuyin: ["ㄅㄟ", "ㄕㄨㄟˇ", "ㄐㄩ", "ㄒㄧㄣ"] }),
        word({ idiom: "車水馬龍", role: "cross", row: 0, col: 2, dir: "down", zhuyin: ["ㄔㄜ", "ㄕㄨㄟˇ", "ㄇㄚˇ", "ㄌㄨㄥˊ"] }),
      ],
    };
    const m = buildModel(lv);
    expect(m.cells["0,2"].zyBy).toEqual({ 0: "ㄐㄩ", 1: "ㄔㄜ" });
  });
});
