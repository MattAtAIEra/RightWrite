"""修首頁橫幅候選圖上的小錯字（2026-12-14）。座標是 4096×1024 原圖的像素。"""
import numpy as np
from PIL import Image

CAND = "/Users/matt/labs/RightWrite/doc/portal-banner-candidates/"
OUT = CAND  # 修好的圖存回同一個資料夾；check-*.png 是放大檢查用的局部圖


def soft_mask(h, w, feather=4):
    """中間 1、邊緣漸變到 0 的遮罩，貼紙紋時看不出接縫。"""
    yy = np.minimum(np.arange(h), np.arange(h)[::-1])[:, None]
    xx = np.minimum(np.arange(w), np.arange(w)[::-1])[None, :]
    return np.clip(np.minimum(yy, xx) / feather, 0, 1)[..., None]


def patch_from(a, box, dy=0, dx=0, feather=4):
    """用 (dy, dx) 外的乾淨紙紋蓋掉 box。"""
    x0, y0, x1, y1 = box
    src = a[y0 + dy:y1 + dy, x0 + dx:x1 + dx].copy()
    m = soft_mask(y1 - y0, x1 - x0, feather)
    a[y0:y1, x0:x1] = a[y0:y1, x0:x1] * (1 - m) + src * m


# 1. 改錯字神器第 2 張：「美麗。」後面多出一個小圈
a = np.asarray(Image.open(CAND + "rightwrite-desktop-20261214-181615-2.png").convert("RGB")).astype(float)
patch_from(a, (2666, 816, 2704, 852), dy=-40)
Image.fromarray(a.round().clip(0, 255).astype(np.uint8)).save(OUT + "rightwrite-desktop-20261214-181615-2-fixed.png")

# 2. 一字千金第 2 張：「點」的灬只有 3 點，改成 4 點；圖示的印章是看不懂的假篆字，改成素面紅印
a = np.asarray(Image.open(CAND + "yzqj-desktop-20261214-181658-2.png").convert("RGB")).astype(float)
orig = a.copy()
lum = orig.mean(axis=2)
# 三個點的範圍（由深色像素的連通區域量出來）：左 2114～2141、中 2156～2178、右 2187～2212
MID_DOT = (2156, 900, 2178, 922)


def sprite(box, pad=3):
    """把一個墨點切出來：顏色和透明度（紙色 → 0、最濃的墨 → 1）。"""
    x0, y0, x1, y1 = box
    x0, y0, x1, y1 = x0 - pad, y0 - pad, x1 + pad, y1 + pad
    rgb = orig[y0:y1, x0:x1]
    L = lum[y0:y1, x0:x1]
    paper = np.median(np.concatenate([L[0], L[-1], L[:, 0], L[:, -1]]))
    alpha = np.clip((paper - L) / (paper - L.min()), 0, 1)
    return rgb, alpha


def place(spr, cx, cy, scale):
    rgb, alpha = spr
    h, w = alpha.shape
    nw, nh = max(1, round(w * scale)), max(1, round(h * scale))
    rgb = np.asarray(Image.fromarray(rgb.round().astype(np.uint8)).resize((nw, nh), Image.LANCZOS)).astype(float)
    alpha = np.asarray(Image.fromarray((alpha * 255).astype(np.uint8)).resize((nw, nh), Image.LANCZOS)).astype(float)[..., None] / 255
    x0, y0 = round(cx - nw / 2), round(cy - nh / 2)
    region = a[y0:y0 + nh, x0:x0 + nw]
    ink = rgb.reshape(-1, 3)[alpha.reshape(-1).argmax()]  # 最濃那一點的墨色
    a[y0:y0 + nh, x0:x0 + nw] = region * (1 - alpha) + ink * alpha


mid = sprite(MID_DOT)
# 只擦掉中間那一點，左右兩點不動。擦掉的像素填上同一列附近紙面的中位數（紙面上下有漸層，左右幾乎一樣）
for y in range(896, 926):
    row = orig[y, 2100:2216]
    rl = row.mean(axis=1)
    cut = np.percentile(rl, 60)
    fill = np.median(row[rl > cut], axis=0)
    for x in range(2152, 2183):
        if lum[y, x] < cut - 8 or (2155 <= x < 2180 and 899 <= y < 924):
            a[y, x] = fill
# 在左點和右點之間補兩個往右點的小點（灬 的中間兩點本來就比兩邊小）
place(mid, 2153, 912, 0.78)
place(mid, 2173, 910, 0.78)

# 印章：外框內整片塗成印章的紅色
sx0, sy0, sx1, sy1 = 340, 229, 405, 295
reg = orig[sy0:sy1, sx0:sx1]
redmask = (reg[..., 0] > 150) & (reg[..., 1] < 90) & (reg[..., 2] < 90)
red = np.median(reg[redmask], axis=0)
ys, xs = np.where(redmask)
bx0, by0, bx1, by1 = xs.min() + sx0, ys.min() + sy0, xs.max() + sx0, ys.max() + sy0
a[by0 + 2:by1 - 1, bx0 + 2:bx1 - 1] = red
Image.fromarray(a.round().clip(0, 255).astype(np.uint8)).save(OUT + "yzqj-desktop-20261214-181658-2-fixed.png")

# 檢查用的放大圖
fixed = Image.open(OUT + "yzqj-desktop-20261214-181658-2-fixed.png")
fixed.crop((2080, 780, 2330, 1000)).resize((750, 660)).save(OUT + "check-dian.png")
fixed.crop((300, 180, 440, 320)).resize((560, 560)).save(OUT + "check-seal.png")
fixed.crop((1600, 700, 2600, 1024)).save(OUT + "check-scroll.png")
Image.open(OUT + "rightwrite-desktop-20261214-181615-2-fixed.png").crop((2550, 700, 2800, 900)).resize((750, 600)).save(OUT + "check-dot.png")
print("ok")
