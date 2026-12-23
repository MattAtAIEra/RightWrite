import { beforeEach, describe, expect, it } from "vitest";
import type { LessonsResponse } from "../../types";
import type { Session } from "../../storage/types";
import { isPass, markOf, moreToPass, percentOf, scoreOf, type Scorable } from "../score";
import { bookChars, buildStops } from "../stops";
import {
  applyAttempt,
  collectedOf,
  EMPTY_JOURNEY,
  isPassed,
  journeyFromSessions,
  loadSharedJourney,
  nextStop,
  passedCount,
  saveSharedJourney,
  SHARED_KEY,
} from "../progress";

const found = (isCorrect: boolean): Scorable => ({ type: "found_wrong", isCorrect });
const missed: Scorable = { type: "missed", isCorrect: false };
const falseAlarm: Scorable = { type: "false_alarm", isCorrect: false };

function book(total = 4, midterm: [number, number] = [1, 2], final: [number, number] = [3, 4]): LessonsResponse {
  return {
    semester: "115學年度第1學期",
    grade: "四年級",
    publisher: "康軒版",
    total_lessons: total,
    midterm_range: midterm,
    final_range: final,
    lessons: Array.from({ length: total }, (_, i) => ({
      lesson_number: i + 1,
      title: `課名${i + 1}`,
      character_count: 3,
      characters: [`甲${i}`, `乙${i}`, `丙${i}`].map((s) => s[0] + String.fromCodePoint(0x4e00 + i)).map((s) => s[1]).concat(["共"]),
      practice_characters: [String.fromCodePoint(0x5000 + i * 2), String.fromCodePoint(0x5001 + i * 2), "共"],
    })),
  };
}

describe("score", () => {
  it("誤判放在分母，會拉低分數", () => {
    const s = scoreOf([found(true), found(true), found(false), missed, falseAlarm]);
    expect(s).toMatchObject({ totalWrong: 4, foundCorrect: 2, foundWrong: 1, missed: 1, falseAlarms: 1 });
    expect(percentOf(s.accuracy)).toBe(40);
  });

  it("沒有題目是 0 分，不會除以零", () => {
    expect(scoreOf([]).accuracy).toBe(0);
  });

  it("評等：100 優、80 甲、60 乙，60 以下沒有評等也沒過關", () => {
    expect([100, 99, 80, 79, 60, 59, 0].map(markOf)).toEqual(["優", "甲", "甲", "乙", "乙", null, null]);
    expect(isPass(60)).toBe(true);
    expect(isPass(59)).toBe(false);
  });

  it("還差幾個過關：6 題改對 2 個，要再對 2 個（4/6 = 67 分）", () => {
    expect(moreToPass(scoreOf([found(true), found(true), missed, missed, missed, missed]))).toBe(2);
    expect(moreToPass(scoreOf([found(true), found(true), found(true), missed, missed]))).toBe(0);
  });

  it("誤判多到全部改對也不及格時，回傳離全部改對還差幾個", () => {
    const s = scoreOf([found(true), missed, falseAlarm, falseAlarm, falseAlarm]);
    expect(moreToPass(s)).toBe(1);
  });
});

describe("stops", () => {
  it("一課一關，大關排在範圍的最後一課後面，最後是結業大關", () => {
    const stops = buildStops(book());
    expect(stops.map((s) => s.key)).toEqual(["1-1", "2-2", "1-2", "3-3", "4-4", "3-4", "1-4"]);
    expect(stops.map((s) => s.kind)).toEqual(["lesson", "lesson", "midterm", "lesson", "lesson", "final", "all"]);
    expect(stops[2]).toMatchObject({ name: "期中大關", title: "第 1～2 課" });
  });

  it("只有一課的考試範圍不另外開大關", () => {
    const stops = buildStops(book(2, [1, 1], [2, 2]));
    expect(stops.map((s) => s.key)).toEqual(["1-1", "2-2", "1-2"]);
  });

  it("大關的字是範圍裡每一課的字，重複的只算一次", () => {
    const b = book();
    const midterm = buildStops(b)[2];
    expect(midterm.chars).toHaveLength(5); // 兩課各 2 個不同的字＋共用的「共」
    expect(bookChars(b)).toHaveLength(9);
  });

  it("舊版後端沒有 practice_characters 時用全部生字", () => {
    const b = book();
    b.lessons.forEach((l) => delete l.practice_characters);
    expect(buildStops(b)[0].chars).toEqual(b.lessons[0].characters);
  });
});

