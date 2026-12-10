// src/cysd/__tests__/zhuyin.test.ts
import { describe, it, expect } from "vitest";
import { splitZhuyin } from "../zhuyinParts";

describe("splitZhuyin", () => {
  it("二三四聲拆到注音右邊", () => {
    expect(splitZhuyin("ㄕㄡˇ")).toEqual({ symbols: ["ㄕ", "ㄡ"], tone: "ˇ", light: false });
    expect(splitZhuyin("ㄑㄧㄤˊ")).toEqual({ symbols: ["ㄑ", "ㄧ", "ㄤ"], tone: "ˊ", light: false });
    expect(splitZhuyin("ㄉㄞˋ")).toEqual({ symbols: ["ㄉ", "ㄞ"], tone: "ˋ", light: false });
  });
  it("一聲不標", () => {
    expect(splitZhuyin("ㄓㄨ")).toEqual({ symbols: ["ㄓ", "ㄨ"], tone: "", light: false });
  });
  it("輕聲放在注音上方（不論寫在前面或後面）", () => {
    expect(splitZhuyin("˙ㄗ")).toEqual({ symbols: ["ㄗ"], tone: "", light: true });
    expect(splitZhuyin("ㄗ˙")).toEqual({ symbols: ["ㄗ"], tone: "", light: true });
  });
});
