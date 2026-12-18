/**
 * 成語數獨的進度：只存在這台裝置的 localStorage（key `cysd-v2`），不需要登入、不送到伺服器。
 *
 * 關卡編號是「區-三位數」（low-001），由 scripts/build_cysd.py 依順序產生、中間不會跳號，
 * 所以只看 solved 的 key 就知道哪幾關過了，不用先下載全部的關卡檔（全區有 23 個檔）。
 *
 * 關卡照順序打開（Matt 2026-12-19：要「按部就班」）：過了的關卡和「第一個還沒過的關卡」可以玩，
 * 後面的先鎖住。要改成全部開放，只要改 isUnlocked()。網址 ?band=&level= 不受這個限制（給老師分享）。
 */
import type { BandId } from "./types";

export const STORE = "cysd-v2"; // v1 的關卡編號是 low-01，關卡改成自動分組後編號不同，不沿用

export interface SolvedRecord {
  /** 這一關用了幾次「填一格」 */
  hints: number;
  at: string;
}

export interface Saved {
  /** 上次玩的區 */
  band: BandId;
  /** 每個區上次打開第幾關（從 0 開始，跨頁連續編號）；關卡地圖預設翻到這一關所在的那一章 */
  current: Record<BandId, number>;
  solved: Record<string, SolvedRecord>;
  /** 每一關按了幾次「換一個盤面」 */
  variants: Record<string, number>;
  zhuyin: Partial<Record<BandId, boolean>>;
}

export const EMPTY: Saved = {
  band: "low",
  current: { low: 0, mid: 0, high: 0, all: 0 },
  solved: {},
  variants: {},
  zhuyin: {},
};

export function loadSaved(): Saved {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE) || "{}");
    return { ...EMPTY, ...raw, current: { ...EMPTY.current, ...(raw.current || {}) } };
  } catch {
    return EMPTY; // 壞掉的紀錄就重新開始
  }
}

export function persist(saved: Saved) {
  try {
    localStorage.setItem(STORE, JSON.stringify(saved));
  } catch {
    /* 無痕模式存不了：不記進度也能玩 */
  }
}

/** 第 i 關（從 0 開始）的編號，例如 levelId("low", 0) === "low-001" */
export const levelId = (band: BandId, i: number) => `${band}-${String(i + 1).padStart(3, "0")}`;

export const isSolved = (saved: Saved, band: BandId, i: number) => !!saved.solved[levelId(band, i)];

export function solvedCount(saved: Saved, band: BandId): number {
  return Object.keys(saved.solved).filter((id) => id.startsWith(`${band}-`)).length;
}

/** 第一個還沒過的關卡；全部過了就回傳 levels（等於關卡數） */
export function firstUnsolved(saved: Saved, band: BandId, levels: number): number {
  for (let i = 0; i < levels; i++) if (!isSolved(saved, band, i)) return i;
  return levels;
}

/** 從年級頁進來時要開哪一關：第一個還沒過的；全部過了就從第 1 關再玩 */
export function startLevel(saved: Saved, band: BandId, levels: number): number {
  const i = firstUnsolved(saved, band, levels);
  return i >= levels ? 0 : i;
}

export function isUnlocked(saved: Saved, band: BandId, i: number, levels: number): boolean {
  return i <= firstUnsolved(saved, band, levels) || isSolved(saved, band, i);
}

/** 通關評等：梅花朵數。沒用「填一格」三朵，用 1～2 次兩朵，3 次以上一朵 */
export function blossoms(hints: number): 1 | 2 | 3 {
  if (hints <= 0) return 3;
  return hints <= 2 ? 2 : 1;
}
