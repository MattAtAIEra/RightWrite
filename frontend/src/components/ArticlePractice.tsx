import { useEffect, useRef, useState } from "react";
import { markDailyLimitHit } from "../journey/dailyLimit";
import type { ArticleResponse, PracticeMode, WrongChar } from "../types";
import { generateArticle, recognizeHandwriting, QuotaError } from "../api";
import HandwritingCanvas from "./HandwritingCanvas";
import { usePersonalization } from "../personalization/PersonalizationContext";
import { usePreferences } from "../personalization/PreferencesContext";
import { recordSession } from "../storage/sessionStore";
import { awardStampsForSession } from "../rewards/awardStamps";
import type { StampAward } from "../rewards/types";
import { listByProfile as listCharStats } from "../storage/charStatsStore";
import { buildWeightedChars } from "../personalization/weights";
import { loadRecentQuestions, pushRound } from "../storage/recentQuestionsStore";
import type { PracticeEvent } from "../storage/types";
import QuotaModal from "../personalization/QuotaModal";
import { Icon } from "../journey/Icons";
import Sheet from "../journey/Sheet";
import type { PlayTarget } from "../journey/stops";

interface Props {
  /** 這一關：哪幾課、叫什麼名字 */
  target: PlayTarget;
  practiceMode: PracticeMode;
  gradeId: string;
  gradeLabel: string;
  /** 這一關裡小朋友還沒改對過的字，出題時優先考 */
  focusChars: string[];
  onFinish: (results: AnswerResult[], stampAward?: StampAward | null) => void;
  onBack: () => void;
}

/**
 * 按了「交卷」之後，最多等還在辨識的字這麼久（毫秒）。
 * 2026-12-23 在正式站用電腦楷體字量到的時間：寫對的字 2～4 秒；寫成另一個字
 * （「晴」寫成「睛」）7～8 秒，因為後端會再複核一次；亂畫的筆跡 60 秒。
 * 不設上限的話，亂畫之後按交卷，小朋友會卡在等待畫面一分鐘。
 */
const FINISH_WAIT_MS = 20_000;

export interface AnswerResult {
  wrongChar: string;
  correctChar: string;
  userAnswer: string;
  isCorrect: boolean;
  lesson: number;
  lessonTitle: string;
  word: string;
  gradeId: string;
  type: "found_wrong" | "false_alarm" | "missed";
  imageData?: string;
}

interface CharAnnotation {
  charIndex: number;
  imageData: string;
  isCorrect: boolean;
  userChar: string;
  type: "found_wrong" | "false_alarm";
  pending?: boolean;
}

const SENTENCE_NUMBERS = ["①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨", "⑩"];
const PUNCTUATION = /[\s，。、；：！？「」『』（）—…\u3000]/;

