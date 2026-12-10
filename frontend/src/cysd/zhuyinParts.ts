/** 把一個字的注音拆成「符號」和「聲調」，畫面依 RightWrite 的注音排版規則擺放（見 Zhuyin.tsx）。 */
const SIDE_TONES = "ˊˇˋ";

export function splitZhuyin(zy: string): { symbols: string[]; tone: string; light: boolean } {
  let body = zy.trim();
  let light = false;
  let tone = "";
  if (body.startsWith("˙")) {
    light = true;
    body = body.slice(1);
  } else if (body.endsWith("˙")) {
    light = true;
    body = body.slice(0, -1);
  }
  const last = body.slice(-1);
  if (SIDE_TONES.includes(last)) {
    tone = last;
    body = body.slice(0, -1);
  }
  return { symbols: [...body], tone, light };
}
