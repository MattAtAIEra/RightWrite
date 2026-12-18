/**
 * 關卡地圖：一章 24 關（剛好是一個關卡資料檔），沿著一條蛇行的小路排列。
 * 過了的關卡是綠色、下面有梅花和主角成語；下一個要玩的關卡是硃砂色；後面的關卡先鎖住（規則在 progress.ts 的 isUnlocked）。
 */
import { useEffect, useState } from "react";
import { Blossoms, Icon, Mascot } from "./Icons";
import { blossoms, firstUnsolved, isUnlocked, levelId, solvedCount, type Saved } from "./progress";
import type { BandMeta, Level } from "./types";

const ROW_H = 120; // 每一排的高度（SVG 單位；一欄寬 100）

function useColumns() {
  const query = "(min-width: 700px)";
  const [wide, setWide] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const on = () => setWide(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return wide ? 6 : 4;
}

interface Props {
  band: BandMeta;
  saved: Saved;
  pageSize: number;
  chapter: number;
  /** 這一章的關卡資料；還沒下載完是 undefined（先畫地圖，成語名稱晚一點出現） */
  levels?: Level[];
  /** 從遊戲畫面回來時，剛剛玩的那一關 */
  current: number;
  onChapter: (chapter: number) => void;
  onPlay: (level: number) => void;
  onHome: () => void;
}

export default function LevelMap({ band, saved, pageSize, chapter, levels, current, onChapter, onPlay, onHome }: Props) {
  const cols = useColumns();
  const [locked, setLocked] = useState<number | null>(null);
  const first = chapter * pageSize;
  const count = Math.min(pageSize, band.levels - first);
  const next = firstUnsolved(saved, band.id, band.levels);
  const done = solvedCount(saved, band.id);
  const rows = Math.ceil(count / cols);

  const points = Array.from({ length: count }, (_, j) => {
    const row = Math.floor(j / cols);
    const c = j % cols;
    const x = row % 2 === 0 ? c : cols - 1 - c;
    return { x: x * 100 + 50, y: row * ROW_H + ROW_H / 2, edgeRight: x === cols - 1 };
  });
  const solvedAt = (j: number) => !!saved.solved[levelId(band.id, first + j)];

  const segments = points.slice(1).map((p, j) => {
    const a = points[j];
    const d =
      a.y === p.y
        ? `M${a.x} ${a.y}L${p.x} ${p.y}`
        : `M${a.x} ${a.y}C${a.x + (a.edgeRight ? 62 : -62)} ${a.y} ${p.x + (a.edgeRight ? 62 : -62)} ${p.y} ${p.x} ${p.y}`;
    return { d, walked: solvedAt(j) && solvedAt(j + 1) };
  });

  const message =
    locked !== null
      ? `先過第 ${next + 1} 關，第 ${locked + 1} 關才會打開喔！`
      : next >= band.levels
        ? `${band.name}全部過關了！點任何一關都可以再玩。`
        : next < first || next >= first + count
          ? `已經過了 ${done} 關。下一關是第 ${next + 1} 關，在第 ${Math.floor(next / pageSize) + 1} 章。`
          : `已經過了 ${done} 關。點硃砂色的第 ${next + 1} 關，繼續往前走！`;

  return (
    <div className="cz-screen cz-map">
      <header className="cz-topbar">
        <div className="cz-topbar-side">
          <button type="button" className="cz-icon-btn labeled" onClick={onHome}>
            <Icon name="home" />
            <span>年級</span>
          </button>
        </div>
        <div className="cz-topbar-title">
          <p className="cz-topbar-band">{band.name}</p>
          <h1>關卡地圖</h1>
        </div>
        <div className="cz-topbar-side end" />
      </header>

      {band.pages > 1 && (
        <nav className="cz-chapters" aria-label="換一章">
          <button
            type="button"
            className="cz-icon-btn"
            aria-label="上一章"
            disabled={chapter === 0}
            onClick={() => {
              setLocked(null);
              onChapter(chapter - 1);
            }}
          >
            <Icon name="prev" />
          </button>
          <p>
            <strong>第 {chapter + 1} 章</strong>
            <span>
              第 {first + 1}～{first + count} 關，共 {band.pages} 章
            </span>
          </p>
          <button
            type="button"
            className="cz-icon-btn flip"
            aria-label="下一章"
            disabled={chapter + 1 >= band.pages}
            onClick={() => {
              setLocked(null);
              onChapter(chapter + 1);
            }}
          >
            <Icon name="prev" />
          </button>
        </nav>
      )}

      <main className="cz-trail-wrap">
        <div className="cz-trail" style={{ aspectRatio: `${cols * 100} / ${rows * ROW_H}` }}>
          <svg className="cz-trail-path" viewBox={`0 0 ${cols * 100} ${rows * ROW_H}`} aria-hidden="true" focusable="false">
            {segments.map((s, j) => (
              <path key={j} d={s.d} className={s.walked ? "walked" : ""} />
            ))}
          </svg>
          <ol className="cz-trail-stops" aria-label={`第 ${chapter + 1} 章的關卡`}>
          {points.map((p, j) => {
            const i = first + j;
            const record = saved.solved[levelId(band.id, i)];
            const open = isUnlocked(saved, band.id, i, band.levels);
            const isNext = i === next;
            const state = record ? "done" : isNext ? "next" : open ? "open" : "locked";
            const idiom = record ? levels?.[j]?.words[0]?.idiom : undefined;
            const label = `第 ${i + 1} 關${record ? `，過關了${idiom ? `，主角成語是${idiom}` : ""}，${blossoms(record.hints)} 朵梅花` : isNext ? "，下一關" : open ? "" : "，還沒打開"}`;
            return (
              <li
                key={i}
                className={`cz-stop ${state}${i === current ? " current" : ""}`}
                style={{ left: `${(p.x / (cols * 100)) * 100}%`, top: `${(p.y / (rows * ROW_H)) * 100}%` }}
              >
                <button
                  type="button"
                  aria-label={label}
                  aria-disabled={!open || undefined}
                  aria-current={i === current ? "true" : undefined}
                  onClick={() => (open ? onPlay(i) : setLocked(i))}
                >
                  <span className="cz-stop-no">{i + 1}</span>
                  {state === "locked" && (
                    <span className="cz-stop-lock">
                      <Icon name="lock" />
                    </span>
                  )}
                </button>
                {record ? (
                  <span className="cz-stop-label">
                    <Blossoms count={blossoms(record.hints)} label={false} />
                    {idiom && <span className="cz-stop-idiom">{idiom}</span>}
                  </span>
                ) : isNext ? (
                  <span className="cz-stop-label">{done ? "接著玩" : "開始"}</span>
                ) : null}
              </li>
            );
          })}
          </ol>
        </div>
      </main>

      <div className={`cz-guide map${locked !== null ? " tone-oops" : ""}`} role="status" aria-live="polite">
        <Mascot mood={locked !== null ? "oops" : "happy"} />
        <p className="cz-bubble">{message}</p>
      </div>
    </div>
  );
}
