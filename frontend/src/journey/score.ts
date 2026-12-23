/**
 * 一次闖關的分數，以及分數換成評等（優／甲／乙）和「過關了沒」的規則。
 *
 * 成績畫面、關卡地圖、個人化紀錄（sessionStore）都從這裡算，三邊才不會對不起來。
 *
 * 分數 = 改對的錯字 ÷（題目的錯字數 ＋ 誤判數）。誤判是把本來對的字改成別的字，
 * 放在分母，所以亂點會拉低分數。
 */

/** 算分只需要這兩個欄位；AnswerResult 和 PracticeEvent 都符合 */
export interface Scorable {
  type: "found_wrong" | "false_alarm" | "missed";
  isCorrect: boolean;
}

export interface Score {
  /** 題目裡的錯字數（找到的＋沒找到的） */
  totalWrong: number;
  /** 找到而且寫對的 */
  foundCorrect: number;
  /** 找到但是寫錯的 */
  foundWrong: number;
  missed: number;
  falseAlarms: number;
  /** 0～1 */
  accuracy: number;
}

export function scoreOf(items: readonly Scorable[]): Score {
  let foundCorrect = 0;
  let foundWrong = 0;
  let missed = 0;
  let falseAlarms = 0;
  for (const it of items) {
    if (it.type === "found_wrong") {
      if (it.isCorrect) foundCorrect++;
      else foundWrong++;
    } else if (it.type === "missed") missed++;
    else falseAlarms++;
  }
  const totalWrong = foundCorrect + foundWrong + missed;
  const denom = totalWrong + falseAlarms;
  return {
    totalWrong,
    foundCorrect,
    foundWrong,
    missed,
    falseAlarms,
    accuracy: denom > 0 ? foundCorrect / denom : 0,
  };
}

/** 畫面上顯示、也拿來比評等的整數百分比 */
export const percentOf = (accuracy: number) => Math.round(accuracy * 100);

/** 60 分及格：和學校的習慣一樣，乙等以上算過關 */
export const PASS_PERCENT = 60;

export type Mark = "優" | "甲" | "乙";

/** 評等；沒過關沒有評等（不顯示丙、丁，沒過關就是「再試一次」） */
export function markOf(percent: number): Mark | null {
  if (percent >= 100) return "優";
  if (percent >= 80) return "甲";
  if (percent >= PASS_PERCENT) return "乙";
  return null;
}

export const isPass = (percent: number) => percent >= PASS_PERCENT;

/** 這一次還要再改對幾個才過關（已經過關是 0）。誤判數照這一次的算。 */
export function moreToPass(score: Score): number {
  const denom = score.totalWrong + score.falseAlarms;
  if (denom === 0) return 0;
  for (let c = score.foundCorrect; c <= score.totalWrong; c++) {
    if (percentOf(c / denom) >= PASS_PERCENT) return c - score.foundCorrect;
  }
  // 誤判太多，就算全部改對也不到 60 分：回傳「全部改對」還差幾個
  return score.totalWrong - score.foundCorrect;
}
