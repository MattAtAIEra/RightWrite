/**
 * 遊戲畫面：盤面在畫面正中央，下面依序是印章娃娃（說題目和回饋）、字盤、工具按鈕。
 * 「怎麼玩」「提示」「答案卡」都是需要時才打開的面板（Sheet），蓋在盤面上，不會清掉填到一半的盤面。
 * 整關答對後換成通關畫面（Result）。盤面邏輯全部在 engine.ts 的 reducer。
 */
import { useEffect, useReducer, useRef, useState, type KeyboardEvent } from "react";
import { activeWord, charAt, initGame, reducer, seedFor, type GameEvent, type GameState } from "./engine";
import { Blossoms, Icon, Mascot, type Mood } from "./Icons";
import { blossoms, type SolvedRecord } from "./progress";
import RevealCard from "./RevealCard";
import Sheet from "./Sheet";
import type { BandMeta, Level } from "./types";
import { CharZy } from "./Zhuyin";

const NUMS = "①②③④⑤⑥⑦⑧⑨";
const TIER_NOTE: Record<Level["tier"], string> = {
  入門: "每個交叉成語先給兩個字。",
  進階: "每個交叉成語先給一個字。",
  挑戰: "字盤裡多放了兩個用不到的字。",
};

/** 有滑鼠的裝置（桌機、筆電）：鍵盤操作時焦點跟著格子走；觸控裝置不搶焦點，免得畫面跳動 */
const hasPointer = () => window.matchMedia("(hover: hover)").matches;
const reduceMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function wordLabel(level: Level, wi: number) {
  return NUMS[wi] + (level.words[wi].dir === "across" ? "橫" : "直");
}

interface Notice {
  text: string;
  mood: Mood;
  /** 答對的成語：對話框裡多一個「看答案卡」按鈕 */
  card?: number;
}

/** 上一個動作的結果要不要讓印章娃娃說出來；不用說的時候，對話框顯示正在填的成語的題目 */
function noticeOf(s: GameState, e: GameEvent): Notice | null {
  switch (e.kind) {
    case "word-solved":
      return { text: `答對了！「${s.level.words[e.word].idiom}」`, mood: "happy", card: e.word };
    case "word-wrong":
      return { text: `${wordLabel(s.level, e.word)}的四格填滿了，可是有字不對。按「檢查」看看是哪一格。`, mood: "oops" };
    case "checked":
      return e.wrong
        ? { text: `有 ${e.wrong} 格不對，已經用紅色虛線圈起來。`, mood: "oops" }
        : { text: "目前填的字都對，繼續加油！", mood: "happy" };
    case "nothing-to-fill":
      return { text: "沒有要填的格子了。", mood: "think" };
    case "reset":
      return { text: "清空了，從頭再來一次。", mood: "idle" };
    default:
      return null;
  }
}

type Panel = null | "help" | "hint" | { card: number };

interface Props {
  band: BandMeta;
  level: Level;
  index: number;
  variant: number;
  alreadySolved: boolean;
  record?: SolvedRecord;
  zhuyin: boolean;
  hasNext: boolean;
  onToggleZhuyin: () => void;
  onSolved: (hints: number) => void;
  onNext: () => void;
  onReplay: () => void;
  onHome: () => void;
  onMap: () => void;
}

