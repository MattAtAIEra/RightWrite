"""產生「成語數獨」（/cysd）的關卡資料與選題審閱表。

玩法：每一關有一個主角成語和兩個交叉成語，彼此共用一個字，像填字遊戲一樣交叉排在盤面上。
盤面規則與 NTTU-2026-3D-Game 範本（tools/build.py 的 build_layout）相同，另外加了三條兒童版的檢查。

來源：
- doc/dict_idioms_2020_20260929.xlsx：教育部《成語典》。注音、拼音、釋義、語義說明、典源、例句、近義、反義
  原樣取用（創用CC 姓名標示-禁止改作，不改寫）。
- backend/vocab_all.json：三家版本一～六年級的生字。用來算「這個成語的四個字，最晚在幾年級才全部教到」。
- scripts/cysd_selection.json：人工撰寫的年段、關卡、給小朋友的解釋、生活例句、白話故事。
- scripts/cysd_media.json：已經有的情境圖與朗讀音檔（檔案放在 frontend/public/cysd/media/）。

輸出：
- frontend/public/cysd/levels.json：遊戲網頁用的資料（執行期才下載，不打包進首頁的 JavaScript）。
- docs/cysd-idioms.md：給老師審閱的選題表。

用法：
    pip install openpyxl
    python scripts/build_cysd.py

檢查不通過時印出原因、不寫任何檔案。
"""
from __future__ import annotations

import csv
import hashlib
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parent.parent
EXCEL = ROOT / "doc" / "dict_idioms_2020_20260929.xlsx"
VOCAB = ROOT / "backend" / "vocab_all.json"
SELECTION = ROOT / "scripts" / "cysd_selection.json"
CLASSIFICATION = ROOT / "scripts" / "cysd_classification.json"
TEXTS = ROOT / "scripts" / "cysd_texts.json"
MEDIA_MANIFEST = ROOT / "scripts" / "cysd_media.json"
PUBLIC_DIR = ROOT / "frontend" / "public" / "cysd"
MEDIA_DIR = PUBLIC_DIR / "media"
MEDIA_URL = "/cysd/media/"
OUT_REVIEW = ROOT / "docs" / "cysd-idioms.md"
OUT_TABLE = ROOT / "docs" / "cysd-idioms.csv"

# 素材：模型、聲音、畫風都算進內容 hash，任何一項改了，scripts/cysd_media.py 會重做受影響的素材
TTS_MODEL = "gemini-3.8-flash-tts"
TTS_LANGUAGE = "cmn-TW"
TTS_VOICE = "Sulafat"   # 整批配音前先請 Matt 試聽選定（全域規則）
IMAGE_MODEL = "gemini-3.1-flash-image"
IMAGE_ASPECT = "4:3"
IMAGE_STYLE = ("畫風：溫暖柔和的水彩兒童繪本插畫，線條圓潤、色彩明亮清新，適合國小學生。橫幅構圖，人物表情清楚。"
               "畫面中不要出現任何文字、字母、數字、印章或簽名。")

PAGE_SIZE = 24      # 關卡列一頁 24 關（桌機 12 欄 × 2 列），每頁一個 JSON 檔，切換頁面時才下載
MIN_FAMILIAR = 2       # 國小年段只收「偶爾看到」以上的成語；少見的只放全區
LOW_MAX_AGE = 3        # 一二年級：看得懂的年級 ≤ 3，字都在二年級以前教過（注音開著，三年級懂的成語也讀得來）
HIGH_MIN_FAMILIAR = 3  # 五六年級只收很常見的成語，國小三個年段合計約 880 個（情境圖的數量）

MAX_SIDE = 6  # 盤面最多 6×6：手機寬 360px 時一格還有 50px 左右，小朋友的手指點得到
# 生字表從一上第 1 課開始，但一上前十週教注音，一～十、犬這些字沒有列在生字表裡（memory：生字表有缺口）
FIRST_GRADE_EXTRA = "一二三四五六七八九十犬"
TIERS = {  # givens：每個交叉成語「沒有和別的成語共用的格子」裡先給幾個字；decoys：字盤多放幾個用不到的字
    "入門": {"givens": 2, "decoys": 0},
    "進階": {"givens": 1, "decoys": 0},
    "挑戰": {"givens": 1, "decoys": 2},
}


# ---------------------------------------------------------------- 教育部《成語典》

def clean(value: object) -> str:
    """Excel 匯出的換行是 _x000D_＋\\n，統一成 \\n，去掉每一行頭尾的空白。"""
    text = str(value or "").replace("_x000D_", "").replace("\r", "")
    return "\n".join(line.strip() for line in text.split("\n")).strip()


def strip_markers(text: str) -> str:
    """去掉《成語典》的編輯符號：＃、※、◎、*1* 這類註腳編號。只動符號，不改文字。"""
    text = re.sub(r"\*\d+\*", "", text)
    return text.replace("＃", "").replace("※", "").replace("◎", "").strip()


def main_reading(text: str) -> str:
    """注音若有「（變）」變調讀音，只取前面的本音（課本也是標本音）。"""
    return re.split(r"\s*（變）", text)[0].strip()


def split_list(text: str) -> list[str]:
    return [t.strip() for t in re.split(r"[、，,\n]", text) if t.strip()]


