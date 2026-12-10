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
MEDIA_MANIFEST = ROOT / "scripts" / "cysd_media.json"
PUBLIC_DIR = ROOT / "frontend" / "public" / "cysd"
MEDIA_DIR = PUBLIC_DIR / "media"
OUT_DATA = PUBLIC_DIR / "levels.json"
OUT_REVIEW = ROOT / "docs" / "cysd-idioms.md"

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


# ---------------------------------------------------------------- 組合與檢查

def load_media() -> dict:
    if not MEDIA_MANIFEST.exists():
        return {}
    return json.loads(MEDIA_MANIFEST.read_text(encoding="utf-8")).get("items", {})


def media_fields(word_id: str, media: dict) -> dict:
    """只有「列在 scripts/cysd_media.json、而且檔案真的在」的素材才寫進 levels.json。"""
    out = {}
    entry = media.get(word_id, {})
    for kind in ("image", "audio"):
        file = entry.get(kind, {}).get("file")
        if file and (MEDIA_DIR / file).exists():
            out[kind] = f"/cysd/media/{file}"
    return out


def build() -> tuple[dict, list[str], dict]:
    moe = Moe()
    first = char_first_grades()
    media = load_media()
    selection = json.loads(SELECTION.read_text(encoding="utf-8"))
    texts: dict = selection["idioms"]
    problems: list[str] = []

    counts: Counter = Counter()
    for name in moe.main:
        counts.update(set(name))
    common = {ch for ch, n in counts.items() if n >= 5}  # 在四字主條成語裡出現 5 次以上的字

    # 同一個字在所有主條成語裡的讀音：用來標出「這裡念的不是最常見的音」的破音字，配音時要特別聽
    readings: dict[str, Counter] = defaultdict(Counter)
    for name in moe.main:
        try:
            for ch, zy in zip(name, moe.zhuyin(name)):
                readings[ch][zy] += 1
        except ValueError:
            continue

    used: dict[str, str] = {}
    bands_out = []
    review: dict = {"bands": []}
    for band in selection["bands"]:
        levels_out = []
        review_band = {**{k: band[k] for k in ("id", "name", "why")}, "levels": []}
        for index, level in enumerate(band["levels"], start=1):
            level_id = f"{band['id']}-{index:02d}"
            names = level["words"]
            tier = TIERS.get(level["tier"])
            if tier is None:
                problems.append(f"{level_id}：tier 只能是 {'、'.join(TIERS)}")
                continue
            missing = [n for n in names if n not in moe.main]
            if missing:
                problems.append(f"{level_id}：{'、'.join(missing)} 不是《成語典》的四字主條成語")
                continue
            for n in names:
                if n in used:
                    problems.append(f"{n} 同時出現在 {used[n]} 和 {level_id}（一個成語只放在一關）")
                used[n] = level_id
            zhuyin = {n: moe.zhuyin(n) for n in names}
            try:
                placement = build_layout(names, zhuyin)
            except ValueError as exc:
                problems.append(f"{level_id}：{exc}")
                continue
            words = []
            for k, spot in enumerate(placement):
                name = spot["idiom"]
                row = moe.main[name]
                text = texts.get(name)
                if not text or not text.get("explain") or not text.get("example"):
                    problems.append(f"{name}：cysd_selection.json 的 idioms 裡缺少 explain 或 example")
                    continue
                if k == 0 and band["id"] != "low" and not text.get("story"):
                    problems.append(f"{name}：三到六年級的主角成語要有 story（白話故事）")
                grade = max(first.get(ch, 9) for ch in name)
                if grade > band["max_char_grade"] and not (k == 0 and text.get("rare_chars_ok")):
                    problems.append(f"{name}：有字到 {grade if grade < 9 else '國中以上'} 年級才教，"
                                    f"超過{band['name']}的上限（{band['max_char_grade']} 年級）")
                odd = [f"{ch}念{zy}" for ch, zy in zip(name, zhuyin[name])
                       if len(readings[ch]) > 1 and readings[ch].most_common(1)[0][0] != zy]
                words.append({
                    "id": row["編號"],
                    "role": "main" if k == 0 else "cross",
                    "row": spot["row"], "col": spot["col"], "dir": spot["dir"],
                    "idiom": name,
                    "zhuyin": zhuyin[name],
                    "explain": text["explain"],
                    "clue": mask(text["explain"], name),
                    "example": text["example"],
                    **({"story": text["story"]} if text.get("story") else {}),
                    "narration": narration(name, text),
                    "moe": moe.fields(name),
                    **media_fields(row["編號"], media),
                    "_grade": grade, "_odd": odd, "_rare": text.get("rare_chars_ok", ""),
                })
            if len(words) != len(names):
                continue
            rows_n = 1 + max(w["row"] + (3 if w["dir"] == "down" else 0) for w in words)
            cols_n = 1 + max(w["col"] + (3 if w["dir"] == "across" else 0) for w in words)
            band_idioms = [n for lv in band["levels"] for n in lv["words"] if n not in names]
            decoys = pick_decoys(words, tier["decoys"], moe, common, first, band["max_char_grade"], band_idioms)
            if len(decoys) < tier["decoys"]:
                problems.append(f"{level_id}：挑戰關找不到 {tier['decoys']} 個合適的干擾字")
            review_band["levels"].append({"id": level_id, "tier": level["tier"], "rows": rows_n, "cols": cols_n,
                                          "decoys": decoys, "words": words})
            levels_out.append({
                "id": level_id, "tier": level["tier"], "givens": tier["givens"], "decoys": decoys,
                "rows": rows_n, "cols": cols_n,
                "words": [{k: v for k, v in w.items() if not k.startswith("_")} for w in words],
            })
        bands_out.append({"id": band["id"], "name": band["name"], "grades": band["grades"],
                          "zhuyin": band["zhuyin_default"], "levels": levels_out})
        review["bands"].append(review_band)

    unused = sorted(set(texts) - set(used))
    if unused:
        problems.append(f"idioms 裡有沒放進任何一關的成語：{'、'.join(unused)}")
    return {"version": 1, "bands": bands_out}, problems, review


