import { useCallback, useEffect, useMemo, useState } from "react";
import "./cysd.css";
import Game from "./Game";
import type { BandId, CysdData } from "./types";

/**
 * 成語數獨（/cysd）：三個年段、各 12 關。關卡資料在 /cysd/levels.json（scripts/build_cysd.py 產生），
 * 執行期才下載，不打包進首頁與其他應用的 JavaScript。
 * 進度只存在這台裝置的 localStorage，不需要登入、不送到伺服器。
 * 網址可以帶 ?band=mid&level=3 直接打開某一關（給老師分享、截圖檢查用）。
 */

const STORE = "cysd-v1";

interface Saved {
  band: BandId;
  current: Record<BandId, number>;
  solved: Record<string, { hints: number; at: string }>;
  /** 每一關按了幾次「換一個盤面」 */
  variants: Record<string, number>;
  zhuyin: Partial<Record<BandId, boolean>>;
}

const EMPTY: Saved = { band: "low", current: { low: 0, mid: 0, high: 0 }, solved: {}, variants: {}, zhuyin: {} };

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
function applyQuery(saved: Saved, data: CysdData): Saved {
  const q = new URLSearchParams(window.location.search);
  const band = data.bands.find((b) => b.id === q.get("band"));
  if (!band) return saved;
  const n = Number(q.get("level"));
  const level = Number.isInteger(n) && n >= 1 && n <= band.levels.length ? n - 1 : saved.current[band.id];
  return { ...saved, band: band.id, current: { ...saved.current, [band.id]: level } };
}

export default function CysdApp() {
  const [data, setData] = useState<CysdData | null>(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<Saved>(loadSaved);
  /** 「換一個盤面」或「再玩一次」時加一，讓 Game 重新開始 */
  const [round, setRound] = useState(0);
  /** 正在重玩的關卡：已經解開的關卡按「換一個盤面」後，要出新的題目，而不是直接擺出答案。換關或換年段時清掉 */
  const [replaying, setReplaying] = useState<string | null>(null);

  useEffect(() => {
    document.title = "成語數獨 · 國語學習樂園";
    fetch("/cysd/levels.json")
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<CysdData>;
      })
      .then((d) => {
        setData(d);
        setSaved((s) => applyQuery(s, d));
      })
      .catch(() => setError("關卡資料下載失敗，請檢查網路後重新整理頁面。"));
  }, []);

  const update = useCallback((fn: (s: Saved) => Saved) => {
    setSaved((s) => {
      const next = fn(s);
      persist(next);
      return next;
    });
  }, []);

  const band = data?.bands.find((b) => b.id === saved.band) ?? data?.bands[0];
  const levelIndex = band ? Math.min(saved.current[band.id] ?? 0, band.levels.length - 1) : 0;
  const level = band?.levels[levelIndex];
  const zhuyin = band ? (saved.zhuyin[band.id] ?? band.zhuyin) : false;
  const solvedCount = useMemo(
    () => (band ? band.levels.filter((l) => saved.solved[l.id]).length : 0),
    [band, saved.solved],
  );

  const goLevel = (i: number) => {
    if (!band) return;
    update((s) => ({ ...s, current: { ...s.current, [band.id]: i } }));
    setReplaying(null);
    setRound((r) => r + 1);
  };

  if (error) return <div className="cz-loading cz-error">{error}</div>;
  if (!data || !band || !level) return <div className="cz-loading">正在準備盤面…</div>;

  const variant = saved.variants[level.id] || 0;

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
        {data.bands.map((b) => (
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
              {b.levels.filter((l) => saved.solved[l.id]).length}／{b.levels.length} 關
            </span>
          </button>
        ))}
      </nav>

      <nav className="cz-levels" aria-label={`${band.name}的關卡`}>
        <ol>
          {band.levels.map((l, i) => {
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
          {band.name}已解開 <strong>{solvedCount}</strong>／{band.levels.length} 關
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
        hasNext={levelIndex + 1 < band.levels.length}
        onToggleZhuyin={() => update((s) => ({ ...s, zhuyin: { ...s.zhuyin, [band.id]: !zhuyin } }))}
        onSolved={(hints) =>
          update((s) => ({ ...s, solved: { ...s.solved, [level.id]: { hints, at: new Date().toISOString() } } }))
        }
        onNext={() => {
          goLevel((levelIndex + 1) % band.levels.length);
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