def split_meanings(text: str) -> list[dict]:
    """語義說明用「＆」分隔不同義項，句尾可能帶「貶義。」「褒義。」標記。"""
    senses = []
    for part in text.split("＆"):
        part = part.strip()
        if not part:
            continue
        tone = ""
        for label in ("貶義", "褒義", "中性"):
            if part.endswith(label + "。"):
                tone = label
                part = part[: -len(label) - 1].strip()
        senses.append({"text": part, "tone": tone})
    return senses


class Moe:
    """讀一次 Excel，之後用成語查詢。只收四個字的主條成語（有完整的釋義、典故、例句）。"""

    def __init__(self) -> None:
        sheet = openpyxl.load_workbook(EXCEL, read_only=True).worksheets[0]
        rows = list(sheet.iter_rows(values_only=True))
        header = [clean(h) for h in rows[0]]
        records = [dict(zip(header, (clean(v) for v in row))) for row in rows[1:]]
        self.main = {r["成語"]: r for r in records
                     if r.get("主條成語／非主條成語") == "主條成語" and len(r["成語"]) == 4}

    def zhuyin(self, idiom: str) -> list[str]:
        syllables = [s for s in re.split(r"[\s　]+", main_reading(self.main[idiom]["注音"])) if s]
        if len(syllables) != len(idiom):
            raise ValueError(f"{idiom} 的注音不是四個音節：{syllables}")
        return syllables

    def fields(self, idiom: str) -> dict:
        """原樣取用的欄位，只整理換行與編輯符號。"""
        row = self.main[idiom]
        definition = []
        for line in row["釋義"].split("\n"):
            if line.startswith("△"):  # △ 之後是「參見其他成語」的索引，不是釋義本文
                break
            definition.append(line)
        return {
            "definition": strip_markers("".join(definition)),
            "meanings": split_meanings(row["用法說明-語義說明"]),
            "source": "；".join(strip_markers(s) for s in row["典源文獻名稱"].split("\n") if strip_markers(s)),
            "examples": [e for e in row["用法說明-例句"].split("\n") if e][:2],
            "synonyms": split_list(row["近義成語"]),
            "antonyms": split_list(row["反義成語"]),
        }


def char_first_grades() -> dict[str, int]:
    """每個字最早在幾年級的生字表出現（三家版本、上下學期合併）。"""
    first: dict[str, int] = {}
    for book in json.loads(VOCAB.read_text(encoding="utf-8")).values():
        grade = "一二三四五六".index(book["grade"][0]) + 1
        for lesson in book["lessons"].values():
            for item in lesson["characters"]:
                first[item["char"]] = min(first.get(item["char"], 9), grade)
    for ch in FIRST_GRADE_EXTRA:
        first[ch] = 1
    return first


# ---------------------------------------------------------------- 填字排版（規則和 NTTU 範本相同）
# 盤面座標：row 由上往下、col 由左往右。成語不是橫的（across）就是直的（down）。合法的盤面：
#   1. 兩個成語交叉的那一格，字要一樣，讀音也要一樣（兒童版加的：字盤上的注音要對）；同方向的成語不能重疊。
#   2. 任何兩個左右相鄰的格子一定屬於同一個橫的成語，上下相鄰的一定屬於同一個直的成語，
#      盤面上才不會出現「看起來像一個詞、其實不是」的連續格子。

STEP = {"across": (0, 1), "down": (1, 0)}


def word_cells(row: int, col: int, direction: str) -> list[tuple[int, int]]:
    dr, dc = STEP[direction]
    return [(row + k * dr, col + k * dc) for k in range(4)]


def layout_ok(placed: list[tuple[str, int, int, str]]) -> bool:
    owner: dict[tuple[int, int], dict] = {}
    for index, (word, row, col, direction) in enumerate(placed):
        for k, pos in enumerate(word_cells(row, col, direction)):
            cell = owner.setdefault(pos, {"ch": word[k], "across": None, "down": None})
            if cell["ch"] != word[k] or cell[direction] is not None:
                return False
            cell[direction] = index
    for (row, col), cell in owner.items():
        right = owner.get((row, col + 1))
        if right and (cell["across"] is None or cell["across"] != right["across"]):
            return False
        below = owner.get((row + 1, col))
        if below and (cell["down"] is None or cell["down"] != below["down"]):
            return False
    return True


def bounds(placed) -> tuple[int, int, int, int]:
    cells = [p for _, r, c, d in placed for p in word_cells(r, c, d)]
    return min(p[0] for p in cells), max(p[0] for p in cells), min(p[1] for p in cells), max(p[1] for p in cells)


def try_layout(words: list[str], zhuyin: dict[str, list[str]]) -> list[dict] | None:
    try:
        return build_layout(words, zhuyin)
    except ValueError:
        return None


