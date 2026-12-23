import { useEffect, useState, useRef, useCallback } from "react";
import type { AnswerResult } from "./ArticlePractice";
import { useBlockTouchScroll } from "./useBlockTouchScroll";
import { recognizeHandwriting, QuotaError } from "../api";
import StampSeal from "../rewards/StampSeal";
import { STAMP_LABELS, type StampAward } from "../rewards/types";
import { CharCells, MarkSeal } from "../journey/JourneyHome";
import { collectedOf, type Journey } from "../journey/progress";
import { isPass, markOf, moreToPass, percentOf, scoreOf } from "../journey/score";
import type { PlayTarget, Stop } from "../journey/stops";

interface Props {
  results: AnswerResult[];
  stampAward?: StampAward | null;
  /** 剛剛玩的那一關 */
  target: PlayTarget;
  /** 這一次闖關之前、之後的進度；兩個一比就知道哪些字是第一次改對、評等有沒有進步 */
  before: Journey;
  after: Journey;
  /** 這一冊所有考得到的字 */
  bookChars: string[];
  /** 建議接著玩的下一關；沒有（全部過關，或就是剛剛這一關）是 null */
  next: Stop | null;
  onNext: () => void;
  onRetry: () => void;
  onBack: () => void;
}

/** 蓋章時刻 — new stamps thump onto the page one by one */
function StampCelebration({ award, onClose }: { award: StampAward; onClose: () => void }) {
  const { newStamps, progress, weeklyCount, weeklyGoal } = award;
  const reward = progress.activeReward;
  return (
    <div className="stamp-overlay" role="dialog" aria-label="獲得新印章">
      <div className="stamp-overlay-card">
        <h3>蓋章囉！</h3>
        <div className="stamp-overlay-seals">
          {newStamps.map((s, i) => (
            <figure key={s.id} className="stamp-overlay-item" style={{ animationDelay: `${0.35 + i * 0.55}s` }}>
              <StampSeal type={s.type} size={84} stamping />
              <figcaption>{STAMP_LABELS[s.type].name}</figcaption>
            </figure>
          ))}
        </div>
        <p className="stamp-overlay-progress">
          {reward ? (
            progress.unredeemed >= reward.targetStamps ? (
              <>已經集滿 <b>{reward.targetStamps}</b> 個章！請爸爸媽媽到印章收集簿幫你換「{reward.title}」</>
            ) : (
              <>已經有 <b>{progress.unredeemed}</b> / {reward.targetStamps} 個章，再 {reward.targetStamps - progress.unredeemed} 個就能換「{reward.title}」</>
            )
          ) : (
            <>已經有 <b>{progress.unredeemed}</b> 個章</>
          )}
          <span className="stamp-overlay-week">這禮拜已經練習 {weeklyCount} / {weeklyGoal} 次</span>
        </p>
        <button className="stamp-overlay-close" onClick={onClose}>收下印章</button>
      </div>
    </div>
  );
}

