/**
 * 成語數獨的圖示，全部是內嵌 SVG（不另外下載圖檔、不用 emoji，顏色跟著「墨韻硃砂」的 CSS 變數）。
 * - Icon：按鈕上的線條圖示，24×24，顏色用 currentColor，跟著按鈕的文字顏色。
 * - GradeIcon：年級卡片上的盆栽，一二年級是小芽、三四年級是樹苗、五六年級是小樹、全區是開花的梅樹。
 * - Mascot：印章娃娃，在遊戲畫面下方說題目和回饋；mood 決定表情。
 * - Blossom：梅花，通關評等用（1～3 朵）。
 * Matt 2026-12-19 要求「要有可愛的圖示」，所以成語數獨的圖示可以可愛；其他頁面仍照學院風。
 */
import type { ReactNode } from "react";
import type { BandId } from "./types";

export type IconName =
  | "home"
  | "map"
  | "help"
  | "bulb"
  | "check"
  | "reset"
  | "dice"
  | "eraser"
  | "close"
  | "speaker"
  | "pause"
  | "next"
  | "prev"
  | "lock"
  | "book";

const PATHS: Record<IconName, ReactNode> = {
  home: (
    <>
      <path d="M4 11.5 12 5l8 6.5" />
      <path d="M6 10v8.5A1.5 1.5 0 0 0 7.5 20h9a1.5 1.5 0 0 0 1.5-1.5V10" />
      <path d="M10 20v-4a2 2 0 0 1 4 0v4" />
    </>
  ),
  map: (
    <>
      <circle cx="5" cy="18.5" r="2.2" />
      <path d="M7.6 18.5H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h6.5" strokeDasharray="0.1 3.1" />
      <path d="M18.5 10V2.8" />
      <path d="M18.5 3.2 22 4.8l-3.5 1.6z" fill="currentColor" />
    </>
  ),
  help: (
    <>
      <path d="M12 3.5c4.7 0 8.5 3.1 8.5 7s-3.8 7-8.5 7c-1 0-2-.1-2.9-.4L5 19l.9-3.6c-1.5-1.3-2.4-3-2.4-4.9 0-3.9 3.8-7 8.5-7z" />
      <path d="M9.9 8.7a2.2 2.2 0 1 1 3.1 2c-.6.3-1 .8-1 1.4v.3" />
      <circle cx="12" cy="14.6" r="0.6" fill="currentColor" />
    </>
  ),
  bulb: (
    <>
      <path d="M9.2 17.5h5.6" />
      <path d="M10.2 20.5h3.6" />
      <path d="M12 4.5a5 5 0 0 0-3 9c.5.4.8.9.8 1.5v.5h4.4V15c0-.6.3-1.1.8-1.5a5 5 0 0 0-3-9z" />
      <path d="M2.8 9.5H4M20 9.5h1.2M5 3.6l.9.9M19 3.6l-.9.9" />
    </>
  ),
  check: (
    <>
      <circle cx="10.5" cy="10.5" r="6.2" />
      <path d="m15.2 15.2 4.8 4.8" />
      <path d="m7.8 10.6 1.9 1.9 3.2-3.5" />
    </>
  ),
  reset: (
    <>
      <path d="M4.6 12a7.4 7.4 0 1 0 2.2-5.3" />
      <path d="M4.6 3.8v4.2h4.2" />
    </>
  ),
  dice: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="4.2" />
      <circle cx="8.6" cy="8.6" r="0.5" fill="currentColor" strokeWidth="2.2" />
      <circle cx="15.4" cy="8.6" r="0.5" fill="currentColor" strokeWidth="2.2" />
      <circle cx="12" cy="12" r="0.5" fill="currentColor" strokeWidth="2.2" />
      <circle cx="8.6" cy="15.4" r="0.5" fill="currentColor" strokeWidth="2.2" />
      <circle cx="15.4" cy="15.4" r="0.5" fill="currentColor" strokeWidth="2.2" />
    </>
  ),
  eraser: (
    <>
      <path d="M8.6 19.5 3.9 14.8a1.5 1.5 0 0 1 0-2.1l8.8-8.8a1.5 1.5 0 0 1 2.1 0l5.3 5.3a1.5 1.5 0 0 1 0 2.1l-8.2 8.2z" />
      <path d="m8.2 8.4 7.4 7.4" />
      <path d="M12.4 19.5H20" />
    </>
  ),
  close: <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />,
  speaker: (
    <>
      <path d="M4 9.5v5h3.4l4.6 4V5.5l-4.6 4z" />
      <path d="M15.4 9.2a4 4 0 0 1 0 5.6" />
      <path d="M17.9 6.6a7.6 7.6 0 0 1 0 10.8" />
    </>
  ),
  pause: <path d="M9 6.5v11M15 6.5v11" />,
  next: (
    <>
      <path d="M5 12h13" />
      <path d="m13 6.5 5.5 5.5-5.5 5.5" />
    </>
  ),
  prev: <path d="m14.5 6-6 6 6 6" />,
  lock: (
    <>
      <rect x="5.5" y="10.5" width="13" height="9.5" rx="2.6" />
      <path d="M8.6 10.5V8.2a3.4 3.4 0 0 1 6.8 0v2.3" />
    </>
  ),
  book: (
    <>
      <path d="M12 6.6C10 5.1 7 4.6 4 5.1V18c3-.5 6 0 8 1.5 2-1.5 5-2 8-1.5V5.1c-3-.5-6 0-8 1.5z" />
      <path d="M12 6.6v12.9" />
    </>
  ),
};

