/**
 * 標題「改錯字神器」，但第二個字故意寫成「措」，再用紅筆圈起來、在旁邊訂正成「錯」。
 * 這就是小朋友在這裡要做的事：找出錯字，寫出對的字。
 * 螢幕閱讀器讀到的是正確的「改錯字神器」；裡面的字和紅圈都是裝飾。
 */
interface Props {
  /** hero：選課本畫面的大標題，紅圈會畫出來一次；bar：地圖上方的小標題，不動 */
  variant?: "hero" | "bar";
}

export default function Wordmark({ variant = "bar" }: Props) {
  return (
    <h1 className={`rw-wordmark ${variant}`} aria-label="改錯字神器">
      <span aria-hidden="true">改</span>
      <span className="rw-typo" aria-hidden="true">
        措
        <svg className="rw-typo-ring" viewBox="0 0 100 100" preserveAspectRatio="none" focusable="false">
          {/* 手畫的圈：收筆的地方超出起筆一點點 */}
          <path
            pathLength={1}
            d="M72 9C50 -3 9 8 6 46C3 86 42 103 72 93C103 82 104 31 71 12C61 6 49 5 39 9"
          />
        </svg>
        <span className="rw-typo-fix">錯</span>
      </span>
      <span aria-hidden="true">字神器</span>
    </h1>
  );
}
