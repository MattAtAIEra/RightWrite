/**
 * 成語數獨的資料格式，由 scripts/build_cysd.py 產生：
 * - frontend/public/cysd/bands.json：四個區的名稱、關卡數、頁數
 * - frontend/public/cysd/<band>-<page>.json：一頁 24 關的完整資料，切換頁面時才下載
 * moe 底下的欄位是教育部《成語典》原文（禁止改作，原樣顯示）；explain、clue、example、story、narration
 * 是本專案寫給小朋友的白話文字。
 */

export type BandId = "low" | "mid" | "high" | "all";
export type Dir = "across" | "down";
export type Tier = "入門" | "進階" | "挑戰";

export interface MoeFields {
  definition: string;
  meanings: { text: string; tone: string }[];
  source: string;
  examples: string[];
  synonyms: string[];
  antonyms: string[];
}

export interface Word {
  /** 教育部《成語典》的編號，素材檔名也用它（換關卡順序不影響素材） */
  id: string;
  role: "main" | "cross";
  /** 第一個字的位置（從 0 開始） */
  row: number;
  col: number;
  dir: Dir;
  idiom: string;
  /** 每個字的注音，例如 ["ㄕㄡˇ", "ㄓㄨ", "ㄉㄞˋ", "ㄊㄨˋ"] */
  zhuyin: string[];
  explain: string;
  /** 解題線索：explain 把成語本身遮成○○○○ */
  clue: string;
  example: string;
  story?: string;
  narration: string;
  moe: MoeFields;
  image?: string;
  audio?: string;
  /** 白話解釋還沒寫：clue 暫時用《成語典》第一個義項，explain、example、narration 是空字串 */
  draft?: boolean;
}

export interface Decoy {
  ch: string;
  zhuyin: string;
}

export interface Level {
  id: string;
  tier: Tier;
  /** 每個交叉成語「只屬於自己的格子」裡先給幾個字 */
  givens: number;
  /** 字盤裡多放、用不到的字（挑戰關） */
  decoys: Decoy[];
  rows: number;
  cols: number;
  /** 第一個是主角成語 */
  words: Word[];
}

export interface BandMeta {
  id: BandId;
  name: string;
  grades: string;
  /** 這個區預設要不要標注音 */
  zhuyin: boolean;
  /** 關卡數、成語數、頁數 */
  levels: number;
  idioms: number;
  pages: number;
}

export interface BandsIndex {
  version: number;
  pageSize: number;
  bands: BandMeta[];
}

export interface LevelPage {
  band: BandId;
  page: number;
  levels: Level[];
}