def build_layout(words: list[str], zhuyin: dict[str, list[str]]) -> list[dict]:
    """第一個成語橫放；之後每個成語找一個已經在盤面上的成語，用共同的字垂直交叉。
    有好幾種放法時選盤面最小的（先比長邊，再比面積），結果固定、每次執行都一樣。"""
    placed = [(words[0], 0, 0, "across")]
    for word in words[1:]:
        options = []
        for other, row, col, direction in placed:
            turn = "down" if direction == "across" else "across"
            dr, dc = STEP[turn]
            for i, pos in enumerate(word_cells(row, col, direction)):
                for j, ch in enumerate(word):
                    if ch != other[i] or zhuyin[word][j] != zhuyin[other][i]:
                        continue
                    candidate = placed + [(word, pos[0] - j * dr, pos[1] - j * dc, turn)]
                    if layout_ok(candidate):
                        options.append(candidate)
        if not options:
            raise ValueError(f"「{word}」和盤面上的成語（{'、'.join(w for w, *_ in placed)}）沒有能交叉、讀音相同的字，"
                             "或交叉後會碰到別的成語")

        def size(p):
            r0, r1, c0, c1 = bounds(p)
            return max(r1 - r0 + 1, c1 - c0 + 1), (r1 - r0 + 1) * (c1 - c0 + 1)

        placed = min(options, key=size)
    r0, r1, c0, c1 = bounds(placed)
    if r1 - r0 + 1 > MAX_SIDE or c1 - c0 + 1 > MAX_SIDE:
        raise ValueError(f"{'、'.join(words)} 排出來是 {r1 - r0 + 1}×{c1 - c0 + 1}，超過 {MAX_SIDE}×{MAX_SIDE}")
    return [{"idiom": w, "row": r - r0, "col": c - c0, "dir": d} for w, r, c, d in placed]


# ---------------------------------------------------------------- 兒童版文字

def mask(text: str, idiom: str) -> str:
    """解題線索不能直接寫出答案：把成語本身遮成○○○○。"""
    return text.replace(idiom, "○○○○")


def narration(idiom: str, text: dict) -> str:
    """朗讀稿：成語 → 意思 → 故事（主角成語才有）→ 例句。全部是本專案自己寫的白話文字，之後照這份配音。"""
    parts = [f"{idiom}。", f"意思是：{text['explain']}"]
    if text.get("story"):
        parts.append(f"這個成語有一個故事。{text['story']}")
    parts.append(f"例句：{text['example']}")
    return "".join(parts)


def pick_decoys(words: list[dict], count: int, moe: Moe, common: set[str], first: dict[str, int],
                max_grade: int, band_idioms: list[str]) -> list[dict]:
    """挑戰關的干擾字：先從這一關成語的近義、反義成語裡，挑盤面上沒有、常見、而且這個年段教過的字；
    不夠的話，再從同年段其他關的成語裡挑。讀音取自那個成語的注音，字盤上的注音才會正確。"""
    on_board = {ch for w in words for ch in w["idiom"]}
    picked: list[dict] = []
    related = [o for w in words for o in w["moe"]["synonyms"] + w["moe"]["antonyms"]]
    for other in related + band_idioms:
        if other not in moe.main:
            continue
        for ch, zy in zip(other, moe.zhuyin(other)):
            if len(picked) >= count:
                return picked
            if (ch in on_board or ch in {p["ch"] for p in picked} or ch not in common
                    or first.get(ch, 9) > max_grade):
                continue
            picked.append({"ch": ch, "zhuyin": zy})
    return picked


# ---------------------------------------------------------------- 分年段與自動分組

def load_json(path: Path, default):
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else default


def merged_texts(selection: dict) -> dict:
    """cysd_texts.json 和 cysd_selection.json 的 idioms 逐欄合併（手挑的 108 個成語，解釋在 selection、畫面描述在 texts）。"""
    texts = {n: dict(t) for n, t in load_json(TEXTS, {}).items()}
    for n, t in selection.get("idioms", {}).items():
        texts[n] = {**texts.get(n, {}), **t}
    return texts


def band_of(label: dict, grade: int) -> str | None:
    """依分類標籤和字的年級決定國小年段；None 表示只放全區。
    age 是「幾年級的小朋友聽一兩句白話解釋就懂、也會碰到」，familiar 是常見程度（1 少見、3 很常見）。
    - 一二年級：age ≤ LOW_MAX_AGE，而且四個字都在二年級以前教過
    - 三四年級：age ≤ 4（字超過二年級的低年級成語也放這裡），字都在國小生字表裡
    - 五六年級：age ≤ 6、familiar ≥ HIGH_MIN_FAMILIAR，字都在國小生字表裡
    分類檔裡寫了 band 的，以人工指定為準。"""
    if label.get("band"):
        return None if label["band"] == ALL_BAND else label["band"]
    if label["familiar"] < MIN_FAMILIAR or grade > 6:
        return None
    if label["age"] <= LOW_MAX_AGE and grade <= 2:
        return "low"
    if label["age"] <= 4:
        return "mid"
    if label["age"] <= 6 and label["familiar"] >= HIGH_MIN_FAMILIAR:
        return "high"
    return None


ALL_BAND = "all"


