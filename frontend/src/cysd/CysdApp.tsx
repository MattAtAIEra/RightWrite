import { useCallback, useEffect, useState } from "react";
import "./cysd.css";
import Game from "./Game";
import type { BandId, BandsIndex, Level, LevelPage } from "./types";

/**
 * 成語數獨（/cysd）：一二、三四、五六年級與全區。關卡資料由 scripts/build_cysd.py 產生：
 * /cysd/bands.json 是各區的關卡數與頁數，/cysd/<band>-<page>.json 是一頁 24 關的資料，切換到那一頁時才下載
 * （全區有五百多關，整包下載太大）。都不打包進首頁與其他應用的 JavaScript。
 * 進度只存在這台裝置的 localStorage，不需要登入、不送到伺服器。
 * 網址可以帶 ?band=mid&level=3 直接打開某一關（band 是 low、mid、high、all；給老師分享、截圖檢查用）。
 */

const STORE = "cysd-v2"; // v1 的關卡編號是 low-01，關卡改成自動分組後編號不同，不沿用

interface Saved {
  band: BandId;
  /** 每個區目前在第幾關（從 0 開始，跨頁連續編號） */
  current: Record<BandId, number>;
  solved: Record<string, { hints: number; at: string }>;
  /** 每一關按了幾次「換一個盤面」 */
  variants: Record<string, number>;
  zhuyin: Partial<Record<BandId, boolean>>;
}

const EMPTY: Saved = {
  band: "low",
  current: { low: 0, mid: 0, high: 0, all: 0 },
  solved: {},
  variants: {},
  zhuyin: {},
};

function loadSaved(): Saved {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE) || "{}");
    return { ...EMPTY, ...raw, current: { ...EMPTY.current, ...(raw.current || {}) } };
  } catch {
    return EMPTY; // 壞掉的紀錄就重新開始
  }
}

function persist(saved: Saved) {
  try {
    localStorage.setItem(STORE, JSON.stringify(saved));
  } catch {
    /* 無痕模式存不了：不記進度也能玩 */
  }
}

/** 網址參數 ?band=&level= 優先於上次的進度 */
function applyQuery(saved: Saved, index: BandsIndex): Saved {
  const q = new URLSearchParams(window.location.search);
  const band = index.bands.find((b) => b.id === q.get("band"));
  if (!band) return saved;
  const n = Number(q.get("level"));
  const level = Number.isInteger(n) && n >= 1 && n <= band.levels ? n - 1 : saved.current[band.id];
  return { ...saved, band: band.id, current: { ...saved.current, [band.id]: level } };
}

const solvedIn = (solved: Saved["solved"], band: BandId) =>
  Object.keys(solved).filter((id) => id.startsWith(`${band}-`)).length;

