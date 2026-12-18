"""把首頁入口橫幅的原圖做成 Portal 用的 WebP（改錯字神器、一字千金、成語數獨）。

每張橫幅輸出三個檔到 frontend/src/portal/banners/：
- <名稱>-1672.webp、<名稱>-836.webp：桌機版，1672×418（4:1），標題、說明、標籤、「進入」都畫在圖裡。
- <名稱>-mobile.webp：手機版插圖（640px 以下），5:4，只裁出人物那一塊、不含圖裡的標題和說明；
  標題、說明、標籤和「進入」按鈕改由 Portal 用 HTML 排在圖下方，手機上字夠大，螢幕閱讀器也讀得到。

原圖（每個工具各自找，找到哪一種用哪一種）：
- doc/portal-banner-<名稱>.png 與 doc/portal-banner-<名稱>-mobile.png：scripts/gen_portal_banner.py 用 Gemini
  畫的新版，桌機 4:1（不用裁）、手機 5:4。有新的桌機圖就一定要有手機圖。
- 改錯字神器、一字千金沒有新版時，用 doc/Adventure Learning Banners_ Find and Write.png：Matt 提供的
  舊版上下兩張橫幅（約 3.64:1，中間夾一條白色分隔帶），自動找出分隔帶切開，上下各裁掉一點變成 4:1，
  手機版照 MOBILE_CROP 從桌機圖裁。
- 成語數獨沒有新版就跳過，Portal 也就不顯示成語數獨的入口。

換了原圖，或調整下面的手機版裁切範圍後，重跑一次：

    pip install pillow && python scripts/build_portal_banners.py
"""

from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "doc" / "Adventure Learning Banners_ Find and Write.png"
APP_NAMES = ("rightwrite", "yzqj", "cysd")
OUT_DIR = ROOT / "frontend" / "src" / "portal" / "banners"
DESKTOP_SIZE = (1672, 418)        # 4:1，和 gen_portal_banner.py 畫的桌機版同比例；Portal.tsx 的 <img width height> 也是這個大小
DESKTOP_WIDTHS = (1672, 836)
MOBILE_RATIO = 5 / 4              # Portal 的 <source width height> 和 CSS aspect-ratio 也是 5:4
MOBILE_MAX_WIDTH = 960
QUALITY = 82

# 手機版插圖從原圖的哪裡裁：(中心點 x, 上緣 y, 高度)，都是佔原圖寬高的比例，寬度一律是高度的 5/4。
# 範圍要避開圖裡畫的標題、說明、標籤、木牌和「進入」按鈕，只留人物和場景裡的道具。
# 改錯字神器（原圖 1672×459）：x 588～1136、y 0～438。左邊 585 以前是「手寫辨識」標籤，
#   右邊 1138 起是「找出錯字」木牌的「找」字和黑色「朵」字卡，卷軸上圈起來的「朵」到 1135 為止。
# 一字千金（原圖 1672×466）：x 568～1151、整個高度。左邊 558 以前是「成語」標籤，右邊 1168 起是「成語挑戰」木牌。
# 只用在舊版原圖；新版的手機圖另外畫，不從桌機圖裁。
MOBILE_CROP = {
    "rightwrite": (862 / 1672, 0.0, 438 / 459),
    "yzqj": (859.5 / 1672, 0.0, 1.0),
}