def partition(pool: list[str], zhuyin: dict[str, list[str]], priority, cap_y: int = 15,
              cap_z: int = 25) -> tuple[list[list[str]], list[str]]:
    """把 pool 的成語分成一關 3 個，每個成語只用一次。
    先處理交叉對象最少的成語（最難排的先排），主角成語選 priority 最高的那一個。
    排不進三人組的，試著當某一關的第 4 個成語；還是排不進就回報，不放進任何一關。"""
    unplaced = set(pool)
    by_char: dict[str, set[str]] = defaultdict(set)
    for w in unplaced:
        for ch in set(w):
            by_char[ch].add(w)

    def partners(w: str) -> set[str]:
        return set().union(*(by_char[c] for c in set(w))) - {w}

    degree = {w: len(partners(w)) for w in unplaced}
    order_key = lambda w: (degree[w], -priority(w), w)  # noqa: E731
    levels: list[list[str]] = []
    for x in sorted(unplaced, key=order_key):
        if x not in unplaced:
            continue
        near = partners(x) & unplaced
        found = None
        for y in sorted(near, key=order_key)[:cap_y]:
            for z in sorted(((near | partners(y)) & unplaced) - {x, y}, key=order_key)[:cap_z]:
                trio = sorted([x, y, z], key=lambda w: (-priority(w), w))
                for words in (trio, [trio[0], trio[2], trio[1]]):
                    if try_layout(words, zhuyin):
                        found = words
                        break
                if found:
                    break
            if found:
                break
        if found:
            levels.append(found)
            unplaced -= set(found)
    left = []
    for x in sorted(unplaced):
        for lv in levels:
            if len(lv) == 3 and try_layout(lv + [x], zhuyin):
                lv.append(x)
                break
        else:
            left.append(x)
    return levels, left


# ---------------------------------------------------------------- 素材

def load_media() -> dict:
    return load_json(MEDIA_MANIFEST, {}).get("items", {})


def content_hash(*parts: str) -> str:
    return hashlib.sha256("\x1f".join(parts).encode("utf-8")).hexdigest()[:16]


def image_prompt(idiom: str, scene: str) -> str:
    return f"請畫一張情境圖，說明成語「{idiom}」的意思。畫面：{scene}\n{IMAGE_STYLE}"


def audio_key(narration_text: str) -> str:
    return content_hash(TTS_MODEL, TTS_VOICE, TTS_LANGUAGE, narration_text)


def image_key(idiom: str, scene: str) -> str:
    return content_hash(IMAGE_MODEL, IMAGE_ASPECT, image_prompt(idiom, scene))


def media_fields(word_id: str, media: dict, narration_text: str, idiom: str, scene: str) -> dict:
    """只有「列在 scripts/cysd_media.json、檔案真的在、而且是用目前的內容產生的」素材才寫進關卡資料。
    朗讀比對朗讀稿的 hash，情境圖比對畫面描述的 hash；文字改過的成語會自動退回「沒有素材」，等重新產生。
    從範本複製來的暫用圖（有 source、沒有 hash）照樣使用。"""
    out = {}
    entry = media.get(word_id, {})
    audio = entry.get("audio", {})
    if (audio.get("file") and narration_text and audio.get("hash") == audio_key(narration_text)
            and (MEDIA_DIR / audio["file"]).exists()):
        out["audio"] = MEDIA_URL + audio["file"]
    image = entry.get("image", {})
    image_current = image.get("hash") == image_key(idiom, scene) if image.get("hash") else bool(image.get("source"))
    if image.get("file") and image_current and (MEDIA_DIR / image["file"]).exists():
        out["image"] = MEDIA_URL + image["file"]
    return out


# ---------------------------------------------------------------- 組合與檢查