export default function ArticlePractice({
  target,
  practiceMode,
  gradeId,
  gradeLabel,
  focusChars,
  onFinish,
  onBack,
}: Props) {
  const personalization = usePersonalization();
  const { start: startLesson, end: endLesson } = target;
  const [startedAt] = useState(() => Date.now());
  const [article, setArticle] = useState<ArticleResponse | null>(null);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "failed">("loading");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [selectedCharIndex, setSelectedCharIndex] = useState<number | null>(null);
  const [annotations, setAnnotations] = useState<Map<number, CharAnnotation>>(new Map());
  const [showCanvas, setShowCanvas] = useState(false);
  const [currentClickedChar, setCurrentClickedChar] = useState<{
    index: number;
    char: string;
    wrongChar: WrongChar | null; // null = this is a correct char
  } | null>(null);
  const { prefs, setPrefs } = usePreferences();
  const showZhuyin = prefs.showZhuyin;
  const toggleZhuyin = () => setPrefs({ showZhuyin: !showZhuyin });
  const [showQuotaModal, setShowQuotaModal] = useState(false);
  const [dailyLimitMessage, setDailyLimitMessage] = useState<string | null>(null); // 今日免費辨識額度用完
  const [pendingResults, setPendingResults] = useState<AnswerResult[] | null>(null);
  const [pendingAward, setPendingAward] = useState<StampAward | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [finishing, setFinishing] = useState(false);

  // 每個位置最新的一次作答。用位置當 key：同一個字重寫一次會蓋掉上一次的結果，
  // 把對的字改錯之後再改回來，誤判也會跟著消掉——畫面上的記號和算分用的是同一份資料。
  const resultsRef = useRef(new Map<number, AnswerResult>());
  // 還在等辨識結果的請求。交卷時要等它們回來，不然剛寫完就交卷的那個字會被算成沒找到。
  const inFlight = useRef(new Set<Promise<void>>());
  const quotaHit = useRef(false);
  // 出題時要優先考的字只看進來那一刻的；闖關中進度更新不重新出題
  const focusRef = useRef(focusChars);

  useEffect(() => {
    let alive = true;
    (async () => {
      let weightedChars: Record<string, number> | undefined;
      if (personalization.enabled && personalization.activeProfile) {
        const stats = await listCharStats(personalization.activeProfile.id);
        // Only weight chars from the current grade — different grades have independent vocab
        const gradeStats = stats.filter((s) => s.gradeId === gradeId);
        const built = buildWeightedChars(gradeStats);
        if (Object.keys(built).length > 0) weightedChars = built;
      }
      const recentKey = {
        profileId: personalization.activeProfile?.id ?? null,
        gradeId,
        startLesson,
        endLesson,
      };
      try {
        const generated = await generateArticle(
          startLesson, endLesson, practiceMode, gradeId, weightedChars,
          loadRecentQuestions(recentKey),
          focusRef.current,
        );
        if (!alive) return;
        setArticle(generated);
        setLoadState("ready");
        pushRound(recentKey, generated.wrong_chars);
      } catch {
        if (alive) setLoadState("failed");
      }
    })();
    return () => {
      alive = false;
    };
  }, [startLesson, endLesson, practiceMode, gradeId, personalization.enabled, personalization.activeProfile, loadAttempt]);

  const track = (p: Promise<void>) => {
    inFlight.current.add(p);
    p.finally(() => inFlight.current.delete(p));
  };

  const dropAnnotation = (charIndex: number) =>
    setAnnotations((prev) => {
      const next = new Map(prev);
      next.delete(charIndex);
      return next;
    });

  /** 今天的免費辨識次數用完了：這一關沒辦法公平地算分，所以整關不算（見下面的面板） */
  const hitDailyLimit = (err: QuotaError, charIndex: number) => {
    quotaHit.current = true;
    // 429 才是「今天的次數用完」（403 是被當成自動化程式）；記下來，地圖今天會先說明
    if (err.status === 429) markDailyLimitHit();
    setDailyLimitMessage(err.message);
    dropAnnotation(charIndex);
  };

  // 小朋友點了一個真的錯字：送去辨識他寫的字對不對
  const recognizeWrongChar = (imageData: string, charIndex: number, wrongChar: WrongChar) => {
    setAnnotations((prev) =>
      new Map(prev).set(charIndex, { charIndex, imageData, isCorrect: false, userChar: "…", type: "found_wrong", pending: true }),
    );
    const settle = (isCorrect: boolean, userChar: string) => {
      setAnnotations((prev) => new Map(prev).set(charIndex, { charIndex, imageData, isCorrect, userChar, type: "found_wrong" }));
      resultsRef.current.set(charIndex, {
        wrongChar: wrongChar.wrong_char,
        correctChar: wrongChar.correct_char,
        userAnswer: userChar,
        isCorrect,
        lesson: wrongChar.lesson,
        lessonTitle: wrongChar.lesson_title,
        word: wrongChar.word,
        gradeId,
        type: "found_wrong",
        imageData,
      });
    };
    track(
      recognizeHandwriting(imageData, wrongChar.correct_char)
        .then((response) => settle(response.is_correct, response.recognized_char))
        .catch((err) => {
          if (err instanceof QuotaError) return hitDailyLimit(err, charIndex);
          // 伺服器或網路出錯、沒辦法判斷：當成寫對。小朋友確實找到了錯字，
          // 不該因為我們這邊的故障被扣分；畫面上的記號和算分也要一致。
          settle(true, wrongChar.correct_char);
        }),
    );
  };

  // 小朋友點了一個本來就對的字：寫的還是原來的字就沒事，寫成別的字算誤判
  const recognizeCorrectChar = (imageData: string, charIndex: number, originalChar: string) => {
    setAnnotations((prev) =>
      new Map(prev).set(charIndex, { charIndex, imageData, isCorrect: false, userChar: "…", type: "false_alarm", pending: true }),
    );
    track(
      recognizeHandwriting(imageData, originalChar)
        .then((response) => {
          if (response.recognized_char === originalChar) {
            // No penalty — they confirmed the character is correct
            dropAnnotation(charIndex);
            resultsRef.current.delete(charIndex);
            return;
          }
          setAnnotations((prev) =>
            new Map(prev).set(charIndex, { charIndex, imageData, isCorrect: false, userChar: response.recognized_char, type: "false_alarm" }),
          );
          resultsRef.current.set(charIndex, {
            wrongChar: originalChar,
            correctChar: originalChar,
            userAnswer: response.recognized_char,
            isCorrect: false,
            lesson: 0,
            lessonTitle: "",
            word: "",
            gradeId,
            type: "false_alarm",
            imageData,
          });
        })
        .catch((err) => {
          if (err instanceof QuotaError) return hitDailyLimit(err, charIndex);
          // 沒辦法判斷：不扣分
          dropAnnotation(charIndex);
          resultsRef.current.delete(charIndex);
        }),
    );
  };

  if (loadState === "loading") {
    return (
      <div className="rw-screen rw-intro">
        <span className={`rw-tile${target.kind === "lesson" ? "" : " boss"}`} aria-hidden="true">
          {target.kind === "lesson" ? focusRef.current[0] ?? target.chars[0] : "關"}
        </span>
        <h1>{target.name}</h1>
        <p className="rw-intro-title">{target.title}</p>
        <p className="loader">正在出題…</p>
      </div>
    );
  }

  if (!article) {
    return (
      <div className="rw-screen rw-intro">
        <h1>{target.name}</h1>
        <div className="rw-notice" role="alert">
          <p>題目沒有出成功，可能是網路斷了。</p>
          <div className="rw-btn-row">
            <button
              type="button"
              className="rw-btn primary"
              onClick={() => {
                setLoadState("loading");
                setLoadAttempt((n) => n + 1);
              }}
            >
              再出一次題
            </button>
            <button type="button" className="rw-btn" onClick={onBack}>
              回地圖
            </button>
          </div>
        </div>
      </div>
    );
  }

  const handleCharClick = (charIndex: number, char: string) => {
    // Skip if recognition is still pending
    const existing = annotations.get(charIndex);
    if (existing?.pending || finishing) return;

    // Skip punctuation and whitespace
    if (PUNCTUATION.test(char)) return;

    // Check if this is a wrong character
    const wrongChar = article.wrong_chars.find((wc) => wc.position === charIndex);

    // Every character opens the handwriting canvas
    setCurrentClickedChar({ index: charIndex, char, wrongChar: wrongChar || null });
    setSelectedCharIndex(charIndex);
    setShowCanvas(true);
  };

  const handleCanvasSubmit = (imageData: string) => {
    if (!currentClickedChar || selectedCharIndex === null) return;

    const { wrongChar } = currentClickedChar;
    const charIndex = selectedCharIndex;

    // Dismiss canvas immediately for better UX
    setShowCanvas(false);
    setCurrentClickedChar(null);
    setSelectedCharIndex(null);

    // Fire off recognition in background
    if (wrongChar) {
      recognizeWrongChar(imageData, charIndex, wrongChar);
    } else {
      recognizeCorrectChar(imageData, charIndex, currentClickedChar.char);
    }
  };

  const handleFinish = async () => {
    if (finishing) return;
    setConfirmOpen(false);
    setFinishing(true);
    // 等還在辨識的字都有結果再算分，但最多等 FINISH_WAIT_MS。
    const stillWaiting = new Map([...annotations].filter(([, a]) => a.pending));
    const timedOut = await Promise.race([
      Promise.allSettled([...inFlight.current]).then(() => false),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(true), FINISH_WAIT_MS)),
    ]);
    if (quotaHit.current) {
      setFinishing(false);
      return; // 額度用完的面板已經打開，這一關不算分
    }

    const allResults = [...resultsRef.current.values()];
    // Mark unfound wrong chars as missed
    for (const wc of article.wrong_chars) {
      if (resultsRef.current.has(wc.position)) continue;
      // 等到上限還沒有結果的字：小朋友有找到它，所以不是「沒找到」；但算成沒改對。
      // 寫對的字幾秒就有結果，寫成別的字也只要 7～8 秒；拖過上限的是亂畫這類
      // 讀不出來的筆跡。當成寫對的話，亂畫一筆再馬上交卷就能過關。
      const late = timedOut ? stillWaiting.get(wc.position) : undefined;
      allResults.push({
        wrongChar: wc.wrong_char,
        correctChar: wc.correct_char,
        userAnswer: late ? "？" : "",
        isCorrect: false,
        lesson: wc.lesson,
        lessonTitle: wc.lesson_title,
        word: wc.word,
        gradeId,
        type: late ? "found_wrong" : "missed",
        imageData: late?.imageData,
      });
    }

    let needsModal = false;
    let stampAward: StampAward | null = null;
    if (personalization.enabled && personalization.activeProfile) {
      const events: PracticeEvent[] = allResults.map((r) => ({
        type: r.type,
        wrongChar: r.wrongChar,
        correctChar: r.correctChar,
        userAnswer: r.userAnswer,
        isCorrect: r.isCorrect,
        lesson: r.lesson,
        lessonTitle: r.lessonTitle,
        word: r.word,
        imageData: r.imageData,
      }));
      try {
        const result = await recordSession({
          profileId: personalization.activeProfile.id,
          gradeId,
          gradeLabel,
          startLesson,
          endLesson,
          mode: practiceMode,
          startedAt,
          finishedAt: Date.now(),
          events,
        });
        needsModal = result.quotaState === "block" || result.quotaState === "warn";
        try {
          stampAward = await awardStampsForSession(result.session);
        } catch (err) {
          console.error("Failed to award stamps", err);
        }
      } catch (err) {
        console.error("Failed to record session", err);
      }
    }

    if (needsModal) {
      // Store results and show modal; onFinish triggers when modal closes
      setShowQuotaModal(true);
      setPendingResults(allResults);
      setPendingAward(stampAward);
      return;
    }

    onFinish(allResults, stampAward);
  };

  // 上方的進度：這一關有幾個錯字、找到幾個（寫對的和寫錯的分開算）
  const settled = [...annotations.values()].filter((a) => !a.pending);
  const foundRight = settled.filter((a) => a.type === "found_wrong" && a.isCorrect).length;
  const foundButWrong = settled.filter((a) => a.type === "found_wrong" && !a.isCorrect).length;
  const falseAlarms = settled.filter((a) => a.type === "false_alarm").length;
  const found = foundRight + foundButWrong;
  const total = article.total_wrong;
  const waiting = annotations.size - settled.length;

  // Split zhuyin into body + side-tone, following the rules in
  // memory/project_zhuyin_rules.md:
  //   - 二聲 ˊ / 三聲 ˇ / 四聲 ˋ → render the tone as a SIBLING of <ruby>
  //     (positioned absolutely on the right of the column). Putting position
  //     absolute INSIDE <rt> gets clipped on iOS — don't do that.
  //   - 輕聲 ˙ → prepend to the body so native vertical-rl ruby renders it
  //     at the TOP of the bopomofo column.
  //   - 一聲 / no mark → render the body as-is.
  const SIDE_TONES = "ˊˇˋ";
  const NEUTRAL_TONE = "˙";
  const splitZhuyin = (zy: string): { body: string; sideTone: string } => {
    if (!zy) return { body: "", sideTone: "" };
    const last = zy[zy.length - 1];
    if (SIDE_TONES.includes(last)) {
      return { body: zy.slice(0, -1), sideTone: last };
    }
    if (last === NEUTRAL_TONE) {
      // Move 輕聲 to the top of the column
      return { body: NEUTRAL_TONE + zy.slice(0, -1), sideTone: "" };
    }
    return { body: zy, sideTone: "" };
  };

  // Render the article text character by character
  const renderArticle = () => {
    const chars = article.display_text.split("");
    const elements: React.ReactNode[] = [];
    let sentenceIndex = 0;

    // In sentence mode, add number before first character
    if (practiceMode === "sentence") {
      elements.push(
        <span key="sn-0" className="sentence-number">
          {SENTENCE_NUMBERS[0] || `${1}.`}{" "}
        </span>
      );
    }

    for (let index = 0; index < chars.length; index++) {
      const char = chars[index];

      if (char === "\n") {
        elements.push(<br key={`br-${index}`} />);
        if (practiceMode === "sentence") {
          sentenceIndex++;
          elements.push(
            <span key={`sn-${index}`} className="sentence-number">
              {SENTENCE_NUMBERS[sentenceIndex] || `${sentenceIndex + 1}.`}{" "}
            </span>
          );
        }
        continue;
      }

      const annotation = annotations.get(index);
      const isPunctuation = PUNCTUATION.test(char);

      let charClass = "article-char";
      if (annotation) {
        if (annotation.pending) {
          charClass += " pending-recognition";
        } else if (annotation.type === "found_wrong") {
          charClass += annotation.isCorrect ? " found-correct" : " found-wrong";
        } else if (annotation.type === "false_alarm") {
          charClass += " false-alarm";
        }
      }
      if (isPunctuation) {
        charClass += " punctuation";
      }

      const zhuyinStr = showZhuyin ? (article.zhuyin?.[index] || "") : "";
      const isChineseChar = /[\u4e00-\u9fff]/.test(char);
      const { body: zyBody, sideTone: zySideTone } = splitZhuyin(zhuyinStr);

      elements.push(
        <span key={index} className={`char-wrapper${zhuyinStr ? " has-zhuyin" : ""}`}>
          {showZhuyin && isChineseChar && zhuyinStr ? (
            <>
              <ruby
                className={charClass}
                onClick={() => !isPunctuation && handleCharClick(index, char)}
              >
                {char}
                <rt className="zy-rt">{zyBody}</rt>
              </ruby>
              {zySideTone && <span className="zy-side-tone">{zySideTone}</span>}
            </>
          ) : (
            <span
              className={charClass}
              onClick={() => !isPunctuation && handleCharClick(index, char)}
            >
              {char}
            </span>
          )}
          {annotation && (
            <span
              className={`annotation ${
                annotation.pending
                  ? "pending"
                  : annotation.isCorrect
                  ? "correct"
                  : "incorrect"
              }`}
            >
              {annotation.pending
                ? "…"
                : annotation.type === "found_wrong"
                ? annotation.isCorrect
                  ? annotation.userChar
                  : `→${annotation.userChar}`
                : `✗${annotation.userChar}`}
            </span>
          )}
        </span>
      );
    }

    return elements;
  };

  return (
    <div className="practice-container rw-play">
      <div className="rw-play-head">
        <button type="button" className="rw-link-back" onClick={onBack}>
          <Icon name="back" />
          地圖
        </button>
        <h1 className="rw-play-title">
          {target.name}
          <span>{target.title}</span>
        </h1>
        <button type="button" className="rw-chip-btn" onClick={toggleZhuyin} aria-pressed={showZhuyin}>
          {showZhuyin ? "關掉注音" : "顯示注音"}
        </button>
      </div>

      <div className="rw-tracker" role="status" aria-live="polite">
        <span className="rw-rings" aria-hidden="true">
          {Array.from({ length: total }, (_, i) => (
            <i key={i} className={i < foundRight ? "right" : i < found ? "wrong" : ""} />
          ))}
        </span>
        <span className="rw-tracker-text">
          {found >= total ? (
            <>
              <b>{total} 個錯字都找到了！</b>
              {foundButWrong > 0 ? `有 ${foundButWrong} 個寫得不對，可以點它再寫一次。` : "可以交卷了。"}
            </>
          ) : (
            <>
              這一關藏了 <b>{total}</b> 個錯字，你找到 <b>{found}</b> 個。
            </>
          )}
          {falseAlarms > 0 && <span className="rw-tracker-warn">有 {falseAlarms} 個字本來是對的，被改掉了。</span>}
        </span>
      </div>

      <p className="rw-play-how">點一下你覺得寫錯的字，再寫出對的字。</p>

      <div className={`article-display ${showZhuyin ? "with-zhuyin" : ""}`}>
        {renderArticle()}
      </div>

      <div className="practice-footer">
        <button
          type="button"
          className={`rw-btn big ${found >= total ? "primary" : "go"}`}
          disabled={finishing}
          onClick={() => (found + waiting >= total ? handleFinish() : setConfirmOpen(true))}
        >
          {finishing ? "正在看剛剛寫的字…" : "交卷"}
        </button>
      </div>

      {showCanvas && currentClickedChar && (
        <HandwritingCanvas
          onSubmit={handleCanvasSubmit}
          onCancel={() => {
            setShowCanvas(false);
            setCurrentClickedChar(null);
            setSelectedCharIndex(null);
          }}
        />
      )}

      <Sheet
        open={confirmOpen}
        title="還有錯字沒找到"
        onClose={() => setConfirmOpen(false)}
        footer={
          <div className="rw-btn-row">
            <button type="button" className="rw-btn primary" onClick={() => setConfirmOpen(false)}>
              再找找看
            </button>
            <button type="button" className="rw-btn" onClick={handleFinish}>
              直接交卷
            </button>
          </div>
        }
      >
        <p className="rw-sheet-lead">
          這一關有 {total} 個錯字，你找到 {found + waiting} 個，還有 {total - found - waiting} 個沒找到。沒找到的會算錯。
        </p>
      </Sheet>

      <Sheet
        open={dailyLimitMessage !== null}
        title="今天的辨識次數用完了"
        onClose={onBack}
        footer={
          <button type="button" className="rw-btn primary big" onClick={onBack}>
            回地圖
          </button>
        }
      >
        <p className="rw-sheet-lead">
          {dailyLimitMessage}，今天沒辦法再看你寫的字。這一關不算分，也不會記成沒過關。明天再來挑戰！
        </p>
      </Sheet>

      {showQuotaModal && (
        <QuotaModal
          open={showQuotaModal}
          onClose={() => {
            setShowQuotaModal(false);
            if (pendingResults) {
              const r = pendingResults;
              setPendingResults(null);
              onFinish(r, pendingAward);
            }
          }}
        />
      )}
    </div>
  );
}
