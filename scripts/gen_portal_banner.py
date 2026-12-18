"""用 Gemini 畫首頁的入口橫幅：改錯字神器、一字千金、成語數獨三張，桌機版和手機版各一套。會花錢。

- 桌機版（desktop）：4:1 超寬橫幅，標題、說明、標籤、招牌和「進入」按鈕都畫在圖裡。
  參考圖是 Matt 提供的舊版兩張橫幅（doc/Adventure Learning Banners_ Find and Write.png），沿用畫風與排版。
- 手機版（mobile）：5:4，只畫人物和場景，不畫標題、說明、按鈕（手機版的字由 Portal 用 HTML 排在圖下方）。
  參考圖是挑定的桌機版（--ref），讓兩版的人物和場景一致。

候選圖存在 doc/portal-banner-candidates/<app>-<kind>-<時間>-<n>.png，每次呼叫的 usageMetadata 與費用
記在 scripts/portal_banner_media.json，累計不超過 CAP_USD。

用法：
    python scripts/gen_portal_banner.py --app cysd --kind desktop            印出提示詞和預估費用，不呼叫 API
    python scripts/gen_portal_banner.py --app cysd --kind desktop --yes      產生 2 張候選圖（--n 改張數）
    python scripts/gen_portal_banner.py --app cysd --kind mobile --ref doc/portal-banner-candidates/<桌機版>.png --yes

挑定之後：
1. 逐字確認圖裡的字和 APPS[...]["texts"] 完全一樣（AI 常把字畫錯；最好請沒看過答案的人或 subagent 抄一遍再比對）。
2. 桌機版複製成 doc/portal-banner-<app>.png，手機版複製成 doc/portal-banner-<app>-mobile.png。
3. python scripts/build_portal_banners.py，再 cd frontend && npm run build。
4. frontend/src/portal/Portal.tsx 的 APPS 文字要和圖裡畫的一致（手機版與螢幕閱讀器看到的是 HTML）。

金鑰只從環境變數 GEMINI_API_KEY 或 macOS 鑰匙圈（service 名稱 GEMINI_API_KEY）讀取（沿用 cysd_media.api_key）。
這裡不設定 thinking 等級：minimal 只在沒有字的成語情境圖驗證過，橫幅要畫很多字，用模型預設值。
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import io
import json
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_portal_banners as banners  # noqa: E402
from cysd_media import ApiError, api_key, gemini, image_cost, inline_data, usage_of  # noqa: E402

ROOT = banners.ROOT
CANDIDATE_DIR = ROOT / "doc" / "portal-banner-candidates"
MANIFEST = ROOT / "scripts" / "portal_banner_media.json"
MODEL = "gemini-nano-banana-3"
ASPECT = {"desktop": "4:1", "mobile": "5:4"}  # 首頁直接用這兩個比例，build_portal_banners.py 不再裁
SIZE = {"desktop": "2K", "mobile": "1K"}
CAP_USD = 5.00   # 這支程式所有呼叫累計的上限（三個工具 × 兩種版型 × 幾張候選圖，加上重畫）
# 每張預估（US$）：圖片輸出 1K 1,120 token、2K 1,680 token × 30／百萬，加上參考圖與提示詞的輸入、thinking 的餘裕
ESTIMATE_USD = {"1K": 0.05, "2K": 0.07}

# 每個工具要畫的字與場景。Portal.tsx 的 APPS 用同樣的文字，兩邊要一起改。
APPS = {
    "rightwrite": {
        "texts": {
            "tag": "單人練習",
            "title": "改錯字神器",
            "desc": ["依照課本進度生成文章，", "把藏在句子裡的錯字找出來，", "再用手寫改正。"],
            "chips": ["康軒・翰林", "課文生字", "手寫辨識"],
            "sign": "找出錯字",
            "button": "進入 →",
        },
        "tone": "珊瑚紅色",
        "icon": "一支黃色鉛筆",
        "hero": "戴探險帽、背小背包、繫紅領巾的小男孩，拿著大放大鏡，開心又好奇地檢查一張攤開的米白色卷軸",
        "prop": "卷軸上用毛筆寫著一句話「春天的花朵開得很美麗。」，其中「朵」字被紅筆圈起來",
        "prop_chars": "春天的花朵開得很美麗",
        "right": "一個打開、發著金光的寶箱，寶箱裡放著一張寫著「朵」的米白色字卡",
        "scene": "陽光明媚的山谷冒險場景：綠色山丘、遠方的城堡、大石頭和小草",
    },
    "yzqj": {
        "texts": {
            "tag": "多人競賽",
            "title": "一字千金",
            "desc": ["掃 QR Code 加入賽局，", "書法成語裡藏著一個錯字，", "18 秒內寫出正確的字，", "比正確率與速度！"],
            "chips": ["最多 10 人", "即時筆跡轉播", "成語"],
            "sign": "成語挑戰",
            "button": "進入 →",
        },
        "tone": "青綠色",
        "icon": "一支青綠色毛筆，旁邊一個小小的紅色印章",
        "hero": "綁馬尾、繫紅髮帶、穿白色漢服的小女孩，趴在書桌前，握著毛筆專心又開心地寫書法",
        "prop": "她面前攤開的宣紙上，用毛筆大字寫著「畫龍點金」四個字，其中「金」字被紅筆圈起來（這是故意寫錯的字）",
        "prop_chars": "畫龍點金",
        "right": "一個紅色的大碼錶，錶面上寫著大大的「18」和小小的「秒」；書桌上有筆筒和硯台",
        "scene": "古色古香的書房與庭院：遠方的寶塔、堆起來的線裝書、飄落的花瓣",
    },
    "cysd": {
        "texts": {
            "tag": "單人闖關",
            "title": "成語數獨",
            "desc": ["像填字遊戲一樣，", "把成語填進交叉的格子，", "答對就看情境圖、聽朗讀！"],
            "chips": ["一到六年級", "看圖聽朗讀", "大人也能玩"],
            "sign": "填字解謎",
            "button": "進入 →",
        },
        "tone": "琥珀金色",
        "icon": "一個 3×3 的小格子，中間那一排是金色的格子，旁邊一支小鉛筆",
        "hero": "戴圓框眼鏡、穿芥末黃毛衣的小男孩，表情開心興奮，一手拿著一張寫著「意」的米白色字卡，正要放進旁邊的盤面",
        "prop": ("木頭畫架上一塊正面朝向觀眾的大木板盤面，像填字遊戲一樣有交叉的方格，每一格是米白色方塊、有淡紅色虛線的米字格。"
                 "橫的一排四格是金色的，從左到右是「一」「心」「一」，第四格是空的（小男孩正要把「意」放進去）；"
                 "直的一排從橫排的「心」往下共四格，由上到下是「心」（和橫排共用同一格）「直」「口」「快」。盤面上沒有其他格子、沒有其他字"),
        "prop_chars": "一心一直口快意",
        "right": "一個發著金光的小畫框，裡面畫一隻可愛的小兔子坐在樹下（畫框裡沒有字），畫框旁邊有一個小喇叭和幾個音符",
        "scene": "溫暖的庭園書房：大樹、木頭書架、紙燈籠、遠方的山",
    },
}
TITLES = "、".join(f"「{a['texts']['title']}」" for a in APPS.values())


def desktop_prompt(app: dict) -> str:
    t = app["texts"]
    desc = "\n".join(f"「{line}」" for line in t["desc"])
    chips = "".join(f"「{c}」" for c in t["chips"])
    return f"""參考圖是一個兒童國語學習網站首頁舊版的兩張入口橫幅。網站首頁有三張橫幅：{TITLES}。