export function Icon({ name, className }: { name: IconName; className?: string }) {
  return (
    <svg
      className={`cz-icon${className ? ` ${className}` : ""}`}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  );
}

/** 五瓣梅花：cx、cy 是花心，r 是整朵花的半徑 */
function plum(cx: number, cy: number, r: number, key?: string) {
  const petals = [0, 1, 2, 3, 4].map((k) => {
    const a = ((k * 72 - 90) * Math.PI) / 180;
    return (
      <circle key={k} cx={cx + Math.cos(a) * r * 0.52} cy={cy + Math.sin(a) * r * 0.52} r={r * 0.5} fill="var(--cinnabar)" />
    );
  });
  return (
    <g key={key}>
      {petals}
      <circle cx={cx} cy={cy} r={r * 0.24} fill="#f3c766" />
    </g>
  );
}

/** 通關評等的梅花；off 是還沒拿到的那幾朵，畫成淡色 */
export function Blossom({ off = false, className }: { off?: boolean; className?: string }) {
  return (
    <svg className={`cz-blossom${off ? " off" : ""}${className ? ` ${className}` : ""}`} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {plum(12, 12, 11)}
    </svg>
  );
}

export function Blossoms({ count, label = true }: { count: number; label?: boolean }) {
  return (
    <span className="cz-blossoms" role={label ? "img" : undefined} aria-label={label ? `${count} 朵梅花` : undefined}>
      {[0, 1, 2].map((i) => (
        <Blossom key={i} off={i >= count} />
      ))}
    </span>
  );
}

/** 年級卡片上的盆栽：盆子有一張笑臉，植物隨年級長大 */
export function GradeIcon({ band }: { band: BandId }) {
  return (
    <svg className="cz-grade-icon" viewBox="0 0 80 80" aria-hidden="true" focusable="false">
      <ellipse cx="40" cy="76" rx="20" ry="2.6" fill="rgba(74,52,28,0.12)" />
      {PLANTS[band]}
      <path d="M25.5 55h29l-3.4 17.6a3 3 0 0 1-2.9 2.4H31.8a3 3 0 0 1-2.9-2.4z" fill="var(--gold)" />
      <rect x="22" y="49.5" width="36" height="7.5" rx="3.2" fill="var(--gold-deep)" />
      <circle cx="34.5" cy="63" r="1.7" fill="var(--ink)" />
      <circle cx="45.5" cy="63" r="1.7" fill="var(--ink)" />
      <path d="M37.6 66.4q2.4 2.2 4.8 0" fill="none" stroke="var(--ink)" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="30.5" cy="66.5" r="2.3" fill="var(--cinnabar)" opacity="0.3" />
      <circle cx="49.5" cy="66.5" r="2.3" fill="var(--cinnabar)" opacity="0.3" />
    </svg>
  );
}

const LEAF = "var(--bamboo)";
const STEM = "var(--bamboo-deep)";