export default function Game(props: Props) {
  const { band, level, index, zhuyin } = props;
  const [s, dispatch] = useReducer(reducer, undefined, () =>
    initGame(level, seedFor(level.id, props.variant), props.alreadySolved),
  );
  /** 已經讀過的回饋：換格子、換成語之後，印章娃娃改回說題目 */
  const [dismissed, setDismissed] = useState<GameEvent>(s.event);
  const [panel, setPanel] = useState<Panel>(null);
  // 打開時就已經過關（從關卡地圖點過關的關卡）：直接顯示通關畫面。只看第一次的值，
  // 因為這一關剛過關時父元件會把 alreadySolved 改成 true，那時還要播蓋章動畫
  const [wasSolved] = useState(props.alreadySolved);
  const [showResult, setShowResult] = useState(props.alreadySolved);
  // onSolved 是父元件每次重畫都會換新的函式：放進 ref，effect 才不會因為它而重跑、重複記進度
  const onSolvedRef = useRef(props.onSolved);
  useEffect(() => {
    onSolvedRef.current = props.onSolved;
  });
  const reported = useRef(false);

  // 通關：記進度（只記一次），等主角成語的格子依序亮完，再換成通關畫面
  useEffect(() => {
    if (s.event.kind !== "level-solved" || reported.current) return;
    reported.current = true;
    onSolvedRef.current(s.hints);
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    const t = window.setTimeout(() => setShowResult(true), reduceMotion() ? 0 : 1200);
    return () => window.clearTimeout(t);
  }, [s.event, s.hints]);

  const focusSelected = () => {
    if (!hasPointer()) return;
    window.requestAnimationFrame(() => {
      document.querySelector<HTMLButtonElement>(".cz-cell.selected")?.focus({ preventScroll: true });
    });
  };

  /** 換格子、換成語時，印章娃娃改回說題目 */
  const select = (action: Parameters<typeof dispatch>[0]) => {
    setDismissed(s.event);
    dispatch(action);
  };
  // 上一個動作的結果（例如答對、有錯字）要不要讓印章娃娃說出來
  const notice = s.event === dismissed ? null : noticeOf(s, s.event);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (s.solved || s.selected === null) return;
    const moves: Record<string, [number, number, "across" | "down"]> = {
      ArrowUp: [-1, 0, "down"],
      ArrowDown: [1, 0, "down"],
      ArrowLeft: [0, -1, "across"],
      ArrowRight: [0, 1, "across"],
    };
    if (moves[e.key]) {
      e.preventDefault();
      const [dr, dc, dir] = moves[e.key];
      select({ type: "move", dr, dc, dir });
    } else if (/^[0-9]$/.test(e.key)) {
      e.preventDefault();
      dispatch({ type: "place-nth", n: e.key === "0" ? 9 : Number(e.key) - 1 });
    } else if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      select({ type: "toggle-dir" });
    } else if (e.key === "Backspace" || e.key === "Delete") {
      e.preventDefault();
      dispatch({ type: "erase" });
    } else {
      return;
    }
    focusSelected();
  };

  const aw = activeWord(s);
  const activeKeys = aw === null ? [] : s.model.wordCells[aw];
  const mainKeys = s.model.wordCells[0];
  const solvedWords = s.solvedWords.filter(Boolean).length;
  const hints = wasSolved ? (props.record?.hints ?? 0) : s.hints;
  let keyNo = 0;

  const topbar = (
    <header className="cz-topbar">
      <div className="cz-topbar-side">
        <button type="button" className="cz-icon-btn labeled" onClick={props.onHome}>
          <Icon name="home" />
          <span>年級</span>
        </button>
        <button type="button" className="cz-icon-btn labeled" onClick={props.onMap}>
          <Icon name="map" />
          <span>關卡</span>
        </button>
      </div>
      <div className="cz-topbar-title">
        <p className="cz-topbar-band">{band.name}</p>
        <h1>第 {index + 1} 關</h1>
        <div className="cz-pips" role="img" aria-label={`這一關有 ${level.words.length} 個成語，答對 ${solvedWords} 個`}>
          {level.words.map((w, wi) => (
            <span key={w.id} className={`cz-pip${wi === 0 ? " main" : ""}${s.solvedWords[wi] ? " done" : ""}`} />
          ))}
        </div>
      </div>
      <div className="cz-topbar-side end">
        <button type="button" className="cz-icon-btn labeled" onClick={() => setPanel("help")}>
          <Icon name="help" />
          <span>怎麼玩</span>
        </button>
        <button
          type="button"
          className="cz-icon-btn labeled cz-zy-toggle"
          aria-pressed={zhuyin}
          aria-label={`注音${zhuyin ? "（開）" : "（關）"}`}
          onClick={props.onToggleZhuyin}
        >
          <span className="cz-zy-glyph" aria-hidden="true">
            ㄅ
          </span>
          <span aria-hidden="true">注音{zhuyin ? "開" : "關"}</span>
        </button>
      </div>
    </header>
  );

  const panels = (
    <>
      <Sheet open={panel === "help"} title="怎麼玩" onClose={() => setPanel(null)}>
        <HowTo level={level} />
      </Sheet>
      <Sheet
        open={panel === "hint"}
        title="提示"
        onClose={() => setPanel(null)}
        footer={
          <div className="cz-hint-foot">
            <button
              type="button"
              className="cz-btn primary"
              disabled={s.solved}
              onClick={() => {
                setPanel(null);
                dispatch({ type: "fill" });
                focusSelected();
              }}
            >
              <Icon name="bulb" />
              幫我填一格
            </button>
            <p className="cz-muted">沒用「填一格」就過關，可以拿到三朵梅花。</p>
          </div>
        }
      >
        <p className="cz-sheet-lead">想不出是哪一個成語？點一個題目，就會跳到那個成語去填。</p>
        <ol className="cz-clue-list">
          {level.words.map((w, wi) => {
            const solved = s.solvedWords[wi];
            const pattern = s.model.wordCells[wi].map((k) => charAt(s, k) || "□").join("");
            return (
              <li key={w.id}>
                <button
                  type="button"
                  className={`cz-clue${wi === 0 ? " is-main" : ""}${solved ? " is-solved" : ""}${wi === aw ? " is-active" : ""}`}
                  onClick={() => {
                    if (solved) {
                      setPanel({ card: wi });
                      return;
                    }
                    setPanel(null);
                    select({ type: "focus-word", word: wi });
                    focusSelected();
                  }}
                >
                  <span className="cz-badge">{wordLabel(level, wi)}</span>
                  <span className="cz-pattern">
                    {solved ? w.idiom : pattern}
                    {wi === 0 && <small>主角成語</small>}
                    {solved && (
                      <span className="cz-open">
                        <Icon name="book" />
                        看答案卡
                      </span>
                    )}
                  </span>
                  <span className="cz-clue-text">{solved ? w.explain || w.clue : w.clue}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </Sheet>
      <Sheet
        open={typeof panel === "object" && panel !== null}
        title="答案卡"
        wide
        onClose={() => setPanel(null)}
        footer={
          <button type="button" className="cz-btn primary" onClick={() => setPanel(null)}>
            {s.solved ? "關閉" : "回到盤面繼續填"}
          </button>
        }
      >
        {typeof panel === "object" && panel !== null && (
          <RevealCard key={level.words[panel.card].id} word={level.words[panel.card]} seal="答對" stamp={!s.solved} />
        )}
      </Sheet>
    </>
  );

  if (showResult) {
    return (
      <div className="cz-screen cz-game">
        {topbar}
        <Result
          level={level}
          index={index}
          hints={hints}
          fresh={!wasSolved}
          hasNext={props.hasNext}
          onNext={props.onNext}
          onReplay={props.onReplay}
          onMap={props.onMap}
        />
        {panels}
      </div>
    );
  }

  const activeW = aw === null ? null : level.words[aw];

  return (
    <div className="cz-screen cz-game">
      {topbar}
      <main
        className={`cz-play${level.rows >= 5 && level.rows >= level.cols ? " tall" : ""}`}
        style={{ ["--cols" as string]: level.cols, ["--rows" as string]: level.rows }}
      >
        <div className="cz-board-wrap">
          <div
            className={`cz-board${s.solved ? " is-solved" : ""}${zhuyin ? " with-zy" : ""}`}
            role="grid"
            aria-label="成語盤面"
            onKeyDown={onKeyDown}
          >
            {s.model.order.map((k) => {
              const cell = s.model.cells[k];
              const done = cell.words.some((wi) => s.solvedWords[wi]);
              const ch = charAt(s, k);
              const classes = [
                "cz-cell",
                mainKeys.includes(k) && "in-main",
                s.given[k] && "given",
                done && "done",
                s.hinted[k] && !done && "hinted",
                s.wrong[k] && !done && "wrong",
                activeKeys.includes(k) && "active",
                !s.solved && k === s.selected && "selected",
              ]
                .filter(Boolean)
                .join(" ");
              const belongs = cell.words.map((wi) => wordLabel(level, wi)).join("與");
              return (
                <button
                  key={k}
                  type="button"
                  role="gridcell"
                  className={classes}
                  tabIndex={k === s.selected || (s.selected === null && k === s.model.order[0]) ? 0 : -1}
                  style={{
                    gridRow: cell.r + 1,
                    gridColumn: cell.c + 1,
                    ["--i" as string]: Math.max(0, mainKeys.indexOf(k)),
                  }}
                  aria-label={`第 ${cell.r + 1} 列第 ${cell.c + 1} 行，屬於${belongs}，${ch || "空白"}${s.given[k] ? "（題目給的）" : ""}${done ? "，已答對" : ""}`}
                  onClick={() => {
                    if (s.solved) return;
                    if (done && cell.words.every((wi) => s.solvedWords[wi])) {
                      // 已經答對的成語：點一下再看它的答案卡
                      setPanel({ card: cell.words[cell.words.length - 1] });
                      return;
                    }
                    select({ type: "select", key: k, preferDir: null });
                  }}
                >
                  {cell.start !== null && (
                    <span className="cz-num" aria-hidden="true">
                      {cell.start + 1}
                    </span>
                  )}
                  <CharZy ch={ch} zy={aw !== null && cell.zyBy[aw] ? cell.zyBy[aw] : cell.zy} show={zhuyin} />
                </button>
              );
            })}
          </div>
        </div>

        <div className={`cz-guide${notice ? ` tone-${notice.mood}` : ""}`} role="status" aria-live="polite">
          <Mascot mood={notice?.mood ?? (s.solved ? "happy" : "idle")} />
          <div className="cz-bubble">
            {notice ? (
              <>
                <p>{notice.text}</p>
                {notice.card !== undefined && (
                  <button type="button" className="cz-btn small" onClick={() => setPanel({ card: notice.card! })}>
                    <Icon name="book" />
                    看答案卡
                  </button>
                )}
              </>
            ) : s.solved ? (
              <p>全部答對了！</p>
            ) : activeW ? (
              <>
                <p className="cz-bubble-tag">
                  <span className={`cz-badge${aw === 0 ? " main" : ""}`}>{wordLabel(level, aw!)}</span>
                  {aw === 0 ? "主角成語" : "交叉成語"}
                </p>
                <p className="cz-bubble-clue">{activeW.clue}</p>
              </>
            ) : (
              <p>點一個空格，開始填字。</p>
            )}
          </div>
        </div>

        <div className="cz-tray" aria-label="字盤：可以填的字">
          {s.tiles.map((tile, t) => {
            const used = s.tileAt[t] !== null;
            const label = !used && keyNo < 10 ? String((keyNo + 1) % 10) : null;
            if (!used) keyNo++;
            return (
              <button
                key={t}
                type="button"
                className={`cz-tile${used ? " used" : ""}${zhuyin ? " with-zy" : ""}`}
                disabled={used || s.solved}
                aria-label={used ? `「${tile.ch}」已經用掉了` : `填入「${tile.ch}」${label ? `（鍵盤 ${label}）` : ""}`}
                onClick={() => {
                  dispatch({ type: "place", tile: t });
                  focusSelected();
                }}
              >
                {label && <kbd>{label}</kbd>}
                <CharZy ch={tile.ch} zy={tile.zy} show={zhuyin} />
              </button>
            );
          })}
          <button
            type="button"
            className="cz-tile erase"
            disabled={s.solved}
            aria-label="擦掉選到的格子"
            onClick={() => {
              dispatch({ type: "erase" });
              focusSelected();
            }}
          >
            <Icon name="eraser" />
            <span aria-hidden="true">擦掉</span>
          </button>
        </div>

        <nav className="cz-tools" aria-label="工具">
          <ToolButton icon="bulb" label="提示" onClick={() => setPanel("hint")} disabled={s.solved} />
          <ToolButton icon="check" label="檢查" onClick={() => dispatch({ type: "check" })} disabled={s.solved} />
          <ToolButton icon="reset" label="清空" onClick={() => dispatch({ type: "reset" })} disabled={s.solved} />
          <ToolButton icon="dice" label="換盤面" onClick={props.onReplay} />
        </nav>
      </main>
      {panels}
    </div>
  );
}

function ToolButton({ icon, label, onClick, disabled }: { icon: Parameters<typeof Icon>[0]["name"]; label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" className="cz-tool" onClick={onClick} disabled={disabled}>
      <span className="cz-tool-icon">
        <Icon name={icon} />
      </span>
      <span className="cz-tool-label">{label}</span>
    </button>
  );
}

/** 通關畫面：印章、梅花評等、這一關每個成語的答案卡（主角成語先開）。
 * 「下一關」按鈕列在捲動區外面，固定在畫面最下方，答案卡再長也不用捲回去找。 */
function Result(props: {
  level: Level;
  index: number;
  hints: number;
  fresh: boolean;
  hasNext: boolean;
  onNext: () => void;
  onReplay: () => void;
  onMap: () => void;
}) {
  const { level, index, hints, fresh } = props;
  const [open, setOpen] = useState(0);
  const count = blossoms(hints);
  const nextRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (fresh) nextRef.current?.focus({ preventScroll: true });
  }, [fresh]);

  return (
    <>
      <main className={`cz-result${fresh ? " fresh" : ""}`}>
        <section className="cz-result-head">
          <div className="cz-result-seal" aria-hidden="true">
            通關
          </div>
          <div>
            <h2>第 {index + 1} 關過關了！</h2>
            <p className="cz-result-score">
              <Blossoms count={count} />
              <span>{hints ? `用了 ${hints} 次「填一格」` : "沒有用「填一格」"}</span>
            </p>
          </div>
        </section>

        <section className="cz-result-cards" aria-label="這一關的成語">
          <div className="cz-tabs" role="tablist" aria-label="選一個成語看答案卡">
            {level.words.map((w, wi) => (
              <button
                key={w.id}
                type="button"
                role="tab"
                aria-selected={open === wi}
                className={`cz-tab${wi === 0 ? " main" : ""}`}
                onClick={() => setOpen(wi)}
              >
                {w.idiom}
                {wi === 0 && <small>主角</small>}
              </button>
            ))}
          </div>
          <div className="cz-card" role="tabpanel">
            <RevealCard key={level.words[open].id} word={level.words[open]} seal={null} stamp={false} />
          </div>
        </section>
      </main>
      <footer className="cz-result-actions">
        <button ref={nextRef} type="button" className="cz-btn primary big" onClick={props.hasNext ? props.onNext : props.onMap}>
          {props.hasNext ? "下一關" : "看關卡地圖"}
          <Icon name="next" />
        </button>
        <button type="button" className="cz-btn quiet" onClick={props.onReplay}>
          <Icon name="dice" />
          換一個盤面再玩
        </button>
      </footer>
    </>
  );
}

function HowTo({ level }: { level: Level }) {
  return (
    <div className="cz-howto">
      <ol className="cz-steps">
        <li>
          盤面上有 {level.words.length} 個成語，橫的從左讀到右，直的從上讀到下。
          <span className="cz-swatch main" aria-hidden="true" />
          金色那一排是<strong>主角成語</strong>，一個字都不給。
        </li>
        <li>先點一個空格，再點下面字盤裡的字。每個字只能用一次，填錯了可以按「擦掉」。</li>
        {level.words.length > 1 && <li>兩個成語交叉的那一格，是它們共用的字。交叉的格子再點一次，可以在橫、直之間切換。</li>}
        <li>印章娃娃會告訴你正在填的成語是什麼意思。還是想不出來，就按「提示」。</li>
        <li>一個成語的四格填滿，馬上就知道對不對。答對了，可以看它的答案卡：情境圖、意思、例句，還能聽朗讀。</li>
      </ol>
      <section className="cz-legend">
        <h3>格子的顏色</h3>
        <ul>
          <li>
            <span className="cz-swatch main" aria-hidden="true" />
            金色：主角成語
          </li>
          <li>
            <span className="cz-swatch active" aria-hidden="true" />
            藍色：正在填的成語
          </li>
          <li>
            <span className="cz-swatch done" aria-hidden="true" />
            綠色：答對了
          </li>
          <li>
            <span className="cz-swatch wrong" aria-hidden="true" />
            紅色虛線圈：按「檢查」找到的錯字
          </li>
        </ul>
      </section>
      <p className="cz-muted">
        這一關是「{level.tier}」：{TIER_NOTE[level.tier]}
      </p>
      <p className="cz-muted cz-keys">鍵盤也能玩：方向鍵移動、數字鍵填字盤上的字、空白鍵切換橫直、Delete 擦掉。</p>
    </div>
  );
}