請畫新版的「{t['title']}」橫幅。沿用參考圖的畫風（溫暖的卡通水彩、大眼睛的 Q 版小朋友、金黃色的午後陽光）、
文字排版與字體，三張新版放在一起要像同一套。

【畫面】超寬橫幅。左右兩邊各留畫面寬度約 5% 的邊，只畫背景（網頁上的圓角會切到這裡），文字、人物、按鈕都不要放在這裡。

【左邊約 35%：文字區】背景是淡淡的風景，往左漸漸變成米白色，讓字很清楚。由上到下：
1. 左上角一個白色圓角方形圖示，裡面畫{app['icon']}。圖示裡不要有字。
2. 圖示右邊一個{app['tone']}的圓角標籤，白字：「{t['tag']}」
3. 大標題，和參考圖的標題一樣是粗毛筆字、深墨色、白色描邊：「{t['title']}」
4. 說明文字，深咖啡色，大小和字體跟參考圖的說明一樣，一行一句：
{desc}
5. 一排米白色、虛線邊框的圓角小標籤，深咖啡色字：{chips}

【中間（畫面寬度 34%～66%）：主角】人物要完整落在這個範圍裡，上下都不能被切掉。
- {app['hero']}。
- {app['prop']}。

【右邊約 30%】
- 上方一塊木頭招牌，寫：「{t['sign']}」
- {app['right']}。
- 右下角一個大的膠囊形按鈕，{app['tone']}、有光澤，白字「{t['button']}」。

【背景】{app['scene']}。

【文字規則】畫面上只能出現上面用「」標出來的字。每個字都是正確的繁體中文，一筆一畫照寫，不要多字、漏字、換字，
不要簡體字、不要其他英文或數字、不要簽名或浮水印。"""


def mobile_prompt(app: dict) -> str:
    t = app["texts"]
    return f"""參考圖是兒童國語學習網站首頁「{t['title']}」的桌機版入口橫幅。請畫同一個主題的手機版插圖：

【畫面】5:4 的插圖，用同一個人物（長相、髮型、衣服都一樣）、同樣的畫風、光線和場景。
- 人物在畫面正中間，畫得比桌機版大，從頭到腰（或全身）完整入鏡，不被畫面邊緣切到。
- {app['hero']}。
- {app['prop']}。
- 背景：{app['scene']}，四周留一點空間，不要太擠。

【不要畫】標題、說明文字、小標籤、木頭招牌、「進入」按鈕、左上角的圖示，這些在手機上會用網頁文字另外排。

