"""用 Gemini 畫首頁「成語數獨」的入口橫幅，畫風跟著現有兩張（改錯字神器、一字千金）走。會花錢。

做法：把 doc/ 原圖裡的兩張橫幅當參考圖一起送出，請模型畫同一系列的第三張，標題、說明、標籤、
「進入」按鈕和另外兩張一樣畫在圖裡（桌機版）。人物和盤面要落在畫面中間，
build_portal_banners.py 會從那裡裁出 5:4 的手機版插圖（手機版的字由 Portal 用 HTML 排）。

產生的候選圖存在 doc/portal-banner-cysd-candidates/，每張的 usageMetadata 與費用記在
scripts/portal_banner_media.json。費用累計不會超過 CAP_USD。

用法：
    python scripts/gen_portal_banner.py                 印出計畫、提示詞和預估費用，不呼叫 API
    python scripts/gen_portal_banner.py --yes           產生 2 張候選圖（--n 改張數，--size 1K 較便宜）

產生後：
1. 用看圖工具逐字確認圖裡的字（AI 常把字畫錯；要和下面 TEXTS 完全一樣），挑一張。
2. cp doc/portal-banner-cysd-candidates/<挑中的檔> doc/portal-banner-cysd.png
3. 看人物和盤面在哪裡，必要時修改 build_portal_banners.py 的 MOBILE_CROP["cysd"]。
4. python scripts/build_portal_banners.py，再 cd frontend && npm run build。

金鑰只從環境變數 GEMINI_API_KEY 或 macOS 鑰匙圈（service 名稱 GEMINI_API_KEY）讀取（沿用 cysd_media.api_key）。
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
CANDIDATE_DIR = ROOT / "doc" / "portal-banner-cysd-candidates"
MANIFEST = ROOT / "scripts" / "portal_banner_media.json"
MODEL = "gemini-nano-banana-3"
ASPECT = "4:1"   # 最接近橫幅的 3.64:1；build_portal_banners.py 再從中間左右各裁掉約 4.5%
CAP_USD = 2.00   # 這支程式所有呼叫累計的上限
# 每張預估（US$）：Nano Banana 3 圖片輸出 1K 1,120 token、2K 1,680 token × 30／百萬，加上兩張參考圖與提示詞的輸入、thinking 的餘裕
ESTIMATE_USD = {"1K": 0.045, "2K": 0.065}

# 圖裡要畫的字。Portal.tsx 的 APPS 也用同樣的文字（手機版與螢幕閱讀器看到的是 HTML），兩邊要一起改。
TEXTS = {
    "tag": "單人闖關",
    "title": "成語數獨",
    "desc": ["像填字遊戲一樣，", "把成語填進交叉的格子，", "答對就看情境圖、聽朗讀！"],
    "chips": ["一到六年級", "看圖聽朗讀", "大人也能玩"],
    "sign": "填字解謎",
    "button": "進入 →",
}

PROMPT = f"""前面兩張參考圖，是同一個兒童國語學習網站首頁的兩張入口橫幅：「改錯字神器」和「一字千金」。
請畫這個系列的第三張橫幅「成語數獨」。畫風、筆觸、光線、色調、文字排版與字體都要和參考圖一樣，三張放在一起要像同一套。

【畫面】超寬橫幅。左右兩邊各留畫面寬度約 6% 的邊，只畫背景（之後會裁掉），文字、人物、按鈕都不要放在這裡。

【左邊約 35%：文字區】和參考圖一樣，背景是淡淡的風景，往左漸漸變成米白色，讓字很清楚。由上到下：
1. 左上角一個白色圓角方形圖示，裡面畫一個 3×3 的小格子，中間那一排是金色的格子，旁邊一支小鉛筆。圖示裡不要有字。
2. 圖示右邊一個琥珀金色的圓角標籤，白字：「{TEXTS["tag"]}」
3. 大標題，和參考圖的「改錯字神器」「一字千金」一樣的粗毛筆字、深墨色、白色描邊：「{TEXTS["title"]}」
4. 三行說明，深咖啡色，大小和字體跟參考圖的說明一樣：
「{TEXTS["desc"][0]}」
「{TEXTS["desc"][1]}」
「{TEXTS["desc"][2]}」
5. 一排三個米白色、虛線邊框的圓角小標籤，深咖啡色字：「{TEXTS["chips"][0]}」「{TEXTS["chips"][1]}」「{TEXTS["chips"][2]}」

【中間（畫面寬度 34%～66%）：主角和盤面】這一塊之後會單獨裁成手機版的 5:4 插圖，人物和盤面要完整落在這個範圍裡，上下也不能被切掉。
- 一個新的卡通小朋友：和參考圖的探險小男孩、書法小女孩同一個畫風，但是不同的人——戴圓框眼鏡、穿芥末黃毛衣的小男孩，
  表情開心興奮，一手拿著一張寫著「意」的米白色字卡，正要放進盤面。
