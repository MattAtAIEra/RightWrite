import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icons";
import type { Word } from "./types";
import { ZhuyinMark } from "./Zhuyin";

/**
 * 答案卡：情境圖、四個字和注音、朗讀、小朋友版的意思、故事、例句，
 * 最後是《成語典》原文（原樣顯示，不改寫）與朗讀稿。
 * 遊戲中答對一個成語時放在「答案卡」面板裡，整關過了放在通關畫面；按鈕由外面的畫面負責。
 * 沒有情境圖（只在全區出現的成語不畫圖）時，用大大的成語文字代替；沒有音檔時不顯示朗讀按鈕。
 */
interface Props {
  word: Word;
  /** 情境圖右上角的印章：「答對」「通關」；null 不蓋章 */
  seal: "答對" | "通關" | null;
  /** 剛答對時蓋章要有動畫；回頭再看時不用 */
  stamp: boolean;
}

export default function RevealCard({ word, seal, stamp }: Props) {
  const isMain = word.role === "main";
  const [imageFailed, setImageFailed] = useState(false);
  const showImage = !!word.image && !imageFailed;

  return (
    <article className="cz-reveal">
      <figure className="cz-scene">
        <div className="cz-scene-frame">
          {showImage ? (
            <img src={word.image} alt={`「${word.idiom}」的情境圖`} decoding="async" onError={() => setImageFailed(true)} />
          ) : (
            <div className="cz-scene-empty">
              <span className="cz-scene-big">{word.idiom}</span>
            </div>
          )}
          {seal && (
            <div className={`cz-seal${stamp ? " stamp" : ""}`} aria-hidden="true">
              {seal}
            </div>
          )}
        </div>
      </figure>

      <div className="cz-answer">
        <div className="cz-answer-head">
          <h3>答案</h3>
          <span className={`cz-chip${isMain ? " role-main" : ""}`}>{isMain ? "主角成語" : "交叉成語"}</span>
        </div>
        <div className="cz-answer-cells" lang="zh-Hant-TW">
          {[...word.idiom].map((ch, k) => (
            <span key={k} className="cz-answer-cell">
              <span className="cz-box">{ch}</span>
              <ZhuyinMark zy={word.zhuyin[k]} />
            </span>
          ))}
        </div>
      </div>

      {word.audio && <Listen src={word.audio} />}

      <section className="cz-block">
        <h3>意思</h3>
        {word.draft ? (
          <p className="cz-muted">白話解釋撰寫中，先看下面教育部《成語典》的解釋。</p>
        ) : (
          <p>{word.explain}</p>
        )}
      </section>
      {word.story && (
        <section className="cz-block">
          <h3>故事</h3>
          <p className="cz-story">{word.story}</p>
        </section>
      )}
      {word.example && (
        <section className="cz-block">
          <h3>例句</h3>
          <p>{word.example}</p>
        </section>
      )}

      <details className="cz-more" open={word.draft}>
        <summary>教育部《成語典》怎麼說</summary>
        <dl className="cz-moe">
          <dt>釋義</dt>
          <dd>{word.moe.definition}</dd>
          {word.moe.meanings.length > 0 && (
            <>
              <dt>意思</dt>
              <dd>
                <ol>
                  {word.moe.meanings.map((m, i) => (
                    <li key={i}>
                      {m.text}
                      {m.tone && <span className="cz-chip tone">{m.tone}</span>}
                    </li>
                  ))}
                </ol>
              </dd>
            </>
          )}
          {word.moe.source && (
            <>
              <dt>出處</dt>
              <dd>{word.moe.source}</dd>
            </>
          )}
          {word.moe.examples.length > 0 && (
            <>
              <dt>例句</dt>
              <dd>
                <ul>
                  {word.moe.examples.map((x, i) => (
                    <li key={i}>{x}</li>
                  ))}
                </ul>
              </dd>
            </>
          )}
          {(word.moe.synonyms.length > 0 || word.moe.antonyms.length > 0) && (
            <>
              <dt>近義、反義</dt>
              <dd className="cz-chips">
                {word.moe.synonyms.slice(0, 4).map((x) => (
                  <span key={`s${x}`} className="cz-chip">
                    {`近義\u3000${x}`}
                  </span>
                ))}
                {word.moe.antonyms.slice(0, 3).map((x) => (
                  <span key={`a${x}`} className="cz-chip">
                    {`反義\u3000${x}`}
                  </span>
                ))}
              </dd>
            </>
          )}
        </dl>
        <p className="cz-muted">
          以上取自
          <a href={`https://dict.idioms.moe.edu.tw/idiomView.jsp?ID=${word.id}`} target="_blank" rel="noreferrer">
            教育部《成語典》
          </a>
          ，原文照錄。
        </p>
      </details>
      {word.narration && (
        <details className="cz-more">
          <summary>朗讀稿</summary>
          <p>{word.narration}</p>
        </details>
      )}

    </article>
  );
}

/** 預先產生的朗讀音檔。只有播放、暫停和進度條。 */
function Listen({ src }: { src: string }) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    const a = new Audio(src);
    audio.current = a;
    const onTime = () => setProgress(a.duration ? a.currentTime / a.duration : 0);
    const onEnd = () => {
      setPlaying(false);
      setProgress(0);
    };
    a.addEventListener("timeupdate", onTime);
    a.addEventListener("ended", onEnd);
    return () => {
      a.pause();
      a.removeEventListener("timeupdate", onTime);
      a.removeEventListener("ended", onEnd);
      audio.current = null;
    };
  }, [src]);

  const toggle = () => {
    const a = audio.current;
    if (!a) return;
    if (a.paused) {
      a.play().then(
        () => setPlaying(true),
        () => setPlaying(false),
      );
    } else {
      a.pause();
      setPlaying(false);
    }
  };

  return (
    <div className="cz-listen">
      <button type="button" className="cz-btn primary" onClick={toggle}>
        <Icon name={playing ? "pause" : "speaker"} />
        {playing ? "暫停" : "聽朗讀"}
      </button>
      <div className="cz-meter" aria-hidden="true">
        <span style={{ width: `${progress * 100}%` }} />
      </div>
    </div>
  );
}