def build(draft: bool) -> tuple[dict, list[str], dict]:
    moe = Moe()
    first = char_first_grades()
    media = load_media()
    selection = load_json(SELECTION, {})
    labels: dict = load_json(CLASSIFICATION, {})
    texts: dict = merged_texts(selection)
    problems: list[str] = []

    counts: Counter = Counter()
    for name in moe.main:
        counts.update(set(name))
    common = {ch for ch, n in counts.items() if n >= 5}  # 在四字主條成語裡出現 5 次以上的字

    # 同一個字在所有主條成語裡的讀音：標出「這裡念的不是最常見的音」的字，配音時要特別聽
    readings: dict[str, Counter] = defaultdict(Counter)
    zhuyin: dict[str, list[str]] = {}
    no_reading: list[str] = []  # 《成語典》列了兩種讀音（例如難兄難弟），拆不成四個音節，不放進遊戲
    for name in moe.main:
        try:
            zhuyin[name] = moe.zhuyin(name)
        except ValueError:
            no_reading.append(name)
            continue
        for ch, zy in zip(name, zhuyin[name]):
            readings[ch][zy] += 1

    def grade_of(name: str) -> int:
        return max(first.get(ch, 9) for ch in name)

    # ---- 每個成語放在哪裡
    hand: dict[str, str] = {}  # 手挑關卡的成語 → 年段
    for band in selection["bands"]:
        for level in band.get("levels", []):
            for n in level["words"]:
                if n in hand:
                    problems.append(f"{n} 在手挑關卡裡出現兩次")
                hand[n] = band["id"]
    excluded = {n: lb for n, lb in labels.items() if lb.get("offensive", "none") != "none"}
    for n in hand:
        if n in excluded:
            problems.append(f"{n} 在手挑關卡裡，但分類標成 {excluded[n]['offensive']}")
    missing_labels = [n for n in moe.main if n not in labels and n not in hand]
    if missing_labels and not draft:
        problems.append(f"{len(missing_labels)} 個成語沒有分類標籤，例如：{'、'.join(missing_labels[:10])}")
    pools: dict[str, list[str]] = defaultdict(list)
    for n in moe.main:
        if n in excluded or n not in zhuyin:
            continue
        pools[ALL_BAND].append(n)
        band = hand.get(n) or (band_of(labels[n], grade_of(n)) if n in labels else None)
        if band:
            pools[band].append(n)

    def priority(n: str) -> int:
        lb = labels.get(n, {"familiar": 3})
        return lb.get("familiar", 2) * 2 + (1 if moe.main[n]["典故說明"] else 0)

    def ease(level_words: list[str]) -> tuple:
        lbs = [labels.get(n, {"age": 3, "familiar": 3}) for n in level_words]
        return (max(lb.get("age", 3) for lb in lbs), -min(lb.get("familiar", 3) for lb in lbs))

    used_text: set[str] = set()
    bands_out = []
    review: dict = {"bands": [], "excluded": excluded, "unplaced": {}, "labels": labels, "no_reading": no_reading}
    pages_out: dict[str, list] = {}
    for band in selection["bands"]:
        bid = band["id"]
        hand_levels = [lv for lv in band.get("levels", [])]
        rest = [n for n in pools[bid] if n not in {w for lv in hand_levels for w in lv["words"]}]
        auto, left = partition(rest, zhuyin, priority)
        auto.sort(key=ease)
        review["unplaced"][bid] = left
        tiers = band["auto_tiers"]
        plan = [(lv["tier"], lv["words"], True) for lv in hand_levels]
        plan += [(tiers[0] if i < len(auto) / 2 else tiers[-1], words, False) for i, words in enumerate(auto)]

        levels_out = []
        review_band = {**{k: band[k] for k in ("id", "name", "why")}, "levels": [], "hand": len(hand_levels)}
        for index, (tier_name, names, is_hand) in enumerate(plan, start=1):
            level_id = f"{bid}-{index:03d}"
            tier = TIERS[tier_name]
            placement = try_layout(names, zhuyin)
            if placement is None:
                problems.append(f"{level_id}：{'、'.join(names)} 排不出合法的盤面")
                continue
            words = []
            for k, spot in enumerate(placement):
                name = spot["idiom"]
                row = moe.main[name]
                fields = moe.fields(name)
                text = texts.get(name)
                ok = bool(text and text.get("explain") and text.get("example"))
                if not ok and not draft:
                    problems.append(f"{name}：缺少 explain 或 example（cysd_texts.json）")
                text = text or {}
                used_text.add(name)
                grade = grade_of(name)
                if bid != ALL_BAND and grade > band["max_char_grade"] and not (k == 0 and text.get("rare_chars_ok")):
                    problems.append(f"{name}：有字到 {grade if grade < 9 else '國中以上'} 年級才教，"
                                    f"超過{band['name']}的上限（{band['max_char_grade']} 年級）")
                odd = [f"{ch}念{zy}" for ch, zy in zip(name, zhuyin[name])
                       if len(readings[ch]) > 1 and readings[ch].most_common(1)[0][0] != zy]
                first_sense = fields["meanings"][0]["text"] if fields["meanings"] else fields["definition"]
                narr = narration(name, text) if ok else ""
                words.append({
                    "id": row["編號"],
                    "role": "main" if k == 0 else "cross",
                    "row": spot["row"], "col": spot["col"], "dir": spot["dir"],
                    "idiom": name,
                    "zhuyin": zhuyin[name],
                    "explain": text.get("explain", ""),
                    "clue": mask(text["explain"] if ok else first_sense, name),
                    "example": text.get("example", ""),
                    **({"story": text["story"]} if text.get("story") else {}),
                    "narration": narr,
                    "moe": fields,
                    **({"draft": True} if not ok else {}),
                    **media_fields(row["編號"], media, narr, name, text.get("scene", "")),
                    "_grade": grade, "_odd": odd, "_rare": text.get("rare_chars_ok", ""),
                    "_label": labels.get(name, {}), "_first": first_sense,
                })
            rows_n = 1 + max(w["row"] + (3 if w["dir"] == "down" else 0) for w in words)
            cols_n = 1 + max(w["col"] + (3 if w["dir"] == "across" else 0) for w in words)
            band_idioms = [n for n in pools[bid] if n not in names][:400]
            decoys = pick_decoys(words, tier["decoys"], moe, common, first, band["max_char_grade"], band_idioms)
            if len(decoys) < tier["decoys"]:
                problems.append(f"{level_id}：挑戰關找不到 {tier['decoys']} 個合適的干擾字")
            review_band["levels"].append({"id": level_id, "tier": tier_name, "rows": rows_n, "cols": cols_n,
                                          "decoys": decoys, "words": words, "hand": is_hand})
            levels_out.append({
                "id": level_id, "tier": tier_name, "givens": tier["givens"], "decoys": decoys,
                "rows": rows_n, "cols": cols_n,
                "words": [{k: v for k, v in w.items() if not k.startswith("_")} for w in words],
            })
        pages_out[bid] = levels_out
        idiom_count = sum(len(lv["words"]) for lv in levels_out)
        bands_out.append({"id": bid, "name": band["name"], "grades": band["grades"], "zhuyin": band["zhuyin_default"],
                          "levels": len(levels_out), "idioms": idiom_count,
                          "pages": max(1, -(-len(levels_out) // PAGE_SIZE))})
        review["bands"].append(review_band)

    unused = sorted(n for n in selection.get("idioms", {}) if n not in used_text)
    if unused:
        problems.append(f"cysd_selection.json 的 idioms 裡有沒放進任何一關的成語：{'、'.join(unused)}")
    index = {"version": 2, "pageSize": PAGE_SIZE, "bands": bands_out}
    return {"index": index, "pages": pages_out}, problems, review


# ---------------------------------------------------------------- 輸出

def board_lines(level: dict) -> list[str]:
    """把一關的盤面畫成文字：每個字一格，「．」是沒有格子的空位。"""
    grid = [["．"] * level["cols"] for _ in range(level["rows"])]
    for w in level["words"]:
        for k, ch in enumerate(w["idiom"]):
            r = w["row"] + (k if w["dir"] == "down" else 0)
            c = w["col"] + (k if w["dir"] == "across" else 0)
            grid[r][c] = ch
    return ["".join(row) for row in grid]


def write_outputs(data: dict) -> None:
    PUBLIC_DIR.mkdir(parents=True, exist_ok=True)
    for old in list(PUBLIC_DIR.glob("*.json")):
        old.unlink()  # 舊的分頁檔（關卡數變少時，多出來的頁不能留著）
    (PUBLIC_DIR / "bands.json").write_text(json.dumps(data["index"], ensure_ascii=False, separators=(",", ":")),
                                         encoding="utf-8")
    for bid, levels in data["pages"].items():
        for p in range(0, max(1, len(levels)), PAGE_SIZE):
            page = {"band": bid, "page": p // PAGE_SIZE, "levels": levels[p:p + PAGE_SIZE]}
            (PUBLIC_DIR / f"{bid}-{p // PAGE_SIZE:02d}.json").write_text(
                json.dumps(page, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def write_table(review: dict) -> None:
    """每個成語一列的選題表（CSV，Excel 可以直接開）。國小年段的成語也會出現在全區，所以一個成語可能有兩列。"""
    header = ["年段", "關卡", "角色", "成語", "《成語典》編號", "字的年級", "看得懂的年級", "常見程度",
              "意思（白話）", "例句", "《成語典》第一個義項", "讀音要確認", "備註"]
    with OUT_TABLE.open("w", encoding="utf-8-sig", newline="") as f:
        out = csv.writer(f)
        out.writerow(header)
        for band in review["bands"]:
            for level in band["levels"]:
                for w in level["words"]:
                    lb = w["_label"]
                    notes = []
                    if level["hand"]:
                        notes.append("手挑關卡")
                    if w.get("story"):
                        notes.append("有白話故事")
                    if w.get("image"):
                        notes.append("已有情境圖")
                    if w.get("draft"):
                        notes.append("白話解釋還沒寫")
                    if w["_rare"]:
                        notes.append("國小生字表沒有的字：" + w["_rare"])
                    out.writerow([band["name"], level["id"], "主角" if w["role"] == "main" else "交叉", w["idiom"], w["id"],
                                  f"{w['_grade']}" if w["_grade"] < 9 else "國中以上", lb.get("age", ""), lb.get("familiar", ""),
                                  w["explain"], w["example"], w["_first"], "、".join(w["_odd"]), "；".join(notes)])


def write_review(review: dict, data: dict) -> None:
    bands = {b["id"]: b for b in data["index"]["bands"]}
    kid_ids = {w["id"] for b in review["bands"] if b["id"] != ALL_BAND for lv in b["levels"] for w in lv["words"]}
    all_ids = {w["id"] for b in review["bands"] for lv in b["levels"] for w in lv["words"]}
    drafts = {w["idiom"] for b in review["bands"] for lv in b["levels"] for w in lv["words"] if w.get("draft")}
    has_image = {w["id"] for b in review["bands"] for lv in b["levels"] for w in lv["words"] if w.get("image")}
    has_audio = {w["id"] for b in review["bands"] for lv in b["levels"] for w in lv["words"] if w.get("audio")}
    example = next((lv for b in review["bands"] for lv in b["levels"] if lv["id"] == "mid-001"), None)
    lines = [
        "# 成語數獨：選題摘要",
        "",
        "這份文件由 `python scripts/build_cysd.py` 產生，每次執行都會重新產生，直接改這份文件的內容會被覆蓋。",
        "",
        "遊戲分四個區：國小三個年段（一二年級、三四年級、五六年級），以及「全區」（不分年齡，收錄教育部《成語典》"
        "所有四字主條成語，只排除仇恨、情色、詆毀三類）。每個成語放在哪一關、白話解釋和例句，列在和這份文件同一個資料夾"
        "（`docs/`）的 `cysd-idioms.csv`。這個檔案可以直接用 Excel 開，一個成語在每個排得進關卡的區各有一列，"
        "所以國小年段的成語通常有兩列（它的國小年段、全區）。被排除的成語、在每一區都排不進關卡的成語不在 CSV 裡，"
        "列在這份文件最後。",
        "",
        "## 遊戲裡的名詞",
        "",
        "- **盤面**：排成語的格子。每一關有 3 個成語像填字遊戲一樣交叉排列（少數關卡有 4 個）。",
        "- **主角成語**：這一關的主題成語，盤面上用金色標示，遊戲開始時它的四格都是空的；其他是交叉成語，會先填好幾個字。",
        "- **字盤**：盤面下方讓玩家挑字的字卡。",
        "- **答案卡**：玩家填對一個成語後，遊戲顯示的卡片，有白話解釋、例句和《成語典》原文。",
        "- **情境圖**：答案卡上配的一張插圖。**朗讀**：答案卡上念出白話解釋與例句的音檔。",
        "",
        "## 怎麼修改",
        "",
        "- **換年段或排除**：改 `scripts/cysd_classification.json` 裡那個成語的標籤（欄位說明在下面的「年段怎麼分」）。"
        "加上 `\"band\"` 可以直接指定年段：`low` 是一二年級、`mid` 是三四年級、`high` 是五六年級、`all` 表示只放全區。"
        "要排除，把 `offensive` 改成 `\"hate\"`（仇恨）、`\"sexual\"`（情色）或 `\"defame\"`（詆毀）；要取消排除，改成 `\"none\"`。",
        "- **改白話解釋、例句、情境圖的畫面描述**：改 `scripts/cysd_texts.json`。",
        "- **人工挑選的關卡，以及各年段的說明文字**：改 `scripts/cysd_selection.json`。每個國小年段最前面的 12 關是人工挑選的，"
        "後面的關卡由程式自動分組。",
        "- 改完再執行一次 `python scripts/build_cysd.py`。",
        "",
        "## 年段怎麼分",
        "",
        "每個成語先由 AI 標三個標籤，存在 `scripts/cysd_classification.json`：",
        "",
        "- **看得懂的年級**（欄位 `age`，1～7）：小朋友聽一兩句白話解釋就懂意思的最低年級。指的是聽得懂意思，不要求自己認得字；"
        "1～6 是國小一到六年級，7 表示國小用不到（太文言、太冷僻，或是愛情、官場、死亡這類大人的題材）。",
        "- **常見程度**（欄位 `familiar`，1～3）：1 少見、2 偶爾看到、3 很常見。",
        "- **是否屬於仇恨、情色、詆毀**（欄位 `offensive`：`none`、`hate`、`sexual`、`defame`；理由寫在 `reason`）。",
        "",
        "除了 AI 標的三個標籤，程式還會算出每個成語的「字的年級」：每個字的年級，以康軒、南一、翰林三家出版社的"
        "國小生字表裡最早教到這個字的年級為準；成語的四個字裡，"
        "最晚教到的那個字是幾年級，這個成語的字的年級就是幾年級。三家的國小生字表都沒有的字，算成國中以上。",
        "",
        "程式依下面的順序逐條檢查每個成語，符合哪一條就照那一條分配，後面的條件不再看，所以每個成語最多只放在一個國小年段。"
        "用 `\"band\"` 直接指定年段的成語不走這個檢查。",
        "",
        f"1. 常見程度不到 {MIN_FAMILIAR}，或字的年級在國中以上：只放全區。",
        f"2. 看得懂的年級 ≤ {LOW_MAX_AGE}，而且字的年級 ≤ 2：一二年級。看得懂的年級放寬到 {LOW_MAX_AGE}，是因為這些成語的字都在"
        "二年級以前教過，一二年級的盤面和字盤又預設標注音（其他區預設不標），小朋友讀得出來；意思稍難的部分由白話解釋和朗讀補上。",
        "3. 看得懂的年級 ≤ 4：三四年級。",
        f"4. 看得懂的年級 ≤ 6，而且常見程度是 {HIGH_MIN_FAMILIAR}（很常見）：五六年級。",
        "5. 其他：只放全區。",
        "",
        "沒有被排除的成語，不論分到哪個國小年段，也都放進全區。",
        "",
        "## 數量",
        "",
        "| 區 | 關卡 | 排進關卡的成語 | 這一區排不進關卡的成語 |",
        "| --- | --- | --- | --- |",
    ]
    for band in review["bands"]:
        b = bands[band["id"]]
        lines.append(f"| {band['name']} | {b['levels']} | {b['idioms']} | {len(review['unplaced'][band['id']])} |")
    in_all = {w["id"] for b in review["bands"] if b["id"] == ALL_BAND for lv in b["levels"] for w in lv["words"]}
    kid_only = sorted({w["idiom"] for b in review["bands"] if b["id"] != ALL_BAND for lv in b["levels"] for w in lv["words"]
                       if w["id"] not in in_all})
    lines += [
        "",
        f"- 國小三個年段排進關卡的成語合計 {len(kid_ids)} 個。遊戲裡所有排進關卡的成語（國小年段加全區，同一個成語只算一次）"
        f"共 {len(all_ids)} 個：全區 {len(in_all)} 個，再加上 {len(kid_only)} 個排進國小年段、但在全區排不進關卡的成語"
        f"（{'、'.join(kid_only)}）。白話解釋還沒寫的有 {len(drafts)} 個。",
        f"- 情境圖：國小年段每個成語一張，共 {len(kid_ids)} 張，目前有 {len(has_image & kid_ids)} 張，還要產生 "
        f"{len(kid_ids - has_image)} 張。只出現在全區、沒有放進國小年段的成語，先不畫情境圖。",
        f"- 朗讀：遊戲裡每個成語一段，共 {len(all_ids)} 段，目前有 {len(has_audio)} 段，還要產生 {len(all_ids - has_audio)} 段。",
        "- 排不進關卡的成語：程式在那一區分組時，沒辦法替它湊成一關。原因有兩種：一是找不到另一個成語能跟它共用一個字、"
        "而且這個字在兩個成語裡讀音相同，或交叉排列後盤面超過 6×6；二是程式一關一關依序湊，能跟它交叉的成語已經被先湊好的"
        "關卡用掉了（所以同一個成語可能在國小年段排得進，在成語更多的全區反而排不進）。它們不會出現在那一區的關卡裡，"
        "那一區也不用替它們準備情境圖和朗讀。"
        "如果同一個成語在另一區排得進關卡，它還是會出現在另一區的關卡裡。",
        "",
    ]
    if example:
        lines += ["## 盤面的樣子", "",
                  f"下面是三四年級第 1 關全部填完後的盤面（遊戲開始時，主角成語「{example['words'][0]['idiom']}」的四格是空的），"
                  "每個字是一格，「．」是沒有格子的空位：", "", "```",
                  *board_lines(example), "```", ""]
    lines += ["## 排不進關卡的成語", ""]
    if review["no_reading"]:
        lines.append(f"- 《成語典》替這個成語列了兩種讀音，程式無法判斷每個字該標哪一個注音，所以沒有放進任何關卡"
                     f"（{len(review['no_reading'])} 個）：" + "、".join(review["no_reading"]))
    for band in review["bands"]:
        left = review["unplaced"][band["id"]]
        if left:
            lines.append(f"- {band['name']}（{len(left)} 個）：{'、'.join(left)}")
    pending = sorted((n, lb["reason"]) for n, lb in review["labels"].items()
                     if lb.get("offensive", "none") == "none" and "待確認" in lb.get("reason", ""))
    if pending:
        where = {w["idiom"]: b["name"] for b in review["bands"] if b["id"] != ALL_BAND for lv in b["levels"] for w in lv["words"]}
        lines += ["", "## 待確認的成語（目前沒有排除）", "",
                  "下面這些成語，AI 分類時無法確定是否屬於仇恨、情色或詆毀。它們在 `scripts/cysd_classification.json` 裡的 "
                  "`offensive` 目前是 `\"none\"`（沒有排除），`reason` 以「待確認：」開頭。它們會照上面的規則分配，"
                  "所以除了全區，也可能出現在某個國小年段；分到哪個國小年段，列在下表的「國小年段」欄。"
                  "確認要排除，把 `offensive` 改成 `\"hate\"`（仇恨）、`\"sexual\"`（情色）或 `\"defame\"`（詆毀）；"
                  "確認不用排除，把 `reason` 刪掉，這個成語就不會再列在這裡。", "",
                  "| 成語 | 國小年段 | 為什麼拿不準 |", "| --- | --- | --- |"]
        tr = {"（hate）": "（屬於仇恨類）", "（sexual）": "（屬於情色類）", "（defame）": "（屬於詆毀類）"}
        for n, r in pending:
            text = r.replace("待確認：", "")
            for k, v in tr.items():
                text = text.replace(k, v)
            lines.append(f"| {n} | {where.get(n, '只在全區')} | {text} |")
    lines += ["", "## 排除的成語（仇恨、情色、詆毀）", "",
              "這些成語不會出現在任何一個國小年段，也不會出現在全區。要放回來，把 `scripts/cysd_classification.json` "
              "裡的 `offensive` 改成 `\"none\"`。", "",
              "| 成語 | 類別 | 理由 |", "| --- | --- | --- |"]
    kind = {"hate": "仇恨", "sexual": "情色", "defame": "詆毀"}
    for n, lb in sorted(review["excluded"].items(), key=lambda kv: (kv[1]["offensive"], kv[0])):
        lines.append(f"| {n} | {kind.get(lb['offensive'], lb['offensive'])} | {lb.get('reason', '')} |")
    lines.append("")
    OUT_REVIEW.write_text("\n".join(lines), encoding="utf-8")


def main() -> None:
    draft = "--draft" in sys.argv
    data, problems, review = build(draft)
    if problems:
        print("檢查沒有通過，沒有寫任何檔案：")
        for p in problems[:60]:
            print(" -", p)
        if len(problems) > 60:
            print(f" …另外還有 {len(problems) - 60} 項")
        sys.exit(1)
    write_outputs(data)
    write_table(review)
    write_review(review, data)
    for b in data["index"]["bands"]:
        print(f"{b['name']}：{b['levels']} 關、{b['idioms']} 個成語、{b['pages']} 頁"
              f"（排不進 {len(review['unplaced'][b['id']])} 個）")
    print(f"排除 {len(review['excluded'])} 個；已寫入 frontend/public/cysd/、{OUT_REVIEW.relative_to(ROOT)}、"
          f"{OUT_TABLE.relative_to(ROOT)}" + ("（草稿模式：缺白話解釋的成語暫時用《成語典》義項當線索）" if draft else ""))


if __name__ == "__main__":
    main()
