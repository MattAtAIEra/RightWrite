/**
 * 關卡地圖上有哪幾關：一課一關，照課本順序；期中考範圍、期末考範圍、整冊各有一個大關。
 *
 * 關卡的身分是「第幾課到第幾課」（key 例如 "5-5"、"1-6"）。個人化紀錄裡的每一次練習
 * 本來就存 startLesson / endLesson，所以舊紀錄不用轉換就能對到關卡。
 */
import type { Lesson, LessonsResponse } from "../types";

export type StopKind = "lesson" | "midterm" | "final" | "all";

export interface Stop {
  key: string;
  kind: StopKind;
  start: number;
  end: number;
  /** 「第 5 課」「期中大關」 */
  name: string;
  /** 課名，或大關涵蓋的範圍「第 1～6 課」 */
  title: string;
  /** 這一關會考到的字（大關是範圍裡每一課的字，不重複） */
  chars: string[];
}

/**
 * 一次闖關要玩的範圍。地圖上的關卡（Stop）都是 PlayTarget；
 * 「自訂範圍」不在地圖上，kind 是 "custom"，玩完一樣會記改對的字，但不算過了哪一關。
 */
export interface PlayTarget extends Omit<Stop, "kind"> {
  kind: StopKind | "custom";
}

export const levelKey = (start: number, end: number) => `${start}-${end}`;

export function customTarget(book: LessonsResponse, start: number, end: number): PlayTarget {
  return {
    key: levelKey(start, end),
    kind: "custom",
    start,
    end,
    name: "自訂範圍",
    title: start === end ? `第 ${start} 課` : `第 ${start}～${end} 課`,
    chars: [
      ...new Set(book.lessons.filter((l) => l.lesson_number >= start && l.lesson_number <= end).flatMap(practiceChars)),
    ],
  };
}

/** 這一課真的考得到的字；舊版後端沒有 practice_characters 時退回全部生字 */
export const practiceChars = (l: Lesson) => l.practice_characters ?? l.characters;

const BOSS_NAME: Record<Exclude<StopKind, "lesson">, string> = {
  midterm: "期中大關",
  final: "期末大關",
  all: "結業大關",
};

export function buildStops(book: LessonsResponse): Stop[] {
  const lessons = [...book.lessons].sort((a, b) => a.lesson_number - b.lesson_number);
  const charsIn = (start: number, end: number) => [
    ...new Set(lessons.filter((l) => l.lesson_number >= start && l.lesson_number <= end).flatMap(practiceChars)),
  ];

  const stops: Stop[] = [];
  const seen = new Set<string>();
  const push = (s: Stop) => {
    // 只有一課的考試範圍會和那一課同一個 key，不另外開大關
    if (seen.has(s.key) || s.chars.length === 0) return;
    seen.add(s.key);
    stops.push(s);
  };
  const boss = (kind: Exclude<StopKind, "lesson">, [start, end]: [number, number]) =>
    push({
      key: levelKey(start, end),
      kind,
      start,
      end,
      name: BOSS_NAME[kind],
      title: start === end ? `第 ${start} 課` : `第 ${start}～${end} 課`,
      chars: charsIn(start, end),
    });

  for (const l of lessons) {
    const n = l.lesson_number;
    push({
      key: levelKey(n, n),
      kind: "lesson",
      start: n,
      end: n,
      name: `第 ${n} 課`,
      title: l.title,
      chars: practiceChars(l),
    });
    // 大關排在它範圍的最後一課後面
    if (n === book.midterm_range[1]) boss("midterm", book.midterm_range);
    if (n === book.final_range[1]) boss("final", book.final_range);
  }
  if (lessons.length > 0) {
    boss("all", [lessons[0].lesson_number, lessons[lessons.length - 1].lesson_number]);
  }
  return stops;
}

/** 這一冊所有考得到的字（不重複） */
export function bookChars(book: LessonsResponse): string[] {
  return [...new Set(book.lessons.flatMap(practiceChars))];
}
