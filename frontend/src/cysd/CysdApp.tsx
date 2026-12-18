import { useCallback, useEffect, useState } from "react";
import "./cysd.css";
import Game from "./Game";
import Home from "./Home";
import LevelMap from "./LevelMap";
import { isSolved, loadSaved, persist, type Saved } from "./progress";
import type { BandId, BandMeta, BandsIndex, Level, LevelPage } from "./types";

/**
 * 成語數獨（/cysd）。像電玩一樣一步一個畫面（Matt 2026-12-19）：
 *
 *   選年級（/cysd） ──點年級──▶ 遊戲（/cysd?band=low&level=3） ◀──點關卡── 關卡地圖（/cysd?band=low）
 *
 * 箭頭是使用者點了什麼會換到哪個畫面。每個畫面有自己的網址（pushState），平板、手機的「返回」鍵會回到上一個畫面；
 * 用 query string 而不是 /cysd/xxx 路徑，因為 /cysd/bands.json、/cysd/media/ 已經用掉那個路徑。
 * ?band=mid&level=3 也是給老師分享的連結：直接打開那一關，不管它解鎖了沒有。
 *
 * 關卡資料由 scripts/build_cysd.py 產生：/cysd/bands.json 是各區的關卡數與頁數，
 * /cysd/<band>-<page>.json 是一頁 24 關（關卡地圖的一章），要用到那一頁時才下載。
 * 進度只存在這台裝置的 localStorage（progress.ts）。
 */

type Route = { screen: "home" } | { screen: "map"; band: BandId } | { screen: "play"; band: BandId; level: number };

const BANDS: readonly BandId[] = ["low", "mid", "high", "all"];

function parseRoute(search: string): Route {
  const q = new URLSearchParams(search);
  const band = BANDS.find((b) => b === q.get("band"));
  if (!band) return { screen: "home" }; // 沒有或不認得的 band：回到選年級，不把它寫進進度
  const n = Number(q.get("level"));
  if (q.has("level") && Number.isInteger(n) && n >= 1) return { screen: "play", band, level: n - 1 };
  return { screen: "map", band };
}

function routeUrl(r: Route): string {
  if (r.screen === "home") return "/cysd";
  if (r.screen === "map") return `/cysd?band=${r.band}`;
  return `/cysd?band=${r.band}&level=${r.level + 1}`;
}

/** 打開一關時記下來：關卡地圖預設翻到這一關所在的那一章 */
function withCurrent(saved: Saved, r: Route): Saved {
  if (r.screen !== "play" || saved.current[r.band] === r.level) return saved;
  return { ...saved, band: r.band, current: { ...saved.current, [r.band]: r.level } };
}

const TITLE = "成語數獨";

