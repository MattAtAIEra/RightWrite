import { describe, expect, it } from "vitest";
import { blossoms, EMPTY, firstUnsolved, isUnlocked, levelId, startLevel, type Saved } from "../progress";

const solved = (...ids: string[]): Saved => ({
  ...EMPTY,
  solved: Object.fromEntries(ids.map((id) => [id, { hints: 0, at: "2026-12-19T00:00:00Z" }])),
});

describe("關卡進度", () => {
  it("關卡編號是區加三位數，從 001 開始", () => {
    expect(levelId("low", 0)).toBe("low-001");
    expect(levelId("all", 541)).toBe("all-542");
  });

  it("第一次玩從第 1 關開始，只有第 1 關打開", () => {
    const s = solved();
    expect(firstUnsolved(s, "low", 40)).toBe(0);
    expect(startLevel(s, "low", 40)).toBe(0);
    expect(isUnlocked(s, "low", 0, 40)).toBe(true);
    expect(isUnlocked(s, "low", 1, 40)).toBe(false);
  });

  it("過了的關卡和第一個還沒過的關卡可以玩，後面的鎖住；跳著過的舊紀錄也打開", () => {
    // 舊版介面可以任意選關：過了 1～3 關和第 6 關
    const s = solved("low-001", "low-002", "low-003", "low-006");
    expect(firstUnsolved(s, "low", 40)).toBe(3);
    expect(isUnlocked(s, "low", 3, 40)).toBe(true);
    expect(isUnlocked(s, "low", 4, 40)).toBe(false);
    expect(isUnlocked(s, "low", 5, 40)).toBe(true);
    expect(isUnlocked(s, "low", 6, 40)).toBe(false);
  });

  it("別的區的紀錄不算", () => {
    const s = solved("mid-001");
    expect(firstUnsolved(s, "low", 40)).toBe(0);
    expect(firstUnsolved(s, "mid", 146)).toBe(1);
  });

  it("全部過關後從第 1 關再玩", () => {
    const s = solved("low-001", "low-002");
    expect(firstUnsolved(s, "low", 2)).toBe(2);
    expect(startLevel(s, "low", 2)).toBe(0);
  });

  it("梅花：沒用填一格三朵，1～2 次兩朵，3 次以上一朵", () => {
    expect(blossoms(0)).toBe(3);
    expect(blossoms(1)).toBe(2);
    expect(blossoms(2)).toBe(2);
    expect(blossoms(3)).toBe(1);
    expect(blossoms(10)).toBe(1);
  });
});
