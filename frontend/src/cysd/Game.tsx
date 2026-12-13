import { useEffect, useReducer, useRef, type KeyboardEvent } from "react";
import { activeWord, charAt, emptyCount, initGame, leftWords, reducer, seedFor, type GameState } from "./engine";
import RevealCard from "./RevealCard";
import type { Level } from "./types";
import { CharZy } from "./Zhuyin";

const NUMS = "①②③④⑤⑥⑦⑧⑨";
const TIER_NOTE: Record<Level["tier"], string> = {
  入門: "每個交叉成語先給兩個字",
  進階: "每個交叉成語先給一個字",
  挑戰: "字盤裡有兩個用不到的字",
};

const narrow = () => window.matchMedia("(max-width: 900px)").matches;
const reduceMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function wordLabel(level: Level, wi: number) {
  return NUMS[wi] + (level.words[wi].dir === "across" ? "橫" : "直");
}

function remainingText(s: GameState) {
  const left = leftWords(s);
  return left ? `還有 ${left} 個成語、${emptyCount(s)} 個空格。` : "";
}

/** 狀態列的文字，依上一個動作的結果決定 */
function statusOf(s: GameState): { text: string; tone: "" | "good" | "bad" } {
  const e = s.event;
  switch (e.kind) {
    case "start":
      return s.solved
        ? { text: "這一關已經解開了。點下面的成語可以再看答案卡；按「換一個盤面」可以再玩一次。", tone: "" }
        : { text: remainingText(s), tone: "" };
    case "word-solved": {
      const where = narrow() ? "答案卡在下面。" : "右邊是它的答案卡。";
      return { text: `答對了！「${s.level.words[e.word].idiom}」${where}${remainingText(s)}`, tone: "good" };
    }
    case "word-wrong":
      return { text: `${wordLabel(s.level, e.word)}的成語填滿了，可是有字不對。按「檢查」看看是哪一格。`, tone: "bad" };
    case "level-solved":
      return {
        text:
          s.level.words.length === 1
            ? `通關！這一關的成語「${s.level.words[0].idiom}」答對了。`
            : `通關！這一關的 ${s.level.words.length} 個成語都答對了，主角成語是「${s.level.words[0].idiom}」。`,
        tone: "good",
      };
    case "checked":
      return e.wrong
        ? { text: `有 ${e.wrong} 格不對，已經用紅色虛線圈起來。`, tone: "bad" }
        : { text: `目前填的都對。${remainingText(s)}`, tone: "" };
    case "nothing-to-fill":
      return { text: "", tone: "" };
    default:
      return { text: remainingText(s), tone: "" };
  }
}

interface Props {
  level: Level;
  index: number;
  variant: number;
  alreadySolved: boolean;
  record?: { hints: number };
  zhuyin: boolean;
  hasNext: boolean;
  onToggleZhuyin: () => void;
  onSolved: (hints: number) => void;
  onNext: () => void;
  onNewBoard: () => void;
}