【文字規則】畫面上只能出現「{app['prop_chars']}」這些字（就是上面道具描述裡用「」標出來的字），每個字都是正確的繁體中文。
不要其他中文、英文、數字、簽名或浮水印。"""


def image_part(path: Path) -> dict:
    from PIL import Image

    buf = io.BytesIO()
    Image.open(path).convert("RGB").save(buf, "JPEG", quality=90)
    return {"inlineData": {"mimeType": "image/jpeg", "data": base64.b64encode(buf.getvalue()).decode("ascii")}}


def reference_parts(kind: str, ref: Path | None) -> list[dict]:
    if kind == "mobile":
        if not ref:
            raise SystemExit("手機版要用 --ref 指定挑定的桌機版候選圖，兩版的人物和場景才會一致")
        return [image_part(ref)]
    parts = []
    for art in banners.split_original().values():  # 舊版兩張橫幅當畫風參考
        buf = io.BytesIO()
        art.save(buf, "JPEG", quality=90)
        parts.append({"inlineData": {"mimeType": "image/jpeg", "data": base64.b64encode(buf.getvalue()).decode("ascii")}})
    return parts


def load_manifest() -> dict:
    if MANIFEST.exists():
        return json.loads(MANIFEST.read_text(encoding="utf-8"))
    return {"cap_usd": CAP_USD, "calls": []}


def save_manifest(manifest: dict) -> None:
    MANIFEST.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def spent(manifest: dict) -> float:
    return sum(c.get("cost_usd", 0) for c in manifest["calls"])


def main() -> None:
    parser = argparse.ArgumentParser(description="用 Gemini 畫首頁的入口橫幅")
    parser.add_argument("--app", choices=sorted(APPS), required=True)
    parser.add_argument("--kind", choices=sorted(ASPECT), required=True)
    parser.add_argument("--ref", type=Path, help="手機版：挑定的桌機版候選圖")
    parser.add_argument("--n", type=int, default=2, help="產生幾張候選圖")
    parser.add_argument("--yes", action="store_true", help="真的呼叫 API（會花錢）")
    args = parser.parse_args()

    app = APPS[args.app]
    prompt = desktop_prompt(app) if args.kind == "desktop" else mobile_prompt(app)
    size, aspect = SIZE[args.kind], ASPECT[args.kind]
    manifest = load_manifest()
    each = ESTIMATE_USD[size]
    print(f"{args.app} {args.kind}：模型 {MODEL}，比例 {aspect}，大小 {size}")
    print(f"要產生 {args.n} 張，預估每張 US${each:.3f}，共 US${each * args.n:.2f}；"
          f"已花 US${spent(manifest):.4f}，上限 US${CAP_USD:.2f}")
    if not args.yes:
        print("\n----- 提示詞 -----\n" + prompt + "\n------------------\n沒有加 --yes，不呼叫 API。")
        return

    from PIL import Image

    key, source = api_key()
    refs = reference_parts(args.kind, args.ref)
    body = {"contents": [{"parts": [*refs, {"text": prompt}]}],
            "generationConfig": {"responseModalities": ["IMAGE"], "imageConfig": {"aspectRatio": aspect, "imageSize": size}}}
    prompt_sha = hashlib.sha256(prompt.encode("utf-8")).hexdigest()[:12]
    CANDIDATE_DIR.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    for i in range(1, args.n + 1):
        if spent(manifest) + each > CAP_USD:
            print(f"[停止] 再畫一張會超過上限 US${CAP_USD:.2f}（已花 US${spent(manifest):.4f}）")
            break
        try:
            response = gemini(MODEL, body, key)
        except ApiError as exc:
            print(f"[錯誤] 第 {i} 張：{exc}")
            break
        usage = usage_of(response, "image")
        entry = {"app": args.app, "kind": args.kind, "model": MODEL, "aspect": aspect, "size": size,
                 "prompt_sha": prompt_sha, "ref": str(args.ref) if args.ref else None, "usage": usage,
                 "cost_usd": round(image_cost(usage), 5), "generated_at": datetime.now().isoformat(timespec="seconds")}
        try:
            raw, mime = inline_data(response)
        except ApiError as exc:  # 有回應但沒有圖（例如被安全過濾擋下），輸入 token 照樣計費
            entry["error"] = str(exc)
            print(f"[失敗] 第 {i} 張沒有圖：{exc}（US${entry['cost_usd']:.4f}）")
        else:
            pic = Image.open(io.BytesIO(raw))
            path = CANDIDATE_DIR / f"{args.app}-{args.kind}-{stamp}-{i}.png"
            pic.convert("RGB").save(path, "PNG")
            entry |= {"file": str(path.relative_to(ROOT)), "original_size": f"{pic.width}x{pic.height}"}
            print(f"第 {i} 張：{entry['file']}  {pic.width}x{pic.height}  US${entry['cost_usd']:.4f}")
        manifest["calls"].append(entry)
        save_manifest(manifest)
    print(f"累計花費 US${spent(manifest):.4f}（{len(manifest['calls'])} 次呼叫）；金鑰來源：{source}")


if __name__ == "__main__":
    main()
