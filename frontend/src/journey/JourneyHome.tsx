/**
 * 改錯字神器的首頁：一冊課本的關卡地圖。
 *
 * 由上到下：
 *   1. 「接著玩」的那一關，和這一冊的兩個目標（每一關都過關、每一個字都改對）
 *   2. 整冊的關卡：一課一關，中間和最後是期中、期末、結業三個大關
 * 每一課底下排著這一課的字：還沒改對過的是淡淡的描紅，改對過的變成墨色。
 */
import { usePersonalization } from "../personalization/PersonalizationContext";
import ProfilePicker from "../personalization/ProfilePicker";
import RewardStrip from "../rewards/RewardStrip";
import { Icon } from "./Icons";
import { bestOf, collectedOf, isPassed, missingOf, nextStop, passedCount, type Journey } from "./progress";
import { markOf } from "./score";
import { bookChars, type PlayTarget, type Stop } from "./stops";
import type { BookHandle } from "./useBook";
import Wordmark from "./Wordmark";

interface Props {
  book: BookHandle;
  stops: Stop[];
  journey: Journey;
  onPlay: (target: PlayTarget) => void;
  onOpenBook: () => void;
  onOpenSettings: () => void;
  onOpenCustom: () => void;
  onOpenDashboard: () => void;
  onOpenStampBook: () => void;
  /** 今天的手寫辨識次數已經用完（見 dailyLimit.ts） */
  limitHit: boolean;
}

/** 評等印章：過關才有；還沒過關是一個等著蓋章的空格 */
export function MarkSeal({ percent, size = "md" }: { percent: number | null; size?: "md" | "lg" }) {
  const mark = percent === null ? null : markOf(percent);
  return mark ? (
    <span className={`rw-seal ${size}`}>{mark}</span>
  ) : (
    <span className={`rw-seal ${size} empty`} aria-hidden="true" />
  );
}

/** 一排字：改對過的是墨色，還沒改對過的是描紅 */
export function CharCells({ chars, journey, fresh }: { chars: readonly string[]; journey: Journey; fresh?: ReadonlySet<string> }) {
  return (
    <span className="rw-cells" aria-hidden="true">
      {chars.map((ch, i) => (
        <span
          key={ch}
          className={`rw-cell${journey.chars.has(ch) ? " inked" : ""}${fresh?.has(ch) ? " fresh" : ""}`}
          style={fresh?.has(ch) ? { animationDelay: `${0.5 + i * 0.08}s` } : undefined}
        >
          {ch}
        </span>
      ))}
    </span>
  );
}