export default function Game(props: Props) {
  const { level, index, zhuyin } = props;
  const [s, dispatch] = useReducer(reducer, undefined, () =>
    initGame(level, seedFor(level.id, props.variant), props.alreadySolved),
  );
  const sideRef = useRef<HTMLElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  // onSolved 是父元件每次重畫都會換新的函式：放進 ref，effect 才不會因為它而重跑、重複記進度
  const onSolvedRef = useRef(props.onSolved);
  useEffect(() => {
    onSolvedRef.current = props.onSolved;
  });
  const reported = useRef(false);

  // 通關：記進度（只記一次）；窄螢幕等盤面的動畫播完，再捲到答案卡
  useEffect(() => {
    if (s.event.kind !== "level-solved" || reported.current) return;
    reported.current = true;
    onSolvedRef.current(s.hints);
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    if (!narrow()) return;
    const t = window.setTimeout(
      () => sideRef.current?.scrollIntoView({ behavior: reduceMotion() ? "auto" : "smooth", block: "start" }),
      reduceMotion() ? 0 : 900,
    );
    return () => window.clearTimeout(t);
  }, [s.event, s.hints]);

  // 用鍵盤操作時，焦點跟著選到的格子走（觸控螢幕不搶焦點，免得手機跳出捲動）
  const focusSelected = () => {
    if (narrow()) return;
    window.requestAnimationFrame(() => {
      const el = document.querySelector<HTMLButtonElement>(".cz-cell.selected");
      el?.focus({ preventScroll: true });
    });
  };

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
      dispatch({ type: "move", dr, dc, dir });
    } else if (/^[0-9]$/.test(e.key)) {
      e.preventDefault();
      dispatch({ type: "place-nth", n: e.key === "0" ? 9 : Number(e.key) - 1 });
    } else if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      dispatch({ type: "toggle-dir" });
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
  const status = statusOf(s);
  let keyNo = 0;

  return (
    <main className="cz-stage">
      <section className="cz-board-panel" aria-labelledby="cz-level-title">
        <div className="cz-level-head">
          <h2 id="cz-level-title">第 {index + 1} 關</h2>
          <span className="cz-tier">
            {level.tier}：{TIER_NOTE[level.tier]}
          </span>
          <button type="button" className="cz-toggle" aria-pressed={zhuyin} onClick={props.onToggleZhuyin}>
            注音 {zhuyin ? "開" : "關"}
          </button>
        </div>
        <p className="cz-legend">
          <span className="cz-swatch" aria-hidden="true" />
          金色那一排是主角成語。先點一個空格，再點下面的字。
        </p>

        <div
          ref={boardRef}
          className={`cz-board${s.solved ? " is-solved" : ""}${zhuyin ? " with-zy" : ""}`}
          role="grid"
          aria-label="成語盤面"
          style={{ ["--cols" as string]: level.cols, ["--rows" as string]: level.rows }}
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
                  dispatch({ type: "select", key: k, preferDir: null });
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

        <div className="cz-tray" aria-label="可以填的字">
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
            onClick={() => {
              dispatch({ type: "erase" });
              focusSelected();
            }}
          >
            擦掉
          </button>
        </div>

        <p className={`cz-status ${status.tone}`} role="status" aria-live="polite">
          {status.text}
        </p>

        <div className="cz-tools">
          <button type="button" className="cz-btn quiet" disabled={s.solved} onClick={() => dispatch({ type: "fill" })}>
            填一格
          </button>
          <button type="button" className="cz-btn quiet" disabled={s.solved} onClick={() => dispatch({ type: "check" })}>
            檢查
          </button>
          <button type="button" className="cz-btn quiet" disabled={s.solved} onClick={() => dispatch({ type: "reset" })}>
            清空重來
          </button>
          <button type="button" className="cz-btn quiet" onClick={props.onNewBoard}>
            換一個盤面
          </button>
        </div>
        <p className="cz-keys">鍵盤：方向鍵移動、數字鍵填字盤上的字、空白鍵切換橫直、Delete 擦掉。</p>

        <section className="cz-clues" aria-labelledby="cz-clues-title">
          <h3 id="cz-clues-title">這一關的成語</h3>
          <ol className="cz-clue-list">
            {level.words.map((w, wi) => {
              const solved = s.solvedWords[wi];
              const pattern = s.model.wordCells[wi].map((k) => charAt(s, k) || "□").join("");
              const isOpen = s.opened === wi;
              return (
                <li key={w.id}>
                  <button
                    type="button"
                    className={`cz-clue${w.role === "main" ? " is-main" : ""}${solved ? " is-solved" : ""}${wi === aw ? " is-active" : ""}`}
                    onClick={() => {
                      if (solved) {
                        dispatch({ type: "open", word: wi });
                        if (narrow()) sideRef.current?.scrollIntoView({ block: "start" });
                        return;
                      }
                      dispatch({ type: "focus-word", word: wi });
                      focusSelected();
                    }}
                  >
                    <span className="cz-badge">{wordLabel(level, wi)}</span>
                    <span className="cz-pattern">
                      {solved ? w.idiom : pattern}
                      <small>{w.role === "main" ? "主角成語" : "交叉成語"}</small>
                      {solved && (
                        <span className="cz-open">
                          {isOpen ? (narrow() ? "（下面正在顯示）" : "（右邊正在顯示）") : "看答案卡"}
                        </span>
                      )}
                    </span>
                    <span className="cz-clue-text">{solved ? w.explain || w.clue : `線索：${w.clue}`}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </section>
      </section>

      <section className="cz-side" ref={sideRef} aria-live="polite">
        {s.opened === null ? (
          <Intro level={level} />
        ) : (
          <RevealCard
            key={`${level.words[s.opened].id}`}
            word={level.words[s.opened]}
            levelDone={s.solved && s.opened === 0}
            stamp={s.justSolved || !s.solved}
            solved={s.solved}
            hints={s.solved ? (props.record?.hints ?? s.hints) : 0}
            hasNext={props.hasNext}
            onNext={props.onNext}
            onAgain={props.onNewBoard}
            onBack={() => boardRef.current?.scrollIntoView({ block: "center" })}
          />
        )}
      </section>
    </main>
  );
}

function Intro({ level }: { level: Level }) {
  return (
    <article className="cz-sheet">
      <h3>怎麼玩</h3>
      <ol className="cz-rules">
        <li>盤面上有 {level.words.length} 個成語。橫的從左讀到右，直的從上讀到下。金色那一排是主角成語。</li>
        {level.words.length > 1 && <li>兩個成語交叉的那一格，是它們共用的字。先從已經有字的成語下手，再推出交叉的字。</li>}
        <li>點一個空格，再點字盤上的字。每個字只能用一次；交叉的格子再點一次，可以切換橫、直。</li>
        <li>不知道是什麼成語？看「這一關的成語」裡的線索。</li>
      </ol>
      <div className="cz-peek">
        {level.words.map((w, wi) => (
          <span key={w.id} className="cz-chip">
            {`${wordLabel(level, wi)}\u3000○○○○`}
          </span>
        ))}
      </div>
      <p className="cz-muted">每答對一個成語，這裡就會出現它的答案卡：意思、例句，主角成語還有故事。</p>
    </article>
  );
}

