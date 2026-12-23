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
 */
export function useBlockTouchScroll(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const block = (e: TouchEvent) => {
      if (e.cancelable) e.preventDefault();
    };
    el.addEventListener("touchmove", block, { passive: false });
    return () => el.removeEventListener("touchmove", block);
  }, [ref]);
}
