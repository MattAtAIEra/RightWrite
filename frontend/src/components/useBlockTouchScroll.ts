import { useEffect, type RefObject } from "react";

/**
 * 手指在 ref 這個區域裡滑動時，不讓瀏覽器捲動頁面。
 *
 * 要用原生的 addEventListener，不能寫在 React 的 onTouchMove 裡：React 把 touchmove
 * 註冊成 passive，在裡面呼叫 preventDefault() 沒有作用，瀏覽器照樣會捲動。
 *
 * 樣式裡同一個區域也設了 touch-action: none，那是第一層；這裡是第二層，給沒有照
 * touch-action 做的瀏覽器用（例如舊的 iOS，或 App 裡內建的瀏覽器）。
 * 只擋滑動，不擋點擊，所以區域裡的按鈕照常可以按。
 *
 * 格子（canvas）本身連 touchstart 也擋：iPhone 上手指按住不動一會兒，會開始選取附近的
 * 文字，再拖動就變成拉長選取範圍，頁面也可能跟著捲。小朋友起筆慢，容易碰到。
 */
export function useBlockTouchScroll(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const block = (e: TouchEvent) => {
      if (e.cancelable) e.preventDefault();
    };
    const blockOnCanvas = (e: TouchEvent) => {
      if (e.target instanceof HTMLCanvasElement) block(e);
    };
    el.addEventListener("touchmove", block, { passive: false });
    el.addEventListener("touchstart", blockOnCanvas, { passive: false });
    return () => {
      el.removeEventListener("touchmove", block);
      el.removeEventListener("touchstart", blockOnCanvas);
    };
  }, [ref]);
}
