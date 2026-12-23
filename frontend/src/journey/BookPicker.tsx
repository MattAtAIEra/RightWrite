/**
 * 選課本：年級、版本、學期。第一次進來先選一次，之後直接看到那一冊的關卡地圖；
 * 要換課本再從地圖上方的課本按鈕回到這裡。
 */
import { useState } from "react";
import { usePreferences } from "../personalization/PreferencesContext";
import { Icon } from "./Icons";
import { GRADE_LABELS, markBookPicked, PUBLISHERS, type BookHandle } from "./useBook";
import Wordmark from "./Wordmark";

interface Props {
  book: BookHandle;
  /** 第一次進來（還沒有地圖可以回去） */
  firstTime: boolean;
  onDone: () => void;
}

const GRADE_NUMERALS = ["一", "二", "三", "四", "五", "六"];

/** 學期代碼「115_1」→ 大字「上學期」、小字「115 學年度」；小朋友認的是上下學期，學年度是給大人對照的 */
function TermLabel({ term, fallback }: { term: string; fallback: string }) {
  const m = /^(\d+)_([12])$/.exec(term);
  if (!m) return <span className="rw-choice-mid">{fallback}</span>;
  return (
    <>
      <span className="rw-choice-mid">{m[2] === "1" ? "上學期" : "下學期"}</span>
      <span className="rw-choice-small">{m[1]} 學年度</span>
    </>
  );
}

export default function BookPicker({ book, firstTime, onDone }: Props) {
  const { setPrefs } = usePreferences();
  const [gradeNum, setGradeNum] = useState(book.gradeNum);
  const [publisher, setPublisher] = useState(book.publisher);
  const [term, setTerm] = useState(book.term);

  const ready = book.grades.length > 0;
  const available = ready && book.exists(term, publisher, gradeNum);

  const open = () => {
    setPrefs({ gradeNum, publisher, term });
    markBookPicked();
    onDone();
  };

  return (
    <div className="rw-screen rw-book">
      <div className="rw-topbar">
        {firstTime ? (
          <a className="rw-link-back" href="/">
            <Icon name="back" />
            國語學習樂園
          </a>
        ) : (
          <button type="button" className="rw-link-back" onClick={onDone}>
            <Icon name="back" />
            回地圖
          </button>
        )}
      </div>

      <header className="rw-book-hero">
        <Wordmark variant="hero" />
        <p>句子裡藏著錯字。找出來，寫上對的字，一課一課闖關。</p>
      </header>

      {book.error && !ready ? (
        <div className="rw-notice" role="alert">
          <p>課本清單沒有載入成功，可能是網路斷了。</p>
          <button type="button" className="rw-btn" onClick={book.retry}>
            再載入一次
          </button>
        </div>
      ) : (
        <form
          className="rw-book-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (available) open();
          }}
        >
          <fieldset className="rw-field">
            <legend>你讀幾年級？</legend>
            <div className="rw-choices grades">
              {GRADE_LABELS.map((label, i) => (
                <label key={label} className={`rw-choice${gradeNum === i + 1 ? " on" : ""}`}>
                  <input
                    type="radio"
                    name="grade"
                    checked={gradeNum === i + 1}
                    onChange={() => setGradeNum(i + 1)}
                  />
                  <span className="rw-choice-big">{GRADE_NUMERALS[i]}</span>
                  <span className="rw-choice-small">年級</span>
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset className="rw-field">
            <legend>國語課本是哪一個版本？</legend>
            <div className="rw-choices publishers">
              {PUBLISHERS.map((p) => (
                <label key={p} className={`rw-choice${publisher === p ? " on" : ""}`}>
                  <input type="radio" name="publisher" checked={publisher === p} onChange={() => setPublisher(p)} />
                  <span className="rw-choice-big">{p.replace("版", "")}</span>
                  <span className="rw-choice-small">版</span>
                </label>
              ))}
            </div>
            <p className="rw-field-hint">課本封面上有寫。不知道的話，問爸爸媽媽或老師。</p>
          </fieldset>

          {book.terms.length > 1 && (
            <fieldset className="rw-field">
              <legend>哪一個學期？</legend>
              <div className="rw-choices terms">
                {book.terms.map((t) => (
                  <label key={t.term} className={`rw-choice wide${term === t.term ? " on" : ""}`}>
                    <input type="radio" name="term" checked={term === t.term} onChange={() => setTerm(t.term)} />
                    <TermLabel term={t.term} fallback={t.label} />
                  </label>
                ))}
              </div>
            </fieldset>
          )}

          {ready && !available && (
            <p className="rw-field-hint warn" role="status">
              這個學期還沒有{publisher}
              {GRADE_LABELS[gradeNum - 1]}的課本，換一個學期試試看。
            </p>
          )}

          <button type="submit" className="rw-btn primary big" disabled={!available}>
            {ready ? "打開這一冊課本" : "課本清單載入中…"}
          </button>
        </form>
      )}
    </div>
  );
}
