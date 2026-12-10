/**
 * 國字＋注音（橫排）。照 RightWrite 的注音排版規則（memory/project_zhuyin_rules.md）：
 * - 注音在國字的右邊，由上往下直排；
 * - 二、三、四聲（ˊˇˋ）在注音的右邊，靠近最後一個符號；一聲不標；
 * - 輕聲（˙）在注音的上方。
 * 這裡是一般的橫排文字，不用 <ruby>：注音欄是國字右邊的一個 flex 欄位，
 * 也不用 position:absolute（iOS 會把絕對定位的聲調裁掉），聲調永遠在版面流裡，不會被容器切掉。
 */
import { splitZhuyin } from "./zhuyinParts";

export function ZhuyinMark({ zy }: { zy: string }) {
  const { symbols, tone, light } = splitZhuyin(zy);
  return (
    <span className="cz-zy" aria-hidden="true">
      <span className="cz-zy-col">
        {light && <span className="cz-zy-light">˙</span>}
        {symbols.map((s, i) => (
          <span key={i}>{s}</span>
        ))}
      </span>
      {tone && <span className="cz-zy-tone">{tone}</span>}
    </span>
  );
}

/** 一個國字，show 為 true 而且有讀音時，右邊加上注音 */
export function CharZy({ ch, zy, show }: { ch: string; zy?: string; show: boolean }) {
  if (!ch) return null;
  if (!show || !zy) return <span className="cz-ch">{ch}</span>;
  return (
    <span className="cz-char">
      <span className="cz-ch">{ch}</span>
      <ZhuyinMark zy={zy} />
    </span>
  );
}