export default function CysdApp() {
  const [index, setIndex] = useState<BandsIndex | null>(null);
  /** 已經下載的頁：key 是「區-頁」 */
  const [pages, setPages] = useState<Record<string, Level[]>>({});
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<Saved>(loadSaved);
  /** 「換一個盤面」或「再玩一次」時加一，讓 Game 重新開始 */
  const [round, setRound] = useState(0);
  /** 正在重玩的關卡：已經解開的關卡按「換一個盤面」後，要出新的題目，而不是直接擺出答案。換關或換區時清掉 */
  const [replaying, setReplaying] = useState<string | null>(null);

  useEffect(() => {
    document.title = "成語數獨 · 國語學習樂園";
    fetch("/cysd/bands.json")
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<BandsIndex>;
      })
      .then((d) => {
        setIndex(d);
        setSaved((s) => applyQuery(s, d));
      })
      .catch(() => setError("關卡資料下載失敗，請檢查網路後重新整理頁面。"));
  }, []);

  const band = index?.bands.find((b) => b.id === saved.band) ?? index?.bands[0];
  const pageSize = index?.pageSize ?? 24;
  const levelIndex = band ? Math.min(saved.current[band.id] ?? 0, band.levels - 1) : 0;
  const pageNo = Math.floor(levelIndex / pageSize);
  const pageKey = band ? `${band.id}-${pageNo}` : "";
  const pageLevels = pages[pageKey];

  // 目前這一頁還沒下載就下載
  useEffect(() => {
    if (!band || pages[pageKey]) return;
    const file = `/cysd/${band.id}-${String(pageNo).padStart(2, "0")}.json`;
    let cancelled = false;
    fetch(file)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<LevelPage>;
      })
      .then((p) => {
        if (!cancelled) setPages((all) => ({ ...all, [pageKey]: p.levels }));
      })
      .catch(() => {
        if (!cancelled) setError("關卡資料下載失敗，請檢查網路後重新整理頁面。");
      });
    return () => {
      cancelled = true;
    };
  }, [band, pageKey, pageNo, pages]);

  const update = useCallback((fn: (s: Saved) => Saved) => {
    setSaved((s) => {
      const next = fn(s);
      persist(next);
      return next;
    });
  }, []);

  const zhuyin = band ? (saved.zhuyin[band.id] ?? band.zhuyin) : false;

  const goLevel = (i: number) => {
    if (!band) return;
    update((s) => ({ ...s, current: { ...s.current, [band.id]: i } }));
    setReplaying(null);
    setRound((r) => r + 1);
  };

  if (error) return <div className="cz-loading cz-error">{error}</div>;
  if (!index || !band || !pageLevels) return <div className="cz-loading">正在準備盤面…</div>;

  const level = pageLevels[levelIndex - pageNo * pageSize];
  if (!level) return <div className="cz-loading cz-error">找不到這一關。</div>;
  const variant = saved.variants[level.id] || 0;
  const firstOnPage = pageNo * pageSize;

  return (
    <div className="cz-page">
      <header className="cz-masthead">
        <a className="cz-back" href="/">
          ← 國語學習樂園
        </a>
        <div className="cz-brand">
          <h1 className="cz-wordmark" aria-label="成語數獨">
            {[..."成語數獨"].map((ch) => (
              <span key={ch} className="cz-box" aria-hidden="true">
                {ch}
              </span>
            ))}
          </h1>
          <p className="cz-sub">交叉的成語共用一個字。填完一個成語，就看它的意思和故事。</p>
        </div>
      </header>

      <nav className="cz-bands" aria-label="選擇年段">
        {index.bands.map((b) => (
          <button
            key={b.id}
            type="button"
            className="cz-band"
            aria-pressed={b.id === band.id}
            onClick={() => {
              update((s) => ({ ...s, band: b.id }));
              setReplaying(null);
              setRound((r) => r + 1);
            }}
          >
            <span className="cz-band-name">{b.name}</span>
            <span className="cz-band-count">
              {solvedIn(saved.solved, b.id)}／{b.levels} 關
            </span>
          </button>
        ))}
      </nav>

      <nav className="cz-levels" aria-label={`${band.name}的關卡`}>
        {band.pages > 1 && (
          <div className="cz-pager">
            <button type="button" className="cz-btn quiet" disabled={pageNo === 0} onClick={() => goLevel(firstOnPage - pageSize)}>
              ‹ 上一頁
            </button>
            <span className="cz-pager-no">
              第 {firstOnPage + 1}～{Math.min(firstOnPage + pageSize, band.levels)} 關（共 {band.levels} 關）
            </span>
            <button
              type="button"
              className="cz-btn quiet"
              disabled={pageNo + 1 >= band.pages}
              onClick={() => goLevel(firstOnPage + pageSize)}
            >
              下一頁 ›
            </button>
          </div>
        )}
        <ol>
          {pageLevels.map((l, j) => {
            const i = firstOnPage + j;
            const solved = !!saved.solved[l.id];
            return (
              <li key={l.id}>
                <button
                  type="button"
                  className={`cz-level${solved ? " is-solved" : ""}`}
                  aria-current={i === levelIndex ? "true" : undefined}
                  aria-label={`第 ${i + 1} 關${solved ? `，${l.words[0].idiom}，已解開` : ""}`}
                  onClick={() => goLevel(i)}
                >
                  <span className="cz-level-no">第 {i + 1} 關</span>
                  <span className="cz-level-word">{solved ? l.words[0].idiom : "○○○○"}</span>
                </button>
              </li>
            );
          })}
        </ol>
        <p className="cz-tally">
          {band.name}已解開 <strong>{solvedIn(saved.solved, band.id)}</strong>／{band.levels} 關，共 {band.idioms} 個成語
        </p>
      </nav>

      <Game
        key={`${level.id}-${variant}-${round}`}
        level={level}
        index={levelIndex}
        variant={variant}
        alreadySolved={!!saved.solved[level.id] && replaying !== level.id}
        record={saved.solved[level.id]}
        zhuyin={zhuyin}
        hasNext={levelIndex + 1 < band.levels}
        onToggleZhuyin={() => update((s) => ({ ...s, zhuyin: { ...s.zhuyin, [band.id]: !zhuyin } }))}
        onSolved={(hints) =>
          update((s) => ({ ...s, solved: { ...s.solved, [level.id]: { hints, at: new Date().toISOString() } } }))
        }
        onNext={() => {
          goLevel((levelIndex + 1) % band.levels);
          window.scrollTo({ top: 0 });
        }}
        onNewBoard={() => {
          update((s) => ({ ...s, variants: { ...s.variants, [level.id]: variant + 1 } }));
          setReplaying(level.id);
          setRound((r) => r + 1);
        }}
      />

      <footer className="cz-foot">
        <p>
          成語的注音、釋義、出處、例句、近義與反義取自
          <a href="https://dict.idioms.moe.edu.tw/" target="_blank" rel="noreferrer">
            教育部《成語典》
          </a>
          ，依
          <a href="https://creativecommons.org/licenses/by-nd/3.0/tw/" target="_blank" rel="noreferrer">
            創用CC 姓名標示-禁止改作 3.0 臺灣
          </a>
          授權使用，原文沒有改寫。
        </p>
        <p>給小朋友的白話解釋、例句和故事由本站另外撰寫；情境圖由 Google Gemini 繪製。</p>
      </footer>
    </div>
  );
}