export default function CysdApp() {
  const [index, setIndex] = useState<BandsIndex | null>(null);
  /** 已經下載的頁：key 是「區-頁」 */
  const [pages, setPages] = useState<Record<string, Level[]>>({});
  const [error, setError] = useState("");
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.search));
  const [saved, setSaved] = useState<Saved>(() => withCurrent(loadSaved(), parseRoute(window.location.search)));
  /** 關卡地圖翻到第幾章；沒翻過就用上次玩的那一關所在的章 */
  const [chapters, setChapters] = useState<Partial<Record<BandId, number>>>({});
  /** 「換一個盤面」時加一，讓 Game 重新開始 */
  const [round, setRound] = useState(0);
  /** 正在重玩的關卡：已經解開的關卡按「換一個盤面」後，要出新的題目，而不是直接顯示通關畫面。換關時清掉 */
  const [replaying, setReplaying] = useState<string | null>(null);

  useEffect(() => {
    fetch("/cysd/bands.json")
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<BandsIndex>;
      })
      .then(setIndex)
      .catch(() => setError("關卡資料下載失敗，請檢查網路後重新整理頁面。"));
  }, []);

  // 瀏覽器的上一頁、下一頁
  useEffect(() => {
    const onPop = () => {
      const next = parseRoute(window.location.search);
      setRoute(next);
      setSaved((s) => withCurrent(s, next));
      setReplaying(null);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const update = useCallback((fn: (s: Saved) => Saved) => {
    setSaved((s) => {
      const next = fn(s);
      persist(next);
      return next;
    });
  }, []);

  const go = useCallback(
    (next: Route, replace = false) => {
      const url = routeUrl(next);
      if (replace) window.history.replaceState(null, "", url);
      else window.history.pushState(null, "", url);
      setRoute(next);
      setReplaying(null);
      update((s) => withCurrent(s, next));
      window.scrollTo({ top: 0 });
    },
    [update],
  );

  const band: BandMeta | undefined = route.screen === "home" ? undefined : index?.bands.find((b) => b.id === route.band);
  const pageSize = index?.pageSize ?? 24;
  const levelIndex = band && route.screen === "play" ? Math.min(route.level, band.levels - 1) : 0;
  const chapter = band ? (chapters[band.id] ?? Math.floor(Math.min(saved.current[band.id] ?? 0, band.levels - 1) / pageSize)) : 0;
  const pageNo = route.screen === "play" ? Math.floor(levelIndex / pageSize) : chapter;
  const pageKey = band ? `${band.id}-${pageNo}` : "";

  // 這個畫面要用的那一頁還沒下載就下載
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

  useEffect(() => {
    document.title =
      route.screen === "home" || !band
        ? `${TITLE} · 國語學習樂園`
        : route.screen === "map"
          ? `${band.name}關卡地圖 · ${TITLE}`
          : `${band.name}第 ${levelIndex + 1} 關 · ${TITLE}`;
  }, [route.screen, band, levelIndex]);

  if (error) {
    return (
      <div className="cz-loading cz-error" role="alert">
        <p>{error}</p>
        <button type="button" className="cz-btn quiet" onClick={() => window.location.reload()}>
          重新整理
        </button>
      </div>
    );
  }
  if (!index) return <div className="cz-loading">正在準備關卡…</div>;

  if (route.screen === "home" || !band) {
    return (
      <Home
        index={index}
        saved={saved}
        onPick={(b, level) => {
          update((s) => ({ ...s, band: b.id }));
          go({ screen: "play", band: b.id, level });
        }}
      />
    );
  }

  if (route.screen === "map") {
    return (
      <LevelMap
        band={band}
        saved={saved}
        pageSize={pageSize}
        chapter={chapter}
        levels={pages[pageKey]}
        current={saved.current[band.id] ?? 0}
        onChapter={(c) => setChapters((all) => ({ ...all, [band.id]: c }))}
        onPlay={(i) => go({ screen: "play", band: band.id, level: i })}
        onHome={() => go({ screen: "home" })}
      />
    );
  }

  const pageLevels = pages[pageKey];
  if (!pageLevels) return <div className="cz-loading">正在準備盤面…</div>;
  const level = pageLevels[levelIndex - pageNo * pageSize];
  if (!level) return <div className="cz-loading cz-error">找不到這一關。</div>;
  const variant = saved.variants[level.id] || 0;
  const zhuyin = saved.zhuyin[band.id] ?? band.zhuyin;
  const solved = isSolved(saved, band.id, levelIndex);

  return (
    <Game
      key={`${level.id}-${variant}-${round}`}
      band={band}
      level={level}
      index={levelIndex}
      variant={variant}
      alreadySolved={solved && replaying !== level.id}
      record={saved.solved[level.id]}
      zhuyin={zhuyin}
      hasNext={levelIndex + 1 < band.levels}
      onToggleZhuyin={() => update((s) => ({ ...s, zhuyin: { ...s.zhuyin, [band.id]: !zhuyin } }))}
      onSolved={(hints) =>
        update((s) => {
          // 重玩時保留比較好的成績（用比較少次「填一格」）
          const best = Math.min(hints, s.solved[level.id]?.hints ?? hints);
          return { ...s, solved: { ...s.solved, [level.id]: { hints: best, at: new Date().toISOString() } } };
        })
      }
      onNext={() => {
        const next = levelIndex + 1;
        setChapters((all) => ({ ...all, [band.id]: Math.floor(next / pageSize) }));
        go({ screen: "play", band: band.id, level: next }, true);
      }}
      onReplay={() => {
        update((s) => ({ ...s, variants: { ...s.variants, [level.id]: variant + 1 } }));
        setReplaying(level.id);
        setRound((r) => r + 1);
      }}
      onHome={() => go({ screen: "home" })}
      onMap={() => {
        setChapters((all) => ({ ...all, [band.id]: Math.floor(levelIndex / pageSize) }));
        go({ screen: "map", band: band.id });
      }}
    />
  );
}
