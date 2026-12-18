/**
 * 第一個畫面：選年級。點一個年級，就直接開始那個年級第一個還沒過的關卡（第一次玩就是第 1 關）。
 */
import { GradeIcon, Icon, Mascot } from "./Icons";
import { firstUnsolved, solvedCount, startLevel, type Saved } from "./progress";
import type { BandMeta, BandsIndex } from "./types";

const GRADE_NOTE: Record<string, string> = {
  low: "國小一、二年級，有注音",
  mid: "國小三、四年級",
  high: "國小五、六年級",
  all: "所有成語，大人也能玩",
};

interface Props {
  index: BandsIndex;
  saved: Saved;
  onPick: (band: BandMeta, level: number) => void;
}

export default function Home({ index, saved, onPick }: Props) {
  const anySolved = Object.keys(saved.solved).length > 0;
  return (
    <div className="cz-screen cz-home">
      <a className="cz-back" href="/">
        <Icon name="prev" />
        國語學習樂園
      </a>

      <header className="cz-hero">
        <h1 className="cz-wordmark" aria-label="成語數獨">
          {[..."成語數獨"].map((ch) => (
            <span key={ch} className="cz-box" aria-hidden="true">
              {ch}
            </span>
          ))}
        </h1>
        <div className="cz-guide hero">
          <Mascot mood="happy" />
          <p className="cz-bubble">
            {anySolved ? "歡迎回來！今天要玩哪一個年級？" : "嗨！選一個年級，我們從第 1 關開始。"}
          </p>
        </div>
      </header>

      <nav className="cz-grades" aria-label="選擇年級">
        {index.bands.map((b) => {
          const done = solvedCount(saved, b.id);
          const next = firstUnsolved(saved, b.id, b.levels);
          const start = startLevel(saved, b.id, b.levels);
          const all = next >= b.levels;
          const cta = all ? "全部過關！再玩一次" : done ? `繼續第 ${next + 1} 關` : "開始第 1 關";
          return (
            <button key={b.id} type="button" className={`cz-grade band-${b.id}`} onClick={() => onPick(b, start)}>
              <GradeIcon band={b.id} />
              <span className="cz-grade-text">
                <span className="cz-grade-name">{b.name}</span>
                <span className="cz-grade-note">{GRADE_NOTE[b.id] ?? b.grades}</span>
                <span className="cz-progress" aria-hidden="true">
                  <span style={{ width: `${(done / b.levels) * 100}%` }} />
                </span>
                <span className="cz-grade-count">
                  過了 {done}／{b.levels} 關
                </span>
              </span>
              <span className="cz-grade-cta">
                {cta}
                <Icon name="next" />
              </span>
            </button>
          );
        })}
      </nav>

      <Attribution />
    </div>
  );
}

export function Attribution() {
  return (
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
  );
}
