/**
 * 今天的手寫辨識次數用完了沒有。
 *
 * 後端讓每個瀏覽器一天只辨識固定次數（台北時間換日），用完後 /api/recognize 回 429。
 * 這裡把「今天已經收到過 429」記在 localStorage，小朋友再點關卡時，地圖可以先說明
 * 「明天再來」，不用等他進了關卡、寫了第一個字才被請出來（進關卡還會多呼叫一次出題）。
 *
 * 只存日期，不存次數：次數以後端為準，這裡只是避免白跑一趟。隔天日期不同，自然失效。
 */
const KEY = "rw:limit-day";

/** 台北時間的日期，格式 YYYY-MM-DD（和後端統計用量的換日時間一致） */
export function taipeiDay(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Taipei" }).format(now);
}

export function markDailyLimitHit(now?: Date): void {
  try {
    localStorage.setItem(KEY, taipeiDay(now));
  } catch {
    /* 存不進去就算了：頂多小朋友再進一次關卡才看到說明 */
  }
}

export function dailyLimitHit(now?: Date): boolean {
  try {
    return localStorage.getItem(KEY) === taipeiDay(now);
  } catch {
    return false;
  }
}