describe("progress", () => {
  const stops = buildStops(book());
  const play = (j = EMPTY_JOURNEY, key: string, percent: number, at: number, fixed: string[] = []) => {
    const [start, end] = key.split("-").map(Number);
    return applyAttempt(j, { start, end, percent, fixed, at });
  };

  it("記最好的一次，改對過的字不會被收回", () => {
    let j = play(EMPTY_JOURNEY, "1-1", 80, 1, ["字"]);
    j = play(j, "1-1", 40, 2, []);
    expect(j.levels["1-1"]).toEqual({ best: 80, plays: 2, at: 2 });
    expect(j.chars.has("字")).toBe(true);
    expect(EMPTY_JOURNEY.chars.size).toBe(0); // 沒有改到原本的物件
  });

  it("過關要 60 分以上", () => {
    const j = play(play(EMPTY_JOURNEY, "1-1", 59, 1), "2-2", 60, 2);
    expect(isPassed(j, stops[0])).toBe(false);
    expect(isPassed(j, stops[1])).toBe(true);
    expect(passedCount(j, stops)).toBe(1);
  });

  it("接著玩：還沒玩過就是第一關", () => {
    expect(nextStop(EMPTY_JOURNEY, stops)?.key).toBe("1-1");
  });

  it("接著玩：從最近玩的那一關往後找，不是回頭玩第 1 課", () => {
    const j = play(EMPTY_JOURNEY, "3-3", 100, 5);
    expect(nextStop(j, stops)?.key).toBe("4-4");
  });

  it("接著玩：最近玩的那一關沒過，就再挑戰它", () => {
    const j = play(play(EMPTY_JOURNEY, "1-1", 100, 1), "3-3", 20, 5);
    expect(nextStop(j, stops)?.key).toBe("3-3");
  });

  it("接著玩：後面都過了就回到前面第一個沒過的；全部過關是 null", () => {
    let j = EMPTY_JOURNEY;
    stops.slice(1).forEach((s, i) => (j = play(j, s.key, 100, i + 1)));
    expect(nextStop(j, stops)?.key).toBe("1-1");
    j = play(j, "1-1", 100, 99);
    expect(nextStop(j, stops)).toBeNull();
  });

  it("從個人化紀錄算進度：只看這一冊，空練習不算", () => {
    const session = (over: Partial<Session>): Session => ({
      id: "s",
      profileId: "p",
      gradeId: "book-a",
      gradeLabel: "",
      startLesson: 1,
      endLesson: 1,
      mode: "sentence",
      startedAt: 10,
      finishedAt: 20,
      events: [
        { type: "found_wrong", wrongChar: "錯", correctChar: "對", userAnswer: "對", isCorrect: true, lesson: 1, lessonTitle: "", word: "" },
        { type: "found_wrong", wrongChar: "誤", correctChar: "正", userAnswer: "止", isCorrect: false, lesson: 1, lessonTitle: "", word: "" },
        { type: "missed", wrongChar: "差", correctChar: "佳", userAnswer: "", isCorrect: false, lesson: 1, lessonTitle: "", word: "" },
      ],
      summary: { totalWrong: 3, foundCorrect: 1, falseAlarms: 0, missed: 1, accuracy: 1 / 3 },
      updatedAt: 20,
      syncedAt: null,
      ...over,
    });
    const j = journeyFromSessions(
      [
        session({}),
        session({ gradeId: "book-b", startLesson: 2, endLesson: 2 }),
        session({ startLesson: 1, endLesson: 2, finishedAt: 30, summary: { totalWrong: 5, foundCorrect: 4, falseAlarms: 0, missed: 1, accuracy: 0.8 } }),
        session({ startLesson: 3, endLesson: 3, events: [], summary: { totalWrong: 0, foundCorrect: 0, falseAlarms: 0, missed: 0, accuracy: 0 } }),
      ],
      "book-a",
    );
    expect(j.levels).toEqual({ "1-1": { best: 33, plays: 1, at: 20 }, "1-2": { best: 80, plays: 1, at: 30 } });
    expect([...j.chars]).toEqual(["對"]);
    expect(collectedOf(j, ["對", "正"])).toEqual(["對"]);
  });
});

describe("沒開個人化記錄時存在 localStorage", () => {
  beforeEach(() => localStorage.clear());

  it("每一冊分開存，讀回來一樣", () => {
    const j = applyAttempt(EMPTY_JOURNEY, { start: 5, end: 5, percent: 83, fixed: ["春", "綠"], at: 7 });
    saveSharedJourney("book-a", j);
    saveSharedJourney("book-b", EMPTY_JOURNEY);
    const back = loadSharedJourney("book-a");
    expect(back.levels).toEqual(j.levels);
    expect([...back.chars]).toEqual(["春", "綠"]);
    expect(loadSharedJourney("book-b").levels).toEqual({});
    expect(loadSharedJourney("沒玩過").chars.size).toBe(0);
  });

  it("壞掉或被亂改的資料不會讓地圖壞掉", () => {
    localStorage.setItem(SHARED_KEY, "{不是 JSON");
    expect(loadSharedJourney("book-a")).toEqual(EMPTY_JOURNEY);
    localStorage.setItem(
      SHARED_KEY,
      JSON.stringify({ v: 1, books: { "book-a": { levels: { "1-1": { best: 999, plays: "x", at: 1 }, "2-2": { best: 250, plays: 2, at: 3 }, 亂: 1 }, chars: 42 } } }),
    );
    const j = loadSharedJourney("book-a");
    expect(j.levels).toEqual({ "2-2": { best: 100, plays: 2, at: 3 } });
    expect(j.chars.size).toBe(0);
  });
});

describe("今天的辨識次數用完了沒有", () => {
  beforeEach(() => localStorage.clear());

  it("記下之後當天都算用完，台北時間過了半夜就失效", async () => {
    const { dailyLimitHit, markDailyLimitHit, taipeiDay } = await import("../dailyLimit");
    // UTC 15:59 是台北 23:59；UTC 16:00 是台北隔天 00:00
    const lateNight = new Date("2026-12-23T15:59:00Z");
    expect(taipeiDay(lateNight)).toBe("2026-12-23");
    expect(dailyLimitHit(lateNight)).toBe(false);
    markDailyLimitHit(lateNight);
    expect(dailyLimitHit(new Date("2026-12-23T15:59:59Z"))).toBe(true);
    expect(dailyLimitHit(new Date("2026-12-23T16:00:00Z"))).toBe(false);
    expect(taipeiDay(new Date("2026-12-23T16:00:00Z"))).toBe("2026-12-24");
  });
});