- 小朋友旁邊一個木頭畫架，架上一塊正面朝向觀眾的大木板盤面，像填字遊戲一樣有交叉的方格。每一格是米白色方塊，有淡紅色虛線的米字格：
  - 橫的一排四格是金色的（主角成語），從左到右是「一」「心」「一」，第四格是空的金色格子（小朋友正要把「意」放進去）。
  - 直的一排從橫排的「心」往下，共四格，由上到下是「心」（和橫排共用同一格）「直」「口」「快」。
  - 盤面上沒有其他格子、沒有其他字。
- 這一塊裡，除了盤面上的「一」「心」「一」「直」「口」「快」和字卡上的「意」，不要有任何字。

【右邊約 30%】
- 上方一塊和參考圖一樣的木頭招牌，寫：「{TEXTS["sign"]}」
- 一個發著金光的小畫框，裡面畫一隻可愛的小兔子坐在樹下（畫框裡沒有字），畫框旁邊有一個小喇叭和幾個音符，表示可以聽朗讀。
- 右下角一個大的膠囊形按鈕，琥珀金色、有光澤，白字「{TEXTS["button"]}」，大小、位置、質感和參考圖的「進入 →」按鈕一樣。

【背景】溫暖的庭園書房：大樹、木頭書架、紙燈籠、遠方的山，金黃色的午後陽光。

【文字規則】畫面上只能出現上面用「」標出來的字。每個字都是正確的繁體中文，一筆一畫照寫，不要多字、漏字、換字，
不要簡體字、不要英文或其他數字、不要簽名或浮水印。"""


def reference_parts() -> list[dict]:
    """兩張現有橫幅轉成 JPEG 當參考圖（PNG 原圖 2 MB，JPEG 就夠看畫風）。"""
    parts = []
    for art in banners.split_original().values():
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


def generate(size: str, key: str, refs: list[dict]) -> tuple[dict, bytes | None, str]:
    body = {"contents": [{"parts": [*refs, {"text": PROMPT}]}],
            "generationConfig": {"responseModalities": ["IMAGE"],
                                 "imageConfig": {"aspectRatio": ASPECT, "imageSize": size}}}
    response = gemini(MODEL, body, key)
    try:
        raw, mime = inline_data(response)
    except ApiError as exc:  # 有回應但沒有圖（例如被安全過濾擋下），輸入 token 照樣計費
        return response, None, str(exc)
    return response, raw, mime


def main() -> None:
    parser = argparse.ArgumentParser(description="用 Gemini 畫首頁成語數獨的入口橫幅")
    parser.add_argument("--n", type=int, default=2, help="產生幾張候選圖")
    parser.add_argument("--size", choices=sorted(ESTIMATE_USD), default="2K")
    parser.add_argument("--yes", action="store_true", help="真的呼叫 API（會花錢）")
    args = parser.parse_args()

    manifest = load_manifest()
    used = spent(manifest)
    each = ESTIMATE_USD[args.size]
    print(f"模型 {MODEL}，比例 {ASPECT}，大小 {args.size}；參考圖：{banners.SOURCE.name} 的兩張橫幅")
    print(f"要產生 {args.n} 張，預估每張 US${each:.3f}，共 US${each * args.n:.2f}；"
          f"已花 US${used:.4f}，上限 US${CAP_USD:.2f}")
    if not args.yes:
        print("\n----- 提示詞 -----\n" + PROMPT + "\n------------------\n沒有加 --yes，不呼叫 API。")
        return

    from PIL import Image

    key, source = api_key()
    print(f"金鑰來源：{source}")
    refs = reference_parts()
    prompt_sha = hashlib.sha256(PROMPT.encode("utf-8")).hexdigest()[:12]
    CANDIDATE_DIR.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    for i in range(1, args.n + 1):
        if spent(manifest) + each > CAP_USD:
            print(f"[停止] 再畫一張會超過上限 US${CAP_USD:.2f}（已花 US${spent(manifest):.4f}）")
            break
        try:
            response, raw, mime = generate(args.size, key, refs)
        except ApiError as exc:
            print(f"[錯誤] 第 {i} 張：{exc}")
            break
        usage = usage_of(response, "image")
        entry = {"model": MODEL, "aspect": ASPECT, "size": args.size, "prompt_sha": prompt_sha,
                 "usage": usage, "usage_metadata": response.get("usageMetadata", {}),
                 "cost_usd": round(image_cost(usage), 5), "generated_at": datetime.now().isoformat(timespec="seconds")}
        if raw is None:
            entry["error"] = mime
            print(f"[失敗] 第 {i} 張沒有圖：{mime}（US${entry['cost_usd']:.4f}）")
        else:
            pic = Image.open(io.BytesIO(raw))
            path = CANDIDATE_DIR / f"{stamp}-{i}.png"
            pic.convert("RGB").save(path, "PNG")
            entry |= {"file": str(path.relative_to(ROOT)), "mime": mime, "original_size": f"{pic.width}x{pic.height}"}
            print(f"第 {i} 張：{entry['file']}  {pic.width}x{pic.height}  US${entry['cost_usd']:.4f}  {usage}")
        manifest["calls"].append(entry)
        save_manifest(manifest)
    print(f"累計花費 US${spent(manifest):.4f}（{len(manifest['calls'])} 次呼叫）")


if __name__ == "__main__":
    main()
