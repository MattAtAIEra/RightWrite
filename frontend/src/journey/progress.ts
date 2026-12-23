/**
 * 一冊課本的闖關進度：每一關的最好成績，以及改對過哪些字。
 *
 * 進度有兩個來源，都整理成同一個 Journey：
 *   - 開了個人化記錄、選了小朋友：每次打開都從 IndexedDB 裡那位小朋友的練習紀錄（sessions）重新算。
 *     紀錄本來就有「第幾課到第幾課」和每一題的結果，所以改版前練習過的課，地圖上直接是過關的，
 *     不用另外存一份、也不用升 DB_VERSION。
 *   - 沒開個人化記錄（預設）：存在這台裝置的 localStorage（key `rw:journey:shared`），
 *     不分小朋友，和「最近出過的題目」（recentQuestionsStore）的做法一樣。
 *
 * 這個檔只有純函式和 localStorage 的讀寫，React 的部分在 useJourney.ts。
 */
import type { Session } from "../storage/types";
import { isPass, percentOf } from "./score";
import { levelKey, type Stop } from "./stops";

export interface LevelRecord {
  /** 最好的一次，整數百分比 */
  best: number;
  plays: number;
  /** 最近一次玩的時間（毫秒） */
  at: number;
}

/** 一冊課本（一個 gradeId）的進度 */
export interface Journey {
  levels: Record<string, LevelRecord>;
  /** 改對過的字。改對一次就算，之後寫錯也不會被收回 */
  chars: ReadonlySet<string>;
}

export const EMPTY_JOURNEY: Journey = { levels: {}, chars: new Set() };

/** 一次闖關的結果 */
export interface Attempt {
  start: number;
  end: number;
  /** 整數百分比 */
  percent: number;
  /** 這一次找到而且寫對的字 */
  fixed: string[];
  at: number;
}

export function applyAttempt(j: Journey, a: Attempt): Journey {
  const key = levelKey(a.start, a.end);
  const prev = j.levels[key];
  const chars = new Set(j.chars);
  for (const ch of a.fixed) chars.add(ch);
  return {
    levels: {
      ...j.levels,
      [key]: {
        best: Math.max(prev?.best ?? 0, a.percent),
        plays: (prev?.plays ?? 0) + 1,
        at: Math.max(prev?.at ?? 0, a.at),
      },
    },
    chars,
  };
}

/** 個人化紀錄 → 進度。只看指定那一冊的紀錄；一題都沒有的空練習不算。 */
export function journeyFromSessions(sessions: readonly Session[], gradeId: string): Journey {
  let j = EMPTY_JOURNEY;
  for (const s of sessions) {
    if (s.gradeId !== gradeId) continue;
    if (s.summary.totalWrong + s.summary.falseAlarms === 0) continue;
    j = applyAttempt(j, {
      start: s.startLesson,
      end: s.endLesson,
      percent: percentOf(s.summary.accuracy),
      fixed: s.events.filter((e) => e.type === "found_wrong" && e.isCorrect).map((e) => e.correctChar),
      at: s.finishedAt,
    });
  }
  return j;
}

// ---- 讀進度 ----------------------------------------------------------------

export const bestOf = (j: Journey, stop: Stop): number | null => j.levels[stop.key]?.best ?? null;

export const isPassed = (j: Journey, stop: Stop): boolean => {
  const best = bestOf(j, stop);
  return best !== null && isPass(best);
};

export const passedCount = (j: Journey, stops: readonly Stop[]) => stops.filter((s) => isPassed(j, s)).length;

export const collectedOf = (j: Journey, chars: readonly string[]) => chars.filter((c) => j.chars.has(c));

export const missingOf = (j: Journey, chars: readonly string[]) => chars.filter((c) => !j.chars.has(c));

/**
 * 「接著玩」要玩哪一關：
 *   1. 最近玩的那一關還沒過 → 再挑戰它
 *   2. 否則，最近玩的那一關後面第一個還沒過的
 *   3. 後面都過了 → 整張地圖第一個還沒過的
 * 全部過關回傳 null。
 *
 * 每一關都可以直接玩，不像成語數獨要照順序解鎖：學校教到哪一課、明天要考哪幾課是老師決定的，
 * 學期中才開始用的小朋友如果要先過完前面幾課才能練這個禮拜的課，這個工具就幫不上忙。
 * 所以這裡只決定「建議接著玩哪一關」，而且從最近玩的那一關往後找——小朋友可能從學校正在教的
 * 那一課開始，接下來想玩的是下一課，不是回頭玩第 1 課。
 */
export function nextStop(j: Journey, stops: readonly Stop[]): Stop | null {
  const open = stops.filter((s) => !isPassed(j, s));
  if (open.length === 0) return null;
  let last = -1;
  let lastAt = 0;
  stops.forEach((s, i) => {
    const at = j.levels[s.key]?.at ?? 0;
    if (at > lastAt) {
      lastAt = at;
      last = i;
    }
  });
  if (last < 0) return open[0];
  if (!isPassed(j, stops[last])) return stops[last];
  return stops.slice(last + 1).find((s) => open.includes(s)) ?? open[0];
}

// ---- 沒開個人化記錄時的儲存 --------------------------------------------------

export const SHARED_KEY = "rw:journey:shared";

interface StoredJourney {
  levels: Record<string, LevelRecord>;
  /** 改對過的字接成一個字串，比陣列省空間 */
  chars: string;
}

interface StoredFile {
  v: 1;
  books: Record<string, StoredJourney>;
}

function readFile(): StoredFile {
  try {
    const raw = JSON.parse(localStorage.getItem(SHARED_KEY) || "null");
    if (raw && raw.v === 1 && raw.books && typeof raw.books === "object") return raw as StoredFile;
  } catch {
    /* 壞掉的紀錄就重新開始 */
  }
  return { v: 1, books: {} };
}

/** 只留下格式正確的欄位，被改壞的資料不會讓地圖壞掉 */
function sanitize(stored: StoredJourney | undefined): Journey {
  if (!stored || typeof stored !== "object") return EMPTY_JOURNEY;
  const levels: Record<string, LevelRecord> = {};
  for (const [key, r] of Object.entries(stored.levels ?? {})) {
    if (!/^\d+-\d+$/.test(key) || !r) continue;
    const best = Number(r.best);
    const plays = Number(r.plays);
    const at = Number(r.at);
    if (![best, plays, at].every(Number.isFinite)) continue;
    levels[key] = { best: Math.min(100, Math.max(0, Math.round(best))), plays: Math.max(1, Math.round(plays)), at };
  }
  return { levels, chars: new Set(typeof stored.chars === "string" ? [...stored.chars] : []) };
}

export function loadSharedJourney(gradeId: string): Journey {
  return sanitize(readFile().books[gradeId]);
}

export function saveSharedJourney(gradeId: string, j: Journey): void {
  const file = readFile();
  file.books[gradeId] = { levels: j.levels, chars: [...j.chars].join("") };
  try {
    localStorage.setItem(SHARED_KEY, JSON.stringify(file));
  } catch {
    /* 無痕模式或空間滿了：這一次不記進度，還是可以玩 */
  }
}
