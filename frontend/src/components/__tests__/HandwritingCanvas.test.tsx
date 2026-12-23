import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import HandwritingCanvas from "../HandwritingCanvas";

/** 發一個可以取消的觸控事件，回傳它有沒有被 preventDefault()（被取消＝瀏覽器不做預設動作） */
function isBlocked(type: "touchstart" | "touchmove", el: Element) {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(e, { touches: [{ clientX: 0, clientY: 0 }], changedTouches: [] });
  el.dispatchEvent(e);
  return e.defaultPrevented;
}

describe("HandwritingCanvas 手寫時頁面不捲動", () => {
  it("手指在格子、標題、按鈕列、面板留白滑動，都不讓瀏覽器捲頁面", () => {
    const { container } = render(<HandwritingCanvas onSubmit={vi.fn()} onCancel={vi.fn()} />);
    for (const sel of [".writing-canvas", ".canvas-header", ".canvas-actions", ".canvas-dialog", ".canvas-overlay"]) {
      expect(isBlocked("touchmove", container.querySelector(sel)!), sel).toBe(true);
    }
  });

  it("在格子上按住會擋掉 iPhone 的長按選字；按鈕上不擋，否則按鈕會按不到", () => {
    const { container } = render(<HandwritingCanvas onSubmit={vi.fn()} onCancel={vi.fn()} />);
    expect(isBlocked("touchstart", container.querySelector(".writing-canvas")!)).toBe(true);
    expect(isBlocked("touchstart", container.querySelector(".btn-cancel")!)).toBe(false);
  });

  // jsdom 不會模擬「passive 監聽裡的 preventDefault() 無效」，所以直接檢查註冊方式：
  // 改回 React 的 onTouchMove（passive）時，上面那個測試不會失敗，這個會。
  it("touchmove 用 passive: false 註冊在面板上，關掉面板就移除", () => {
    const add = vi.spyOn(HTMLDivElement.prototype, "addEventListener");
    const remove = vi.spyOn(HTMLDivElement.prototype, "removeEventListener");
    const { container, unmount } = render(<HandwritingCanvas onSubmit={vi.fn()} onCancel={vi.fn()} />);
    const overlay = container.querySelector(".canvas-overlay");
    const i = add.mock.contexts.findIndex((el, n) => el === overlay && add.mock.calls[n][0] === "touchmove");
    expect(add.mock.calls[i]?.[2]).toEqual({ passive: false });
    unmount();
    expect(remove.mock.calls.some(([type, fn]) => type === "touchmove" && fn === add.mock.calls[i][1])).toBe(true);
    vi.restoreAllMocks();
  });

  it("擋住滑動之後，按鈕仍然可以按", () => {
    const onCancel = vi.fn();
    render(<HandwritingCanvas onSubmit={vi.fn()} onCancel={onCancel} />);
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