def find_separator(im: Image.Image) -> tuple[int, int]:
    """回傳白色分隔帶的第一列與最後一列（整列 95% 以上的像素接近白色）。"""
    w, h = im.size
    rows = []
    for y in range(h // 4, h * 3 // 4):
        px = [im.getpixel((x, y)) for x in range(0, w, 4)]
        if sum(1 for r, g, b in px if min(r, g, b) > 235) / len(px) > 0.95:
            rows.append(y)
    if not rows:
        raise SystemExit("找不到上下橫幅之間的白色分隔帶")
    return rows[0], rows[-1]


def split_original() -> dict[str, Image.Image]:
    """把 Matt 提供的原圖切成上下兩張（還沒裁成一樣高）。gen_portal_banner.py 也用它取參考圖。"""
    im = Image.open(SOURCE).convert("RGB")
    w, h = im.size
    sep_top, sep_bottom = find_separator(im)
    # 分隔帶上下各多讓幾列，避開和白色混色的邊緣
    return {"rightwrite": im.crop((0, 0, w, sep_top - 2)), "yzqj": im.crop((0, sep_bottom + 3, w, h))}


def fit_ratio(art: Image.Image, ratio: float) -> Image.Image:
    """從中間裁成指定的寬高比（太高就上下平均裁，太寬就左右平均裁）。"""
    w, h = art.size
    if w / h > ratio:
        nw = round(h * ratio)
        return art.crop(((w - nw) // 2, 0, (w - nw) // 2 + nw, h))
    nh = round(w / ratio)
    return art.crop((0, (h - nh) // 2, w, (h - nh) // 2 + nh))


def mobile_crop(art: Image.Image, name: str) -> Image.Image:
    cx, top, height = MOBILE_CROP[name]
    w, h = art.size
    ch = round(h * height)
    cw = round(ch * MOBILE_RATIO)
    left = round(w * cx - cw / 2)
    y0 = round(h * top)
    if left < 0 or left + cw > w or y0 + ch > h:
        raise SystemExit(f"{name} 的手機版裁切範圍超出原圖，請修改 MOBILE_CROP")
    out = art.crop((left, y0, left + cw, y0 + ch))
    if out.width > MOBILE_MAX_WIDTH:
        out = out.resize((MOBILE_MAX_WIDTH, round(MOBILE_MAX_WIDTH / MOBILE_RATIO)), Image.LANCZOS)
    return out


def save(im: Image.Image, name: str) -> None:
    path = OUT_DIR / f"{name}.webp"
    im.save(path, "WEBP", quality=QUALITY, method=6)
    print(f"{path.relative_to(ROOT)}  {im.size[0]}x{im.size[1]}  {path.stat().st_size // 1024} KB")


def sources() -> dict[str, tuple[Image.Image, Image.Image]]:
    """每個工具的（桌機原圖, 手機插圖）。新版優先，改錯字神器、一字千金沒有新版時用舊版原圖。"""
    old = None
    out = {}
    for name in APP_NAMES:
        desktop_path = ROOT / "doc" / f"portal-banner-{name}.png"
        mobile_path = ROOT / "doc" / f"portal-banner-{name}-mobile.png"
        if desktop_path.exists():
            if not mobile_path.exists():
                raise SystemExit(f"有 {desktop_path.relative_to(ROOT)}，卻沒有手機版 {mobile_path.relative_to(ROOT)}")
            mobile = fit_ratio(Image.open(mobile_path).convert("RGB"), MOBILE_RATIO)
            if mobile.width > MOBILE_MAX_WIDTH:
                mobile = mobile.resize((MOBILE_MAX_WIDTH, round(MOBILE_MAX_WIDTH / MOBILE_RATIO)), Image.LANCZOS)
            out[name] = (Image.open(desktop_path).convert("RGB"), mobile)
        elif name in MOBILE_CROP:
            old = old or split_original()
            out[name] = (old[name], mobile_crop(old[name], name))
        else:
            print(f"沒有 {desktop_path.relative_to(ROOT)}，略過 {name}（先執行 scripts/gen_portal_banner.py）")
    return out


def main() -> None:
    ratio = DESKTOP_SIZE[0] / DESKTOP_SIZE[1]
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for name, (art, mobile) in sources().items():
        # 三張裁成一樣的比例，首頁上下排列時一樣高；較寬的從中間左右裁、較高的上下平均裁
        desktop = fit_ratio(art, ratio)
        for width in DESKTOP_WIDTHS:
            size = (width, round(width / ratio))
            save(desktop if desktop.size == size else desktop.resize(size, Image.LANCZOS), f"{name}-{width}")
        save(mobile, f"{name}-mobile")


if __name__ == "__main__":
    main()