# ---------------------------------------------------------------- 審閱表

def board_lines(level: dict) -> list[str]:
    """把一關的盤面畫成文字：每個字一格，「．」是沒有格子的空位。"""
    grid = [["．"] * level["cols"] for _ in range(level["rows"])]
    for w in level["words"]:
        for k, ch in enumerate(w["idiom"]):
            r = w["row"] + (k if w["dir"] == "down" else 0)
            c = w["col"] + (k if w["dir"] == "across" else 0)
            grid[r][c] = ch
    return ["".join(row) for row in grid]


def write_review(review: dict, data: dict) -> None:
    example = next(lv for band in data["bands"] for lv in band["levels"] if lv["id"] == "mid-01")
    example_board = board_lines(example)
    total = sum(len(level["words"]) for band in data["bands"] for level in band["levels"])
    with_image = sum(1 for band in data["bands"] for level in band["levels"] for w in level["words"] if "image" in w)
    with_audio = sum(1 for band in data["bands"] for level in band["levels"] for w in level["words"] if "audio" in w)
    lines = [
        "# 成語數獨：選題表",
        "",
        "這份表由 `python scripts/build_cysd.py` 產生。要換成語、調整關卡，或修改本專案自己寫的文字"
        "（「意思（小朋友版）」欄、例句、白話故事，以及每個年段標題下面那段說明），請改 `scripts/cysd_selection.json`，"
        "再執行一次 `python scripts/build_cysd.py`。這份文件（docs/cysd-idioms.md）每次執行都會重新產生，"
        "直接改這份文件的內容會被覆蓋。",
        "",
        "## 遊戲裡的名詞",
        "",
        "- **盤面**：要填字的格子。每一關有 3 個成語像填字遊戲一樣交叉排列，橫的從左讀到右、直的從上讀到下。"
        "表格「盤面」欄的 4×6 表示 4 列（橫的，決定高度）、6 欄（直的，決定寬度）。下面是三四年級第 1 關"
        "（關卡編號 mid-01，主角成語「守株待兔」）的盤面，字的位置就是程式實際排出來的位置：",
        "",
        "  ```",
        *[f"  {line}" for line in example_board],
        "  ```",
        "",
        "  怎麼讀這張圖：每個字是一格，「．」是沒有格子的空位。第 4 列「守株待兔」是主角成語（橫）；"
        "第 2 列「自強不息」是交叉成語（橫）；第 3 欄由上往下的「迫不及待」也是交叉成語（直）。"
        "「不」那一格同時屬於「自強不息」和「迫不及待」，「待」那一格同時屬於「迫不及待」和「守株待兔」，"
        "這兩格就是共用的格子。",
        "- **主角成語**：這一關的主題成語，盤面上用金色標示。遊戲開始時它的四格都是空的。",
        "- **交叉成語**：另外兩個成語。每個交叉成語至少和盤面上的另一個成語（主角成語或另一個交叉成語）共用一格，"
        "共用的格子裡的字和讀音在兩個成語裡相同；有的交叉成語同時和另外兩個成語各共用一格（例如上圖的「迫不及待」）。"
        "遊戲開始時，每個交叉成語會有幾格已經填好字，小朋友只要填其他的空格；後面說的「先給字」就是指這些已經填好的格子，"
        "填好幾格由這一關的難度決定（見下面的「難度」）。",
        "- **字盤**：盤面下方讓小朋友挑字的字卡。字卡就是所有空格的正確字，順序打亂；"
        "挑戰關還會多放 2 個用不到的字（干擾字，見下面的「難度」）。",
        "- **難度**：入門關每個交叉成語先給 2 個字；進階關先給 1 個字；挑戰關先給 1 個字，"
        "字盤還會多放 2 個用不到的字（干擾字）。共用的那一格不先給字。一個交叉成語如果同時和兩個成語各共用一格"
        "（例如上圖的「迫不及待」），就只剩兩格不和別的成語共用；"
        "這時不管是哪一種難度，都最多只先給 1 個字，至少留一格讓小朋友填。",
        "- **答案卡**：答對一個成語後出現的卡片，有情境圖、四個字和注音、意思（小朋友版）、故事、"
        "例句，以及《成語典》原文（「釋義」欄的內容、「語義說明」裡的全部義項、出處、例句、近義和反義，照原文不改寫）。故事只有備註欄標「有白話故事」的主角成語才有。",
        "",
        "## 數量與欄位說明",
        "",
        f"- 三個年段各 12 關，每關 1 個主角成語、2 個交叉成語，共 **{total} 個成語**，一個成語只出現在一關。",
        f"- 每個成語都要一張情境圖和一段朗讀音檔，各 {total} 份。情境圖目前有 {with_image} 張"
        f"（備註欄標「已有情境圖」的成語），還要產生 {total - with_image} 張；朗讀音檔目前有 {with_audio} 段，"
        f"還要產生 {total - with_audio} 段。",
        "- 「字的年級」：先找出每個字最早在哪一年級的生字表出現（康軒、南一、翰林三家出版社、上下學期都算，"
        "取最早的一家），再取四個字裡最晚的那一個。也就是說，四個字裡的每一個字，都至少有一家版本在這個年級或更早的"
        "年級教過，但四個字不一定是同一家教的。如果有任何一個字在三家出版社的國小生字表裡都找不到，這一欄就寫「國中以上」。"
        "一～十與「犬」在一年級上學期學注音時就會教，生字表沒有列，程式當作一年級。",
        "- 「意思（小朋友版）」：本專案自己寫的白話解釋。遊戲會把它當作線索顯示給小朋友；解釋裡如果出現這個成語完整的四個字，"
        "遊戲會把這四個字顯示成○○○○；只出現其中幾個字，或出現的是別的成語時都不遮（例如「對牛彈琴」的解釋裡有「彈琴」「牛」，"
        "等於多一點提示）。"
        "這段解釋也會寫進朗讀稿（之後產生朗讀音檔用的文字稿）。",
        "- 「《成語典》第一個義項」：教育部《成語典》「語義說明」的第一個意思，照原文。有些成語的第一個義項和小朋友版不同。"
        "有的是字面意思，例如「開門見山」的第一個義項是「一開門就見到山巒」，小朋友版寫的是比喻的意思（說話一開始就說重點）；"
        "有的是另一個意思，例如「四海為家」的第一個義項是「形容富有四海，天下一家」，小朋友版選的是《成語典》後面一個義項的意思，"
        "寫成「到處走來走去，沒有固定住的地方」（這是小朋友版的文字，不是《成語典》原文）。小朋友版選的是現在最常用的意思；答案卡會把《成語典》的全部義項都列出來。",
        "- 備註欄的「讀音要確認」：這個字有兩個以上的讀音，而且它在這個成語裡的讀音，不是它在《成語典》四字主條成語裡"
        "最常出現的讀音。「四字主條成語」是指《成語典》正式收錄、有完整釋義和典故、由四個字組成的成語，"
        "不含只列為參考的其他寫法；程式統計這個字在這些成語裡每一個讀音出現幾次，拿次數最多的讀音來比較。"
        "程式只統計成語裡的讀音，不考慮日常說話時哪個讀音比較常用。所以只要另一個讀音在成語裡出現得比較多，"
        "日常最常用的讀音也會被標出來，例如「車水馬龍」的「車」念ㄔㄜ。"
        "這個標記只是提醒：產生朗讀音檔以後，要聽一下這個字有沒有念對。",
        "- 備註欄的「有白話故事」：這個主角成語的典故，已經改寫成小朋友讀得懂的白話故事，答對後顯示在答案卡，也會寫進朗讀稿，之後產生朗讀音檔時一起念出來。"
        "「已有情境圖」：這個成語已經有情境圖。「國小生字表沒有的字」：主角成語裡有字在三家出版社的國小生字表都找不到"
        "（「字的年級」欄寫「國中以上」），後面寫仍然選它的理由。字要到五、六年級才教、但還在國小生字表內的，"
        "不會有這個標記。",
        "",
    ]
    for band in review["bands"]:
        lines += [f"## {band['name']}", "", band["why"], ""]
        lines += ["| 關卡 | 難度 | 盤面 | 主角成語 | 交叉成語 |", "| --- | --- | --- | --- | --- |"]
        for level in band["levels"]:
            main = level["words"][0]["idiom"]
            crosses = "、".join(w["idiom"] for w in level["words"][1:])
            tier = level["tier"] + (f"（干擾字：{'、'.join(d['ch'] for d in level['decoys'])}）" if level["decoys"] else "")
            lines.append(f"| {level['id']} | {tier} | {level['rows']}×{level['cols']} | {main} | {crosses} |")
        lines += ["", "| 成語 | 角色 | 字的年級 | 意思（小朋友版） | 《成語典》第一個義項 | 備註 |",
                  "| --- | --- | --- | --- | --- | --- |"]
        for level in band["levels"]:
            for w in level["words"]:
                first_sense = w["moe"]["meanings"][0]["text"] if w["moe"]["meanings"] else w["moe"]["definition"]
                notes = []
                if w["_odd"]:
                    notes.append("讀音要確認：" + "、".join(w["_odd"]))
                if w["_rare"]:
                    notes.append("國小生字表沒有的字：" + w["_rare"])
                if "story" in w:
                    notes.append("有白話故事")
                if "image" in w:
                    notes.append("已有情境圖")
                grade = f"{w['_grade']} 年級" if w["_grade"] < 9 else "國中以上"
                role = "主角" if w["role"] == "main" else "交叉"
                lines.append(f"| {w['idiom']} | {role} | {grade} | {w['explain']} | {first_sense} | {'；'.join(notes)} |")
        lines.append("")
    OUT_REVIEW.parent.mkdir(parents=True, exist_ok=True)
    OUT_REVIEW.write_text("\n".join(lines), encoding="utf-8")


def main() -> None:
    data, problems, review = build()
    if problems:
        print("檢查沒有通過，沒有寫任何檔案：")
        for p in problems:
            print(" -", p)
        sys.exit(1)
    PUBLIC_DIR.mkdir(parents=True, exist_ok=True)
    OUT_DATA.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    write_review(review, data)
    for band in data["bands"]:
        words = [w for level in band["levels"] for w in level["words"]]
        print(f"{band['name']}：{len(band['levels'])} 關、{len(words)} 個成語")
        for level in band["levels"]:
            print(f"  {level['id']} {level['tier']} {level['rows']}×{level['cols']}："
                  + "、".join(w["idiom"] for w in level["words"]))
    size = OUT_DATA.stat().st_size / 1024
    print(f"已寫入 {OUT_DATA.relative_to(ROOT)}（{size:.0f} KB）與 {OUT_REVIEW.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