/** Inline practice canvas for 訂正 — write the correct char, then validate via recognition API */
function CorrectionCanvas({ correctChar, onClose }: { correctChar: string; onClose: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // 只擋格子和它外圍的一小圈：這塊練習板在可以捲動的結果頁裡，其他地方要照常能捲
  const padRef = useRef<HTMLDivElement>(null);
  useBlockTouchScroll(padRef);
  const [isDrawing, setIsDrawing] = useState(false);
  const [hasDrawn, setHasDrawn] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState<null | { correct: boolean; recognized: string }>(null);

  const initCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    const ctx = canvas.getContext("2d")!;
    ctx.scale(dpr, dpr);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, rect.width, rect.height);
    // Draw grid (米字格 red guides)
    ctx.strokeStyle = "rgba(178, 58, 46, 0.22)";
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(0, rect.height / 2);
    ctx.lineTo(rect.width, rect.height / 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(rect.width / 2, 0);
    ctx.lineTo(rect.width / 2, rect.height);
    ctx.stroke();
    ctx.setLineDash([]);
  }, []);

  useEffect(() => { initCanvas(); }, [initCanvas]);

  const getPos = (e: React.MouseEvent | React.TouchEvent) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if ("touches" in e) {
      const touch = e.touches[0] || e.changedTouches[0];
      return { x: touch.clientX - rect.left, y: touch.clientY - rect.top };
    }
    return { x: (e as React.MouseEvent).clientX - rect.left, y: (e as React.MouseEvent).clientY - rect.top };
  };

  const startDraw = (e: React.MouseEvent | React.TouchEvent) => {
    if (!("touches" in e)) e.preventDefault(); // 觸控的捲動由 useBlockTouchScroll 擋
    const pos = getPos(e);
    if (!pos) return;
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    setIsDrawing(true);
    setHasDrawn(true);
    setVerifyResult(null);
    ctx.strokeStyle = "#2a241d";
    ctx.lineWidth = 4;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(pos.x, pos.y);
  };

  const draw = (e: React.MouseEvent | React.TouchEvent) => {
    if (!isDrawing) return;
    const pos = getPos(e);
    if (!pos) return;
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    ctx.lineTo(pos.x, pos.y);
    ctx.stroke();
  };

  const endDraw = (e: React.MouseEvent | React.TouchEvent) => {
    e.preventDefault();
    setIsDrawing(false);
  };

  const handleClear = () => {
    initCanvas();
    setHasDrawn(false);
    setVerifyResult(null);
  };

  const handleVerify = async () => {
    const canvas = canvasRef.current;
    if (!canvas || verifying) return;
    setVerifying(true);
    try {
      const imageData = canvas.toDataURL("image/png");
      const res = await recognizeHandwriting(imageData, correctChar);
      setVerifyResult({ correct: res.is_correct, recognized: res.recognized_char });
    } catch (err) {
      setVerifyResult({ correct: false, recognized: err instanceof QuotaError ? "__limit__" : "?" });
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="correction-canvas-wrapper">
      <div className="correction-header">
        <span className="correction-target">請寫：<strong>{correctChar}</strong></span>
        <button className="correction-close" onClick={onClose}>關閉</button>
      </div>
      <p className="correction-tip">一筆一筆慢慢寫，寫得太潦草會看不出來。</p>
      <div className="correction-pad" ref={padRef}>
        <canvas
          ref={canvasRef}
          className="correction-canvas"
          onMouseDown={startDraw}
          onMouseMove={draw}
          onMouseUp={endDraw}
          onMouseLeave={endDraw}
          onTouchStart={startDraw}
          onTouchMove={draw}
          onTouchEnd={endDraw}
        />
      </div>
      <div className="correction-actions">
        <button className="correction-clear" onClick={handleClear}>清除重寫</button>
        <button
          className="correction-verify"
          onClick={handleVerify}
          disabled={!hasDrawn || verifying}
        >
          {verifying ? "正在看…" : "看看對不對"}
        </button>
      </div>
      {verifyResult && (
        <div className={`correction-feedback ${verifyResult.correct ? "ok" : "no"}`}>
          {verifyResult.recognized === "__limit__"
            ? "今天的辨識次數用完了，明天再來練習。"
            : verifyResult.correct
              ? "寫對了！"
              : "還不對，清除之後再寫一次。"}
        </div>
      )}
    </div>
  );
}

function ConfettiCelebration() {
  const [particles] = useState(() =>
    Array.from({ length: 40 }, (_, i) => ({
      id: i,
      x: Math.random() * 100,
      delay: Math.random() * 0.8,
      duration: 1.5 + Math.random() * 1.5,
      size: 6 + Math.random() * 8,
      color: ["#b23a2e", "#c5483a", "#b3852f", "#2f5566", "#5a7a4e", "#e7d3ad"][
        Math.floor(Math.random() * 6)
      ],
      drift: -30 + Math.random() * 60,
      rotation: Math.random() * 360,
      round: Math.random() > 0.5,
    }))
  );

  return (
    <div className="confetti-container" aria-hidden="true">
      {particles.map((p) => (
        <div
          key={p.id}
          className="confetti-piece"
          style={{
            left: `${p.x}%`,
            width: `${p.size}px`,
            height: `${p.size * 0.6}px`,
            backgroundColor: p.color,
            animationDelay: `${p.delay}s`,
            animationDuration: `${p.duration}s`,
            borderRadius: p.round ? "50%" : "2px",
            ["--drift" as string]: `${p.drift}px`,
            ["--rotation" as string]: `${p.rotation}deg`,
          }}
        />
      ))}
    </div>
  );
}