const PLANTS: Record<BandId, ReactNode> = {
  // 小芽：兩片圓葉
  low: (
    <>
      <path d="M40 50V39" stroke={STEM} strokeWidth="3" strokeLinecap="round" />
      <path d="M40 41c-7.5 0-12.5-4.6-12.5-11 6.8 0 12.5 4 12.5 11z" fill={LEAF} />
      <path d="M40 38.5c7.5 0 12.5-4.8 12.5-11.3-6.8 0-12.5 4.2-12.5 11.3z" fill={LEAF} />
    </>
  ),
  // 樹苗：長高，三對葉子
  mid: (
    <>
      <path d="M40 50V17" stroke={STEM} strokeWidth="3" strokeLinecap="round" />
      <path d="M40 45c-6 0-10-3.6-10-8.6 5.4 0 10 3.2 10 8.6z" fill={LEAF} />
      <path d="M40 41c6 0 10-3.6 10-8.6-5.4 0-10 3.2-10 8.6z" fill={LEAF} />
      <path d="M40 33c-6.4 0-10.6-3.8-10.6-9.2 5.8 0 10.6 3.4 10.6 9.2z" fill={LEAF} />
      <path d="M40 29c6.4 0 10.6-3.8 10.6-9.2-5.8 0-10.6 3.4-10.6 9.2z" fill={LEAF} />
      <path d="M40 19c-3.4-2.2-4.6-5.6-3.2-9.4 3.6 1.4 4.8 5 3.2 9.4z" fill={LEAF} />
    </>
  ),
  // 小樹：樹幹＋圓圓的樹冠
  high: (
    <>
      <path d="M40 50V33M40 41l-5.5-5M40 38l5-4.5" stroke="var(--ink-soft)" strokeWidth="3.4" strokeLinecap="round" />
      <circle cx="40" cy="22" r="14" fill={LEAF} />
      <circle cx="28" cy="29" r="9.5" fill={LEAF} />
      <circle cx="52" cy="29" r="9.5" fill={LEAF} />
      <circle cx="34.5" cy="17" r="4.2" fill="#fff" opacity="0.22" />
      <circle cx="46" cy="27" r="2.4" fill="var(--cinnabar)" opacity="0.85" />
      <circle cx="31" cy="30" r="2.2" fill="var(--cinnabar)" opacity="0.85" />
    </>
  ),
  // 全區：開滿硃砂色梅花的老梅樹
  all: (
    <>
      <path
        d="M40 50c0-7-2-11-6-15.5M37.5 40.5c4-3.5 8.5-7.5 13.5-11M34 35c-2.6-4-3.6-8.6-3-14M44 33.5c0-5 .8-9 3-13M34 35c-3.4-.6-6.4-1.8-8.6-4"
        stroke="var(--ink)"
        strokeWidth="3.2"
        strokeLinecap="round"
        fill="none"
      />
      {plum(31, 19.5, 6.4, "a")}
      {plum(51.5, 28.5, 6.4, "b")}
      {plum(47.5, 18.5, 5.6, "c")}
      {plum(25, 30.5, 5.4, "d")}
      {plum(42, 30, 4.6, "e")}
    </>
  ),
};

export type Mood = "idle" | "happy" | "oops" | "think";

/** 印章娃娃：方方圓圓的硃砂印章，上面有印鈕，臉在印面上 */
export function Mascot({ mood = "idle", className }: { mood?: Mood; className?: string }) {
  const cream = "#fdf7ee";
  return (
    <svg className={`cz-mascot mood-${mood}${className ? ` ${className}` : ""}`} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <rect x="23" y="3" width="18" height="11" rx="5" fill="var(--cinnabar-deep)" />
      <rect x="19" y="11" width="26" height="6" rx="2.5" fill="var(--cinnabar-deep)" />
      <rect x="7" y="15" width="50" height="45" rx="13" fill="var(--cinnabar)" />
      <rect x="11.5" y="19.5" width="41" height="36" rx="9" fill="none" stroke={cream} strokeOpacity="0.4" strokeWidth="1.5" />
      <circle cx="18.5" cy="43.5" r="3.6" fill="#f4a493" opacity="0.65" />
      <circle cx="45.5" cy="43.5" r="3.6" fill="#f4a493" opacity="0.65" />
      {mood === "happy" ? (
        <>
          <path d="M20.5 37.5q3.5-5 7 0M36.5 37.5q3.5-5 7 0" stroke={cream} strokeWidth="2.6" strokeLinecap="round" fill="none" />
          <path d="M26.5 43h11q0 6.5-5.5 6.5T26.5 43z" fill={cream} />
        </>
      ) : (
        <>
          <circle cx="24" cy="36" r="3.9" fill={cream} />
          <circle cx="40" cy="36" r="3.9" fill={cream} />
          <circle cx={mood === "think" ? 25 : 24.6} cy={mood === "think" ? 34.4 : 36.6} r="2.1" fill="var(--ink)" />
          <circle cx={mood === "think" ? 41 : 40.6} cy={mood === "think" ? 34.4 : 36.6} r="2.1" fill="var(--ink)" />
          {mood === "oops" ? (
            <>
              <circle cx="32" cy="46.5" r="2.6" fill="none" stroke={cream} strokeWidth="2.2" />
              <path d="M53.5 19c1.8 2.6 2.6 4.3 2.6 5.4a2.6 2.6 0 0 1-5.2 0c0-1.1.8-2.8 2.6-5.4z" fill="#9cc3d4" />
            </>
          ) : mood === "think" ? (
            <path d="M28.5 46.5h7" stroke={cream} strokeWidth="2.4" strokeLinecap="round" />
          ) : (
            <path d="M27.5 44.5q4.5 4 9 0" stroke={cream} strokeWidth="2.4" strokeLinecap="round" fill="none" />
          )}
        </>
      )}
    </svg>
  );
}