export default function JourneyHome({
  book,
  stops,
  journey,
  onPlay,
  onOpenBook,
  onOpenSettings,
  onOpenCustom,
  onOpenDashboard,
  onOpenStampBook,
  limitHit,
}: Props) {
  const personalization = usePersonalization();
  const needsProfile = personalization.enabled && !personalization.activeProfile;
  const hasProfile = personalization.enabled && !!personalization.activeProfile;

  const topbar = (
    <div className="rw-topbar">
      <a className="rw-link-back" href="/">
        <Icon name="back" />
        國語學習樂園
      </a>
      <div className="rw-topbar-end">
        <button type="button" className="rw-chip-btn" onClick={onOpenBook} aria-label={`換課本，現在是${book.shortLabel}`}>
          <Icon name="book" size={18} />
          {book.shortLabel || "選課本"}
        </button>
        <button type="button" className="rw-icon-btn" onClick={onOpenSettings} aria-label="設定">
          <Icon name="gear" />
        </button>
      </div>
    </div>
  );

  if (!book.lessons) {
    return (
      <div className="rw-screen rw-home">
        {topbar}
        <Wordmark />
        {book.error ? (
          <div className="rw-notice" role="alert">
            <p>課本沒有載入成功，可能是網路斷了。</p>
            <button type="button" className="rw-btn" onClick={book.retry}>
              再載入一次
            </button>
          </div>
        ) : (
          <div className="loader">正在打開課本…</div>
        )}
      </div>
    );
  }

  const allChars = bookChars(book.lessons);
  const got = collectedOf(journey, allChars).length;
  const passed = passedCount(journey, stops);
  const started = Object.keys(journey.levels).length > 0;
  const next = nextStop(journey, stops);
  // 全部過關但還有字沒改對過：帶小朋友去缺字的那一課
  const collectStop = next ? null : stops.find((s) => s.kind === "lesson" && missingOf(journey, s.chars).length > 0) ?? null;
  const target = next ?? collectStop;
  const complete = !target;

  let heading: string;
  let line: string;
  let cta: string;
  if (!target) {
    heading = `${book.shortLabel} 結業了！`;
    line = `${stops.length} 關全部過關，${allChars.length} 個字全部改對。可以換下一冊課本繼續闖關。`;
    cta = "換一冊課本";
  } else if (!next) {
    const left = allChars.length - got;
    heading = `${stops.length} 關全部過關了！`;
    line = `還有 ${left} 個字沒改對過。${target.name}《${target.title}》就有 ${missingOf(journey, target.chars).length} 個。`;
    cta = `到${target.name}把字改對`;
  } else {
    heading = target.name;
    const have = collectedOf(journey, target.chars).length;
    // 一個字都還沒改對時不說「改對了 0 個」，那句話只會讓小朋友覺得自己落後
    const soFar = have > 0 ? `，你改對了 ${have} 個。` : "，等你一個一個改對。";
    line =
      target.kind === "lesson"
        ? `這一課有 ${target.chars.length} 個字${soFar}`
        : `${target.title}的字混在一起考，一共 ${target.chars.length} 個字${soFar}`;
    const tried = bestOf(journey, target) !== null;
    cta = !started
      ? `從${target.name}開始`
      : tried
        ? `再挑戰${target.name}`
        : target.kind === "lesson"
          ? `接著玩${target.name}`
          : `挑戰${target.name}`;
  }
  // 大格子裡的字：這一關第一個還沒改對過的字（描紅）；都改對了就放第一個字
  const tileMissing = target ? missingOf(journey, target.chars)[0] : undefined;
  const tileChar = target?.kind === "lesson" ? tileMissing ?? target.chars[0] : undefined;

  return (
    <div className="rw-screen rw-home">
      {topbar}
      <Wordmark />

      {personalization.enabled && <ProfilePicker />}
      {needsProfile && (
        <p className="rw-notice inline" role="status">
          先選一位小朋友，或按「新增」加一位，再開始闖關。
        </p>
      )}

      {limitHit && (
        <p className="rw-notice inline" role="status">
          今天的辨識次數用完了，明天再來闖關。過關的紀錄都還在。
        </p>
      )}

      <section className={`rw-next${complete ? " complete" : ""}`} aria-label="接著玩">
        <div className="rw-next-main">
          {complete ? (
            <span className="rw-seal xl">結業</span>
          ) : tileChar ? (
            <span className={`rw-tile${tileMissing ? "" : " inked"}`} aria-hidden="true">
              {tileChar}
            </span>
          ) : (
            <span className="rw-tile boss" aria-hidden="true">
              關
            </span>
          )}
          <div className="rw-next-text">
            <h2>
              {heading}
              {next?.kind === "lesson" && <span>{next.title}</span>}
            </h2>
            <p>{line}</p>
            <button
              type="button"
              className="rw-btn primary big"
              disabled={needsProfile}
              onClick={() => (target ? onPlay(target) : onOpenBook())}
            >
              {cta}
            </button>
          </div>
        </div>

        <div className="rw-goal">
          <p className="rw-goal-say">
            這一冊的目標：<span>{stops.length} 關都過關，</span>
            <span>{allChars.length} 個字都改對。</span>
          </p>
          <div className="rw-meters">
            <div className="rw-meter">
              <span className="rw-meter-label">過關</span>
              <span className="rw-meter-num">
                <b>{passed}</b>／{stops.length} 關
              </span>
              <span className="rw-pips" aria-hidden="true">
                {stops.map((s) => (
                  <i key={s.key} className={`${isPassed(journey, s) ? "on" : ""}${s.kind === "lesson" ? "" : " boss"}`} />
                ))}
              </span>
            </div>
            <div className="rw-meter">
              <span className="rw-meter-label">改對的字</span>
              <span className="rw-meter-num">
                <b>{got}</b>／{allChars.length} 個
              </span>
              <span className="rw-bar" aria-hidden="true">
                <i style={{ width: `${allChars.length ? (got / allChars.length) * 100 : 0}%` }} />
              </span>
            </div>
          </div>
        </div>
      </section>

      {hasProfile && <RewardStrip onOpen={onOpenStampBook} />}

      <div className="rw-tools">
        <button type="button" className="rw-tool" onClick={onOpenCustom} disabled={needsProfile}>
          <Icon name="range" size={18} />
          自己選範圍練習
        </button>
        {hasProfile && (
          <button type="button" className="rw-tool" onClick={onOpenDashboard}>
            <Icon name="chart" size={18} />
            學習紀錄
          </button>
        )}
      </div>

      <h2 className="rw-path-title">
        {book.lessons.grade}
        {book.lessons.publisher} 共 {stops.length} 關
        <small>每一關都可以直接玩，學校教到哪一課就玩哪一課</small>
      </h2>
      <ol className="rw-path">
        {stops.map((s) => {
          const best = bestOf(journey, s);
          const done = isPassed(journey, s);
          const have = collectedOf(journey, s.chars).length;
          const isNext = s.key === next?.key;
          const state = done ? "passed" : isNext ? "next" : "idle";
          const status = done ? `過關了，評等${markOf(best!)}` : best !== null ? "還沒過關" : "還沒玩過";
          const boss = s.kind !== "lesson";
          return (
            <li key={s.key} className={`rw-stop ${state}${boss ? " boss" : ""}`}>
              <button
                type="button"
                className="rw-stop-btn"
                disabled={needsProfile}
                onClick={() => onPlay(s)}
                aria-label={`${s.name} ${s.title}，${status}，改對 ${have} 個字，共 ${s.chars.length} 個${isNext ? "，建議接著玩這一關" : ""}`}
              >
                <span className="rw-stop-node" aria-hidden="true">
                  {boss ? "關" : s.start}
                </span>
                <span className="rw-stop-body">
                  <span className="rw-stop-head">
                    <span className="rw-stop-name">{s.name}</span>
                    <span className="rw-stop-title">{s.title}</span>
                    {isNext && <span className="rw-stop-tag">接著玩</span>}
                  </span>
                  {boss ? (
                    <span className="rw-stop-meta">
                      {s.kind === "all" ? "整冊" : "這幾課"}的字混在一起考。改對 {have}／{s.chars.length} 個字
                    </span>
                  ) : (
                    <>
                      <CharCells chars={s.chars} journey={journey} />
                      <span className="rw-stop-meta">
                        改對 {have}／{s.chars.length} 個字
                        {best !== null && !done && "，還沒過關"}
                      </span>
                    </>
                  )}
                </span>
                <MarkSeal percent={best} />
              </button>
            </li>
          );
        })}
      </ol>

      <p className="rw-foot">
        過關：改對六成以上的錯字。全部改對是「優」，八成以上是「甲」，六成以上是「乙」。把對的字改掉會扣分。
      </p>
    </div>
  );
}