export default function ResultView({
  results,
  stampAward,
  target,
  before,
  after,
  bookChars,
  next,
  onNext,
  onRetry,
  onBack,
}: Props) {
  const [showStamps, setShowStamps] = useState(() => (stampAward?.newStamps.length ?? 0) > 0);
  const [correctionTarget, setCorrectionTarget] = useState<string | null>(null);

  const wrongCharResults = results.filter((r) => r.type === "found_wrong" || r.type === "missed");
  const falseAlarms = results.filter((r) => r.type === "false_alarm");

  const score = scoreOf(results);
  const percent = percentOf(score.accuracy);
  const mark = markOf(percent);
  const passed = isPass(percent);
  const perfect = percent === 100;
  const onMap = target.kind !== "custom";

  // 這一關之前最好的成績（第一次玩是 null），和現在最好的成績
  const prevBest = before.levels[target.key]?.best ?? null;
  const prevMark = prevBest === null ? null : markOf(prevBest);
  const bestMark = markOf(after.levels[target.key]?.best ?? percent);

  // 這一次改對的字；其中以前沒改對過的，是這一次新收進這一冊的
  const fixed = [...new Set(results.filter((r) => r.type === "found_wrong" && r.isCorrect).map((r) => r.correctChar))];
  const fresh = new Set(fixed.filter((ch) => !before.chars.has(ch)));
  const levelGot = collectedOf(after, target.chars).length;
  const bookGot = collectedOf(after, bookChars).length;

  const title = !onMap ? "練習完成" : passed ? `${target.name}過關！` : `${target.name}還沒過關`;
  let cheer: string;
  if (!passed) {
    const more = moreToPass(score);
    cheer =
      prevMark !== null
        ? `這一關之前已經過關，最好的成績還是「${prevMark}」。`
        : score.foundCorrect + more > score.totalWrong || more === 0
          ? "把對的字改掉會扣分。下一次只改真的寫錯的字，再試一次！"
          : `再改對 ${more} 個就過關了，再試一次！`;
  } else if (prevMark === null) {
    cheer = perfect ? "全部改對，拿到「優」！" : `拿到「${mark}」。全部改對就是「優」。`;
  } else if (prevBest !== null && percent > prevBest && mark !== prevMark) {
    cheer = `上一次是「${prevMark}」，這一次進步到「${mark}」！`;
  } else if (bestMark !== mark) {
    cheer = `這一次是「${mark}」，這一關最好的成績還是「${bestMark}」。`;
  } else {
    cheer = perfect ? "又是全部改對，「優」！" : `和最好的成績一樣是「${mark}」。全部改對就是「優」。`;
  }

  const getStatusLabel = (r: AnswerResult) => {
    if (r.type === "missed") return "沒找到";
    if (r.isCorrect) return "改對了";
    return "寫錯了";
  };

  return (
    <div className="result-container rw-result">
      {perfect && <ConfettiCelebration />}
      {showStamps && stampAward && (
        <StampCelebration award={stampAward} onClose={() => setShowStamps(false)} />
      )}

      <header className={`rw-outcome${passed ? " passed" : ""}`}>
        <MarkSeal percent={percent} size="lg" />
        <div className="rw-outcome-text">
          <h1>{title}</h1>
          <p className="rw-outcome-score">
            {score.totalWrong} 個錯字改對 <b>{score.foundCorrect}</b> 個
            {score.falseAlarms > 0 && `，有 ${score.falseAlarms} 個對的字被改掉`}
            ，{percent} 分
          </p>
          <p className="rw-outcome-cheer">{cheer}</p>
        </div>
      </header>

      {fixed.length > 0 && (
        <section className="rw-gain" aria-label="這一次改對的字">
          <h2>
            這一次改對的字
            {fresh.size > 0 && <small>有 {fresh.size} 個是第一次改對</small>}
          </h2>
          <CharCells chars={fixed} journey={after} fresh={fresh} />
          <p>
            {target.kind === "lesson" &&
              (levelGot === target.chars.length
                ? `${target.name}的 ${target.chars.length} 個字全部改對了！`
                : `${target.name}的 ${target.chars.length} 個字，你改對了 ${levelGot} 個。`)}
            這一冊改對 {bookGot}／{bookChars.length} 個字。
          </p>
        </section>
      )}

      {stampAward && (
        <p className="result-week-progress">
          這禮拜已經練習 {stampAward.weeklyCount}／{stampAward.weeklyGoal} 次
          {stampAward.progress.activeReward && (
            <>
              ，印章有 {stampAward.progress.unredeemed}／{stampAward.progress.activeReward.targetStamps} 個
            </>
          )}
        </p>
      )}

      <div className="rw-result-actions">
        {/* 自己選範圍的練習不是地圖上的關卡，沒有「下一關」 */}
        {onMap && passed && next ? (
          <>
            <button type="button" className="rw-btn primary big" onClick={onNext}>
              下一關：{next.name}
            </button>
            <button type="button" className="rw-btn" onClick={onRetry}>
              {perfect ? "再玩一次這一關" : "再挑戰一次，拿「優」"}
            </button>
          </>
        ) : (
          <button type="button" className="rw-btn primary big" onClick={onRetry}>
            {!onMap ? "同一個範圍再練一次" : passed ? (perfect ? "再玩一次這一關" : "再挑戰一次，拿「優」") : "再試一次"}
          </button>
        )}
        <button type="button" className="rw-btn" onClick={onBack}>
          回地圖
        </button>
      </div>

      <div className="result-details">
        <h3>錯字訂正</h3>
        <div className="result-list">
          {wrongCharResults.map((r, i) => (
            <div
              key={`w-${i}`}
              className={`result-item ${r.isCorrect ? "correct" : "incorrect"}`}
            >
              <div className="result-chars">
                <span className="wrong-display">
                  {r.wrongChar}
                  <small>（錯字）</small>
                </span>
                <span className="arrow" aria-hidden="true">→</span>
                {r.type === "found_wrong" && r.imageData ? (
                  <>
                    <span className="user-handwriting">
                      <img src={r.imageData} alt="你寫的字" className="handwriting-img" />
                      <small>（你寫的）</small>
                    </span>
                    {!r.isCorrect && (
                      <>
                        <span className="arrow" aria-hidden="true">→</span>
                        <span className="correct-display">
                          {r.correctChar}
                          <small>（正確）</small>
                        </span>
                      </>
                    )}
                  </>
                ) : (
                  <span className="correct-display">
                    {r.correctChar}
                    <small>（正確）</small>
                  </span>
                )}
              </div>
              <div className="result-meta">
                <span className="lesson-tag">
                  第{r.lesson}課 {r.lessonTitle}
                </span>
                <span className={`status-tag ${r.isCorrect ? "pass" : "fail"}`}>
                  {getStatusLabel(r)}
                </span>
                {!r.isCorrect && r.type !== "missed" && (
                  <button
                    className="correction-btn"
                    onClick={() => setCorrectionTarget(
                      correctionTarget === `${i}` ? null : `${i}`
                    )}
                  >
                    {correctionTarget === `${i}` ? "收起" : "訂正"}
                  </button>
                )}
              </div>
              {correctionTarget === `${i}` && (
                <CorrectionCanvas
                  correctChar={r.correctChar}
                  onClose={() => setCorrectionTarget(null)}
                />
              )}
            </div>
          ))}
        </div>

        {falseAlarms.length > 0 && (
          <>
            <h3 className="false-alarm-title">本來是對的字，被改掉了</h3>
            <div className="result-list">
              {falseAlarms.map((r, i) => (
                <div key={`fa-${i}`} className="result-item incorrect false-alarm-item">
                  <div className="result-chars">
                    <span className="correct-display">
                      {r.correctChar}
                      <small>（原本正確）</small>
                    </span>
                    <span className="arrow" aria-hidden="true">→</span>
                    {r.imageData ? (
                      <span className="user-handwriting">
                        <img src={r.imageData} alt="你寫的字" className="handwriting-img" />
                        <small>（你改成）</small>
                      </span>
                    ) : (
                      <span className="wrong-display">
                        {r.userAnswer}
                        <small>（你改成）</small>
                      </span>
                    )}
                  </div>
                  <div className="result-meta">
                    <span className={`status-tag fail`}>扣分</span>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
