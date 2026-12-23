import { useEffect, useMemo, useState } from "react";
import type { AppStage } from "./types";
import type { AnswerResult } from "./components/ArticlePractice";
import ArticlePractice from "./components/ArticlePractice";
import ResultView from "./components/ResultView";
import { PersonalizationProvider } from "./personalization/PersonalizationContext";
import { PreferencesProvider, usePreferences } from "./personalization/PreferencesContext";
import Dashboard from "./dashboard/Dashboard";
import StampBook from "./rewards/StampBook";
import type { StampAward } from "./rewards/types";
import { purgeOlderThanFourMonths } from "./storage/imageStore";
import BookPicker from "./journey/BookPicker";
import JourneyHome from "./journey/JourneyHome";
import Sheet from "./journey/Sheet";
import { dailyLimitHit } from "./journey/dailyLimit";
import { CustomRangeSheet, SettingsSheet } from "./journey/SettingsSheet";
import { missingOf, nextStop, type Journey } from "./journey/progress";
import { percentOf, scoreOf } from "./journey/score";
import { bookChars, buildStops, customTarget, levelKey, type PlayTarget } from "./journey/stops";
import { hasPickedBook, useBook } from "./journey/useBook";
import { useJourney } from "./journey/useJourney";
import "./journey/journey.css";

/**
 * 改錯字神器的畫面流程，一步一個畫面：
 *
 *   選課本（只有第一次，或按地圖上的課本按鈕）
 *        │
 *        ▼
 *   關卡地圖 ──點一關──▶ 闖關 ──交卷──▶ 過關畫面 ──下一關／再挑戰──▶ 闖關
 *        ▲                                  │
 *        └──────────── 回地圖 ───────────────┘
 *
 * 離開地圖時往瀏覽器的歷史紀錄放一筆，所以平板的「上一頁」是回到地圖，不是離開改錯字神器。
 * 網址不變：闖關到一半的畫面沒辦法從網址還原，所以不做可以分享的關卡連結。
 */
function Shell() {
  const book = useBook();
  const { prefs } = usePreferences();
  const { journey, record } = useJourney(book.gradeId);
  const stops = useMemo(() => (book.lessons ? buildStops(book.lessons) : []), [book.lessons]);
  const allChars = useMemo(() => (book.lessons ? bookChars(book.lessons) : []), [book.lessons]);

  const [firstTime, setFirstTime] = useState(() => !hasPickedBook());
  const [stage, setStage] = useState<AppStage>(() => (hasPickedBook() ? "home" : "book"));
  const [sheet, setSheet] = useState<"settings" | "custom" | "limit" | null>(null);
  const [target, setTarget] = useState<PlayTarget | null>(null);
  const [playKey, setPlayKey] = useState(0);
  const [results, setResults] = useState<AnswerResult[]>([]);
  const [stampAward, setStampAward] = useState<StampAward | null>(null);
  const [outcome, setOutcome] = useState<{ before: Journey; after: Journey } | null>(null);

  useEffect(() => {
    purgeOlderThanFourMonths().catch((err) => console.warn("TTL purge failed", err));
  }, []);

  useEffect(() => {
    const onPop = () => {
      setStage("home");
      setSheet(null);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const leaveHome = (next: AppStage) => {
    if (stage === "home") history.pushState({ rw: next }, "");
    setSheet(null);
    setStage(next);
  };

  const goHome = () => {
    // 有我們放的那一筆歷史紀錄就退回去（popstate 會把畫面切回地圖）；沒有就直接切
    if (history.state?.rw) history.back();
    else setStage("home");
  };

  const play = (t: PlayTarget) => {
    // 今天的辨識次數已經用完：進關卡也沒辦法看他寫的字，先說明，不白跑一趟
    if (dailyLimitHit()) {
      setSheet("limit");
      return;
    }
    setTarget(t);
    setPlayKey((k) => k + 1);
    leaveHome("practice");
  };

  const handleFinish = (answers: AnswerResult[], award?: StampAward | null) => {
    if (!target) return;
    const after = record({
      start: target.start,
      end: target.end,
      percent: percentOf(scoreOf(answers).accuracy),
      fixed: answers.filter((r) => r.type === "found_wrong" && r.isCorrect).map((r) => r.correctChar),
      at: Date.now(),
    });
    setOutcome({ before: journey, after });
    setResults(answers);
    setStampAward(award ?? null);
    setStage("result");
  };

  // 記住的「學期＋版本＋年級」沒有對應的課本（例如換了學年）：先重新選課本
  const view: AppStage = book.missing ? "book" : stage;

  // 換畫面時捲回最上面。地圖很長，小朋友捲到下面點了某一關之後，
  // 瀏覽器會留在原本的捲動位置，新畫面的標題就被切掉了。
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [view, playKey]);
  const next = outcome && target ? nextStop(outcome.after, stops) : null;

  return (
    <div className="app">
      {view === "book" && (
        <BookPicker
          book={book}
          firstTime={firstTime || book.missing}
          onDone={() => {
            setFirstTime(false);
            goHome();
          }}
        />
      )}

      {view === "home" && (
        <JourneyHome
          book={book}
          stops={stops}
          journey={journey}
          onPlay={play}
          onOpenBook={() => leaveHome("book")}
          onOpenSettings={() => setSheet("settings")}
          onOpenCustom={() => setSheet("custom")}
          onOpenDashboard={() => leaveHome("dashboard")}
          onOpenStampBook={() => leaveHome("stampbook")}
          limitHit={dailyLimitHit()}
        />
      )}

      {view === "practice" && target && (
        <ArticlePractice
          key={playKey}
          target={target}
          practiceMode={prefs.practiceMode}
          gradeId={book.gradeId}
          gradeLabel={book.gradeLabel}
          focusChars={missingOf(journey, target.chars)}
          onFinish={handleFinish}
          onBack={goHome}
        />
      )}

      {view === "result" && target && outcome && (
        <ResultView
          results={results}
          stampAward={stampAward}
          target={target}
          before={outcome.before}
          after={outcome.after}
          bookChars={allChars}
          next={next && next.key !== target.key ? next : null}
          onNext={() => next && play(next)}
          onRetry={() => play(target)}
          onBack={goHome}
        />
      )}

      {view === "dashboard" && <Dashboard onBack={goHome} />}
      {view === "stampbook" && <StampBook onBack={goHome} />}

      <SettingsSheet open={sheet === "settings"} onClose={() => setSheet(null)} />
      <Sheet
        open={sheet === "limit"}
        title="今天的辨識次數用完了"
        onClose={() => setSheet(null)}
        footer={
          <button type="button" className="rw-btn primary big" onClick={() => setSheet(null)}>
            知道了
          </button>
        }
      >
        <p className="rw-sheet-lead">
          每天能看的手寫字有上限，今天的已經用完了。明天再來闖關，過關的紀錄和改對的字都還在。
        </p>
      </Sheet>
      <CustomRangeSheet
        open={sheet === "custom"}
        lessons={book.lessons}
        onClose={() => setSheet(null)}
        onStart={(start, end) => {
          if (!book.lessons) return;
          // 範圍剛好等於地圖上的某一關，就當成玩那一關
          play(stops.find((s) => s.key === levelKey(start, end)) ?? customTarget(book.lessons, start, end));
        }}
      />
    </div>
  );
}

function App() {
  return (
    <PersonalizationProvider>
      <PreferencesProvider>
        <Shell />
      </PreferencesProvider>
    </PersonalizationProvider>
  );
}

export default App;
