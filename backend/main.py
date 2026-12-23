"""
RightWrite - 國小改錯字練習神器
Backend API server
"""
import json
import logging
import math
import mimetypes
import os
import random
import re
from functools import lru_cache
from pathlib import Path
from typing import Sequence, TypeVar

logger = logging.getLogger(__name__)

from pypinyin import pinyin, Style
from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from vocab_data import (
    get_grade_registry,
    get_grade_info,
    get_known_characters,
    get_vocab_data,
    get_all_characters_in_range,
    get_all_compounds_in_range,
)
from recognition import (
    recognize_with_gemini as _recognize_with_gemini,
    recognize_with_vision_api as _recognize_with_vision_api,
)
import auth
import usage
import yzqj


T = TypeVar("T")


def _weighted_sample_without_replacement(
    population: Sequence[T], weights: Sequence[float], k: int
) -> list[T]:
    """Sample k items from population without replacement, weighted.

    Uses Efraimidis-Spirakis algorithm: each item gets key = random()**(1/weight),
    take top-k by key. Items with weight <= 0 are excluded.
    """
    if len(population) != len(weights):
        raise ValueError("population and weights must have the same length")
    if k <= 0 or not population:
        return []
    pairs = [
        (random.random() ** (1.0 / w) if w > 0 else -math.inf, item)
        for item, w in zip(population, weights)
    ]
    pairs.sort(key=lambda p: p[0], reverse=True)
    # Drop -inf entries (weight 0) so they're never selected
    filtered = [item for key, item in pairs if key != -math.inf]
    return filtered[:k]


app = FastAPI(title="RightWrite API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# 一字千金（多人即時成語改錯競賽）
app.include_router(yzqj.router)
app.include_router(yzqj.ws_router)


@app.on_event("startup")
def _start_usage_flusher() -> None:
    usage.start_flusher()


@app.on_event("shutdown")
def _flush_usage() -> None:
    usage.STORE.flush()

# ---------------------------------------------------------------------------
# Pydantic models
# ---------------------------------------------------------------------------

class GenerateArticleRequest(BaseModel):
    start_lesson: int
    end_lesson: int
    mode: str = "article"  # "sentence" or "article"
    grade_id: str = "grade4"
    weighted_chars: dict[str, float] | None = None  # NEW
    # 前幾次練習出過的詞,最近的一輪排在最前面。用來避免同一課連做兩次拿到同一批題目。
    recent_rounds: list[list[str]] | None = None
    # 前幾次出過的「詞|正字|錯字」變體,用來讓重複的詞至少換一個錯字。
    recent_variants: list[str] | None = None
    # 這位小朋友在這個範圍裡還沒改對過的字。每次最多拿一半的題目來考這些字,
    # 關卡地圖上「這一課的字全部改對」才一定做得到(見 _pick_focus_entries)。
    focus_chars: list[str] | None = None


class GenerateArticleResponse(BaseModel):
    original_text: str
    display_text: str
    wrong_chars: list[dict]  # [{position, wrong_char, correct_char, lesson}]
    total_wrong: int
    zhuyin: list[str]  # per-character zhuyin, same length as display_text


class RecognizeRequest(BaseModel):
    image_data: str  # base64-encoded PNG from canvas
    expected_char: str


class RecognizeResponse(BaseModel):
    recognized_char: str
    is_correct: bool
    confidence: float


class CheckAnswerRequest(BaseModel):
    expected_char: str
    user_char: str


# ---------------------------------------------------------------------------
# Article generation with intentional wrong characters
# ---------------------------------------------------------------------------


def _generate_zhuyin(text: str) -> list[str]:
    """Generate per-character zhuyin for the display text.

    Process line-by-line so that newlines don't cause pypinyin to merge
    tokens across line boundaries (e.g. ``。\\n`` → single reading).
    """
    result: list[str] = []
    for i, line in enumerate(text.split("\n")):
        if i > 0:
            result.append("")  # placeholder for the \n character
        readings = pinyin(line, style=Style.BOPOMOFO, heteronym=False)
        for char, reading_list in zip(line, readings):
            if '\u4e00' <= char <= '\u9fff':
                result.append(reading_list[0])
            else:
                result.append("")
    return result


def _build_char_lookup(start_lesson: int, end_lesson: int, grade_id: str = "grade4") -> dict[str, list[str]]:
    """Build a char -> similar_wrong lookup from the lesson range."""
    data = get_vocab_data(grade_id)
    lookup = {}
    for lesson_num, lesson_data in data.items():
        if start_lesson <= lesson_num <= end_lesson:
            for c in lesson_data["characters"]:
                if c["similar_wrong"]:
                    lookup[c["char"]] = c["similar_wrong"]
    return lookup


@lru_cache(maxsize=8192)
def _reading(char: str) -> tuple[str, str]:
    """(含聲調的常用讀音, 去掉聲調的讀音),例如 稻 → ("dao4", "dao")。

    刻意不開 heteronym:pypinyin 會連罕用音一起吐出來(抗 除了 kang4 還有
    gang1),那樣 康 跟 抗 會被判成完全同音,反而選出小朋友唸起來不像的錯字。
    """
    toned = pinyin(char, style=Style.TONE3, heteronym=False)[0][0]
    return toned, toned.rstrip("12345")


def _sound_tier(correct: str, wrong: str) -> int:
    """錯字跟正字的讀音有多近:0=完全同音、1=同音不同調、2=讀音不同。

    改錯字要考的是「這個音該寫哪個字」。字形像但讀音差很遠的錯字(耳→聞、
    投→殺)放進句子裡只會變成語意不通的怪句,小朋友是靠「讀不順」發現的,
    不是靠辨字。資料裡這種配對佔了兩成多,所以挑錯字時要按讀音分級。
    """
    correct_toned, correct_base = _reading(correct)
    wrong_toned, wrong_base = _reading(wrong)
    if correct_toned == wrong_toned:
        return 0
    if correct_base == wrong_base:
        return 1
    return 2


# Gemini 造句失敗、課本又沒例句時的墊底句子。多備幾種,免得同一篇裡好幾句
# 長得一模一樣。
_FALLBACK_CHAR_SENTENCES = [
    "這一課學到的{}字,你會寫嗎?",
    "老師在黑板上寫了一個{}字。",
    "他把{}字寫得又大又工整。",
    "考試的時候,他把{}字寫錯了。",
]
_FALLBACK_WORD_SENTENCES = [
    "他學會了{}這個詞語。",
    "老師請大家用{}造一個句子。",
    "這一課的生詞裡有{}。",
]


def _plain_sentence(word: str) -> str:
    pool = _FALLBACK_CHAR_SENTENCES if len(word) == 1 else _FALLBACK_WORD_SENTENCES
    return random.choice(pool).format(word)


_GRADE_ORDER = ["一年級", "二年級", "三年級", "四年級", "五年級", "六年級"]


def _is_sentence(text: str) -> bool:
    """例句資料裡混了不是句子的東西:數字或括號開頭的是辭典式的釋義
    (「3.省、縣等自治單位。」),中間有換行的是好幾條釋義黏在一起(5,636 筆例句
    裡分別有 603 筆和 176 筆)。換行還會讓一題變成兩行,畫面上多出一個編號。"""
    return "\n" not in text and not re.match(r"\s*[\d（(]", text)


def _usable_example(sentence: str) -> bool:
    """別的詞語的例句能不能借來當題目:要是句子,而且不能太短(沒有上下文)
    或太長(小朋友讀不完)。"""
    return _is_sentence(sentence) and 6 <= len(sentence) <= 40


@lru_cache(maxsize=None)
def _example_sentences_up_to(grade_label: str) -> tuple[str, ...]:
    """這個年級和更低年級的課本(三個版本、每個學期)裡所有可用的例句。

    只往低年級找:高年級的例句生字太多,低年級的小朋友讀不懂,也就當不了上下文。
    認不得的年級(資料缺欄位)當成一年級,寧可找不到也不要拿太難的句子。
    """
    limit = _GRADE_ORDER.index(grade_label) if grade_label in _GRADE_ORDER else 0
    found: set[str] = set()
    for gid, info in get_grade_registry().items():
        grade = info.get("grade")
        if grade not in _GRADE_ORDER or _GRADE_ORDER.index(grade) > limit:
            continue
        for lesson in get_vocab_data(gid).values():
            for item in list(lesson["characters"]) + list(lesson.get("compounds", [])):
                found.update(ex for ex in item.get("examples", []) if _usable_example(ex))
    return tuple(sorted(found))


def _context_sentence(comp: dict, grade_id: str) -> str | None:
    """Gemini 造不出句子時,替一題找一個「看得出哪個字錯了」的句子;找不到回 None。

    - 這一題自己的課本例句最好。
    - 詞語(兩個字以上)沒有例句也沒關係:詞語本身就是上下文,「放情」看得出
      該是「放晴」,套固定句型就可以。
    - 單獨一個字不行:「他把朵字寫錯了」完全看不出原本是哪個字。改找同年級或
      低年級課本裡含有這個字的例句;連這種句子都沒有,就回 None,這一題不出。
    """
    word = comp["word"]
    own = [ex for ex in comp.get("examples", []) if word in ex and _is_sentence(ex)]
    if own:
        return random.choice(own)
    if len(word) > 1:
        return _plain_sentence(word)
    grade = get_grade_info(grade_id).get("grade", "")
    borrowed = [ex for ex in _example_sentences_up_to(grade) if word in ex]
    return random.choice(borrowed) if borrowed else None


def _sentences_without_gemini(
    selected: list[dict], usable: list[dict], grade_id: str,
) -> tuple[list[dict], list[str]]:
    """Gemini 造句失敗時用的題目和句子。

    找不到上下文的題目(單獨一個字、又沒有任何課本例句)會被拿掉,改用範圍裡
    還沒選到、而且有上下文的題目補回來,補不滿就少出幾題。少幾題比出一題
    小朋友不可能答對的題目好:答不出來的字會一直留在「還沒改對」的名單裡,
    下一次又被優先考,關卡就永遠過不了。
    整個範圍連一題都湊不出來時才退回固定句型,至少不會回一篇空的文章。
    """
    kept: list[dict] = []
    sentences: list[str] = []
    for comp in selected:
        sentence = _context_sentence(comp, grade_id)
        if sentence is not None:
            kept.append(comp)
            sentences.append(sentence)
    missing = len(selected) - len(kept)
    if missing:
        chosen = {c["word"] for c in selected}
        spare = [c for c in usable if c["word"] not in chosen]
        random.shuffle(spare)
        for comp in spare:
            if missing == 0:
                break
            sentence = _context_sentence(comp, grade_id)
            if sentence is not None:
                kept.append(comp)
                sentences.append(sentence)
                missing -= 1
    if not kept:
        return selected, [_plain_sentence(c["word"]) for c in selected]
    return kept, sentences


def _pick_words_with_rotation(
    usable: list[dict],
    num_wrong: int,
    weighted_chars: dict[str, float] | None,
    recent_rounds: list[list[str]] | None,
) -> list[dict]:
    """從可用詞語中挑 num_wrong 個,盡量避開最近幾輪出過的詞。

    單課的可用詞語只有 8～11 個,而一次要出 5～8 題,純 random.sample 兩次
    的重疊率高達六到八成——小朋友會直接說「跟上次一樣」。所以先把詞池切成
    「這幾輪沒出過的」跟「出過的」,新詞優先抽完,真的不夠才從舊詞補,而且
    從最久沒出現的那一輪開始補。
    """
    # word -> 最近一次出現在第幾輪(0 = 上一次練習)
    rank: dict[str, int] = {}
    for round_index, words in enumerate(recent_rounds or []):
        for w in words:
            rank.setdefault(w, round_index)

    fresh = [c for c in usable if c["word"] not in rank]
    stale = [c for c in usable if c["word"] in rank]

    def take(pool: list[dict], k: int) -> list[dict]:
        if k <= 0 or not pool:
            return []
        if weighted_chars:
            weights = [
                max((weighted_chars.get(ch, 1.0) for _, ch in c["_swappable"]), default=1.0)
                for c in pool
            ]
            return _weighted_sample_without_replacement(pool, weights, k)
        return random.sample(pool, min(k, len(pool)))

    selected = take(fresh, num_wrong)
    if len(selected) < num_wrong:
        # 同一輪內先打散,再依「越舊越先補」排序(stable sort 保留打散結果)
        random.shuffle(stale)
        stale.sort(key=lambda c: rank[c["word"]], reverse=True)
        selected += stale[: num_wrong - len(selected)]

    # 題目順序也打散,免得重疊的詞每次都出現在同一個位置
    random.shuffle(selected)
    return selected


# 一次請求最多看幾個 focus_chars。一冊課本大約 250 個生字,多的直接丟掉。
_MAX_FOCUS_CHARS = 400


def _pick_focus_entries(
    usable: list[dict],
    range_chars: list[dict],
    char_lookup: dict[str, list[str]],
    focus_chars: list[str] | None,
    limit: int,
    recent_rounds: list[list[str]] | None,
) -> list[dict]:
    """替「還沒改對過的字」各出一題,最多 limit 題。

    為什麼需要:_pick_variant 在一個詞裡只挑同音/近音的字來錯,所以「碧綠」
    永遠錯在「綠」,「碧」這個字照一般規則一輩子考不到(整份題庫有 56 個這
    樣的字)。範圍大於一課時,沒被任何詞語收進來的生字也不會進題庫。前端的
    關卡地圖要讓小朋友把一課的字全部改對,所以由前端告訴後端還缺哪些字,這
    裡保證它們出得來。

    做法:每個字找一個含有它的詞,把 _swappable 縮到只剩這個字,後面的
    _pick_variant 就只能錯在它身上;找不到詞就用單字出題。先挑最近幾輪沒出
    過的詞,不夠才用出過的,免得連續兩次看到同一批句子。
    """
    if not focus_chars or limit <= 0:
        return []
    wanted = [ch for ch in dict.fromkeys(focus_chars[:_MAX_FOCUS_CHARS]) if ch in char_lookup]
    random.shuffle(wanted)
    char_info = {c["char"]: c for c in range_chars}
    recent_words = {w for words in (recent_rounds or []) for w in words}

    picked: list[dict] = []
    used_words: set[str] = set()
    done: set[str] = set()
    for allow_recent in (False, True):
        for ch in wanted:
            if len(picked) >= limit:
                return picked
            if ch in done:
                continue
            hosts = [
                c for c in usable
                if c["word"] not in used_words and any(s == ch for _, s in c["_swappable"])
            ]
            if hosts:
                fresh = [c for c in hosts if c["word"] not in recent_words]
                if not fresh and not allow_recent:
                    continue
                host = random.choice(fresh or hosts)
                idx = next(i for i, s in host["_swappable"] if s == ch)
                entry = {**host, "_swappable": [(idx, ch)]}
            else:
                # 沒有任何詞語含這個字(或含它的詞這一輪已經用掉) → 單字出題
                if ch in used_words or (ch in recent_words and not allow_recent):
                    continue
                info = char_info[ch]
                entry = {
                    "word": ch,
                    "examples": info.get("examples", []),
                    "lesson": info["lesson"],
                    "lesson_title": info["lesson_title"],
                    "_swappable": [(0, ch)],
                }
            used_words.add(entry["word"])
            done.add(ch)
            picked.append(entry)
    return picked


def _pick_variant(
    comp_info: dict,
    char_lookup: dict[str, list[str]],
    recent_variants: set[str],
) -> tuple[int, str, str]:
    """替一個詞挑「哪個字寫錯、錯成哪個字」。

    先按讀音分級(同音 > 同音不同調 > 不同音),同一級之內讓課本出現過的字
    優先(不然會挑到「婞」這種小朋友沒看過的同音字),再優先挑最近沒用過的
    組合。同一個詞本來就有好幾種考法(「環境」可以錯「環」也可以錯
    「境」,「境」又可以錯成敬／靜／竟),所以就算詞重複了,題目還是不一樣。
    """
    word = comp_info["word"]
    known = get_known_characters()
    groups: dict[tuple[int, int], list[tuple[int, str, str]]] = {}
    for idx, ch in comp_info["_swappable"]:
        for wrong in char_lookup[ch]:
            key = (_sound_tier(ch, wrong), 0 if wrong in known else 1)
            groups.setdefault(key, []).append((idx, ch, wrong))

    # 讀音相近排第一順位,同一級之內再讓課本出現過的字排前面。
    # 只有在整個詞連一個同音/近音錯字都湊不出來時,才退而用讀音不同的。
    order = [k for k in sorted(groups) if k[0] <= 1] or sorted(groups)
    for key in order:
        unused = [o for o in groups[key] if f"{word}|{o[1]}|{o[2]}" not in recent_variants]
        if unused:
            return random.choice(unused)
    # 該考的都考過了 → 回到最合適的那一組重來
    return random.choice(groups[order[0]])


# 一次最多出 8 題;題庫至少要有它的兩倍,下一次才有足夠的新題目可以換。
_MIN_POOL_FOR_ROTATION = 16

# 造句情境:每次抽一個帶進 prompt,同一個詞第二次出現時句子才不會又是同一句。
_SENTENCE_FLAVOURS = [
    "校園生活",
    "家裡的日常",
    "動物或大自然",
    "運動和遊戲",
    "節慶或旅行",
    "科學小知識",
    "和朋友相處",
    "吃的東西",
    "天氣與四季",
    "幫忙做家事",
]


def _generate_sentences_with_gemini(words: list[str]) -> list[str]:
    """Use Gemini to generate natural sentences, each containing one of the given words."""
    from google import genai
    from google.genai import types

    words_list = "、".join(words)
    flavour = random.choice(_SENTENCE_FLAVOURS)
    prompt = (
        f"請為以下每個詞語各造一個適合國小四年級學生閱讀的句子。\n"
        f"詞語：{words_list}\n\n"
        f"規則：\n"
        f"- 每個詞語造一個句子，句子長度 15～30 字\n"
        f"- 句子必須完整包含該詞語（不可拆開或變形）\n"
        f"- 清單裡若是單個字，請把它用在一個常見的詞裡，讓句子讀起來自然\n"
        f"- 用字遣詞要符合國小四年級程度\n"
        f"- 這批句子的情境請圍繞「{flavour}」，但每一句的畫面不要重複\n"
        f"- 請寫全新的句子，不要用課本或字典裡的標準例句\n"
        f"- 每行一個句子，句子結尾要有句號\n"
        f"- 只輸出句子，不要編號、不要詞語標示、不要任何多餘文字\n"
        f"- 共 {len(words)} 個句子，順序與詞語順序一致"
    )

    client = genai.Client()
    response = client.models.generate_content(
        model="gemini-3.1-flash-lite-preview",
        contents=prompt,
        config=types.GenerateContentConfig(
            thinking_config=types.ThinkingConfig(thinking_budget=256),
            temperature=1.1,
        ),
    )

    lines = [line.strip() for line in response.text.strip().split("\n") if line.strip()]
    if len(lines) < len(words):
        raise ValueError(f"Gemini returned {len(lines)} sentences for {len(words)} words")
    return lines[:len(words)]


def generate_article_with_errors(
    start_lesson: int,
    end_lesson: int,
    mode: str = "article",
    grade_id: str = "grade4",
    weighted_chars: dict[str, float] | None = None,
    recent_rounds: list[list[str]] | None = None,
    recent_variants: list[str] | None = None,
    focus_chars: list[str] | None = None,
) -> dict:
    """
    Generate content with wrong characters from the selected lessons.
    Uses compound words (詞語) as the unit — each wrong character always
    appears within a word in a Gemini-generated sentence, so there is enough
    context for students to identify the error.
    """
    compounds_pool = get_all_compounds_in_range(start_lesson, end_lesson, grade_id)
    char_lookup = _build_char_lookup(start_lesson, end_lesson, grade_id)

    # Filter to compounds that have swappable characters
    usable = []
    for comp in compounds_pool:
        word = comp["word"]
        swappable = [(i, ch) for i, ch in enumerate(word) if ch in char_lookup]
        if not swappable:
            continue
        usable.append({**comp, "_swappable": swappable})
    range_chars = get_all_characters_in_range(start_lesson, end_lesson, grade_id)

    # 只選一課時,有詞語的題目只有 8～11 個,一次就要出 5～8 題,連做兩次一定
    # 撞在一起。這時把「沒被任何詞語收進來的生字」也拉進題庫——這些生字本來
    # 就永遠不會被考到,補進來既擴大題庫又補上死角。範圍夠大(約兩課以上)就
    # 維持原本只用詞語的做法,上下文比較充足。
    if len(usable) < _MIN_POOL_FOR_ROTATION:
        covered = {ch for comp in usable for ch in comp["word"]}
        for c in range_chars:
            if c["char"] in covered or not c["similar_wrong"]:
                continue
            covered.add(c["char"])
            usable.append({
                "word": c["char"],
                "examples": c.get("examples", []),
                "lesson": c["lesson"],
                "lesson_title": c["lesson_title"],
                "_swappable": [(0, c["char"])],
            })

    if not usable:
        raise HTTPException(status_code=400, detail="No usable compounds found for the selected range")

    if mode == "sentence":
        num_wrong = min(random.randint(5, 7), len(usable))
    else:
        num_wrong = min(random.randint(5, 8), len(usable))

    # 還沒改對過的字最多佔一半的題目,剩下的照原本的輪替規則出,大關才不會
    # 整篇都是同一課的字。
    focus = _pick_focus_entries(
        usable, range_chars, char_lookup, focus_chars, (num_wrong + 1) // 2, recent_rounds,
    )
    focus_words = {c["word"] for c in focus}
    rest = [c for c in usable if c["word"] not in focus_words]
    selected = focus + _pick_words_with_rotation(
        rest, num_wrong - len(focus), weighted_chars, recent_rounds,
    )
    random.shuffle(selected)
    words = [comp["word"] for comp in selected]
    recent_variant_set = set(recent_variants or [])

    # Generate sentences with Gemini
    try:
        sentences = _generate_sentences_with_gemini(words)
    except Exception as e:
        logger.error("Gemini sentence generation failed: %s", e)
        # Fallback: 課本例句;單獨一個字又沒有例句可用的題目會被換掉
        selected, sentences = _sentences_without_gemini(selected, usable, grade_id)

    wrong_chars_info = []
    original_lines = []
    display_lines = []

    for i, comp_info in enumerate(selected):
        word = comp_info["word"]
        lesson_num = comp_info["lesson"]
        lesson_title = comp_info["lesson_title"]
        original_sentence = sentences[i]

        # Verify the word appears in the sentence; fallback if not
        if word not in original_sentence:
            original_sentence = _context_sentence(comp_info, grade_id) or _plain_sentence(word)

        # Pick which character is wrong and what it becomes — avoiding the
        # combinations this profile just saw, so a repeated word still reads new
        _idx, correct_char, wrong_char = _pick_variant(comp_info, char_lookup, recent_variant_set)

        # Build the wrong version of the word, then replace in sentence
        wrong_word = word[:_idx] + wrong_char + word[_idx + 1:]
        display_sentence = original_sentence.replace(word, wrong_word, 1)

        original_lines.append(original_sentence)
        display_lines.append(display_sentence)

        wrong_chars_info.append({
            "wrong_char": wrong_char,
            "correct_char": correct_char,
            "lesson": lesson_num,
            "lesson_title": lesson_title,
            "word": word,
            # replace(word, wrong_word, 1) 換掉的是第一個出現的 word,兩者一樣長,
            # 所以錯字在句子裡的位置 = word 的位置 + 錯的是第幾個字。
            "_pos_in_sentence": original_sentence.find(word) + _idx,
        })

    original_text = "\n".join(original_lines)
    display_text = "\n".join(display_lines)

    # 錯字在整篇 display_text 裡的位置。不能用 display_sentence.find(wrong_char):
    # 句子前面如果本來就有同一個字(「他在家裡，在見了」的第一個「在」),會指到
    # 那個對的字,小朋友點真正的錯字反而被算成誤判。
    for i, info in enumerate(wrong_chars_info):
        line_start = sum(len(display_lines[j]) + 1 for j in range(i))
        info["position"] = line_start + info.pop("_pos_in_sentence")

    return {
        "original_text": original_text,
        "display_text": display_text,
        "wrong_chars": wrong_chars_info,
        "total_wrong": len(wrong_chars_info),
        "zhuyin": _generate_zhuyin(display_text),
    }


# ---------------------------------------------------------------------------
# API endpoints
# ---------------------------------------------------------------------------

@app.get("/api/grades")
def get_grades():
    """Get all available grades."""
    grades = []
    for grade_id, info in get_grade_registry().items():
        grades.append({
            "id": grade_id,
            "label": info["label"],
            "grade": info["grade"],
            "publisher": info["publisher"],
            "term": info.get("term", "114_2"),
            "term_label": info.get("term_label", "114下學期"),
            "semester": info["semester"],
        })
    return {"grades": grades}


@app.get("/api/lessons")
def get_lessons(grade_id: str = Query("grade4")):
    """Get all available lessons for a grade."""
    info = get_grade_info(grade_id)
    data = get_vocab_data(grade_id)

    lessons = []
    for num, ldata in data.items():
        lessons.append({
            "lesson_number": num,
            "title": ldata["title"],
            "character_count": len(ldata["characters"]),
            "characters": [c["char"] for c in ldata["characters"]],
            # 有錯字候選、真的考得到的字。關卡地圖用它當「這一課要改對幾個字」
            # 的分母;沒有候選的字(整份題庫 15 個)永遠不會出題,不能算進去。
            "practice_characters": [c["char"] for c in ldata["characters"] if c["similar_wrong"]],
        })
    return {
        "semester": info["semester"],
        "grade": info["grade"],
        "publisher": info["publisher"],
        "total_lessons": info["total_lessons"],
        "midterm_range": list(info["midterm_range"]),
        "final_range": list(info["final_range"]),
        "lessons": lessons,
    }


@app.post("/api/generate", response_model=GenerateArticleResponse)
def generate_article(req: GenerateArticleRequest):
    """Generate an article with intentional wrong characters."""
    info = get_grade_info(req.grade_id)
    if req.start_lesson < 1 or req.end_lesson > info["total_lessons"]:
        raise HTTPException(status_code=400, detail="Invalid lesson range")
    if req.start_lesson > req.end_lesson:
        raise HTTPException(status_code=400, detail="Start lesson must be <= end lesson")

    result = generate_article_with_errors(
        req.start_lesson, req.end_lesson, req.mode, req.grade_id, req.weighted_chars,
        req.recent_rounds, req.recent_variants, req.focus_chars,
    )
    return result


@app.post("/api/recognize", response_model=RecognizeResponse)
def recognize_handwriting(req: RecognizeRequest, request: Request, response: Response):
    """
    Recognize handwritten character from canvas image.

    每個瀏覽器 session 一天最多 RW_DAILY_LIMIT 次（預設 60），超過回 429。

    Primary engine is Gemini multimodal — it handles messy single-character
    handwriting from young students far better than sparse-text OCR. Google
    Cloud Vision is the fallback. Both outputs are normalized to Traditional
    Chinese before comparison, so a Simplified-form recognition never fails a
    correctly written answer.
    """
    expected = req.expected_char
    sid = usage.ensure_session(request, response)
    usage.consume_or_429("rw", sid, request)

    # Primary: Gemini multimodal handwriting recognition, two-stage routing.
    # Stage 1 runs with thinking_level="low" — a fraction of the cost/latency,
    # and it agrees with the default-thinking output on nearly every input.
    # Only when stage 1 would mark the answer wrong (mismatch or failure) do we
    # escalate to a default-thinking pass, so the expensive call is spent
    # exactly where a false "wrong" verdict would hurt the student.
    recognized = None
    confidence = 0.0
    try:
        recognized, confidence = _recognize_with_gemini(
            req.image_data, thinking_level="low"
        )
        logger.info("Gemini(low) recognized: %s (expected: %s)", recognized, expected)
        if recognized == expected:
            return RecognizeResponse(
                recognized_char=recognized,
                is_correct=True,
                confidence=confidence,
            )
    except Exception as e:
        logger.warning("Gemini low-thinking pass failed: %s", e)

    # Stage 2: verdict would be "wrong" — double-check with full thinking.
    try:
        recognized2, confidence2 = _recognize_with_gemini(req.image_data)
        logger.info(
            "Gemini(escalated) recognized: %s (expected: %s)", recognized2, expected
        )
        return RecognizeResponse(
            recognized_char=recognized2,
            is_correct=recognized2 == expected,
            confidence=confidence2,
        )
    except Exception as e:
        logger.warning("Gemini recognition failed: %s", e, exc_info=True)
        if recognized is not None:
            return RecognizeResponse(
                recognized_char=recognized,
                is_correct=recognized == expected,
                confidence=confidence,
            )

    # Fallback: Google Cloud Vision API
    try:
        recognized, confidence = _recognize_with_vision_api(req.image_data)
        logger.info("Vision API recognized: %s (expected: %s)", recognized, expected)
        return RecognizeResponse(
            recognized_char=recognized,
            is_correct=recognized == expected,
            confidence=confidence,
        )
    except Exception as e:
        logger.error("Vision API recognition failed: %s", e, exc_info=True)

    # Last resort: cannot recognize
    logger.error("All recognition methods failed for expected=%s", expected)
    return RecognizeResponse(
        recognized_char="？",
        is_correct=False,
        confidence=0.0,
    )


# ---------------------------------------------------------------------------
# 管理介面：登入、使用量儀錶板、生字庫
# ---------------------------------------------------------------------------

_login_failures: dict[str, list[float]] = {}
LOGIN_MAX_FAILURES = 8
LOGIN_WINDOW_SECONDS = 600


class AdminLoginRequest(BaseModel):
    email: str
    password: str


def _too_many_login_failures(ip: str) -> bool:
    import time as _time

    now = _time.time()
    recent = [t for t in _login_failures.get(ip, []) if now - t < LOGIN_WINDOW_SECONDS]
    _login_failures[ip] = recent
    return len(recent) >= LOGIN_MAX_FAILURES


@app.post("/api/admin/login")
def admin_login(req: AdminLoginRequest, request: Request, response: Response):
    """帳號密碼登入，成功就發 12 小時的管理 cookie。同一個 IP 十分鐘內錯 8 次就暫停。"""
    import time as _time

    auth.require_allowed_ip(request)
    ip = usage.client_ip(request)
    if _too_many_login_failures(ip):
        raise HTTPException(status_code=429, detail="嘗試次數太多，請十分鐘後再試")
    if not auth.login_ok(req.email, req.password):
        _login_failures.setdefault(ip, []).append(_time.time())
        raise HTTPException(status_code=401, detail="帳號或密碼錯誤")
    _login_failures.pop(ip, None)
    auth.issue_admin_cookie(request, response, auth.admin_email())
    return {"email": auth.admin_email()}


@app.post("/api/admin/logout")
def admin_logout(response: Response):
    auth.clear_admin_cookie(response)
    return {"ok": True}


@app.get("/api/admin/me")
def admin_me(request: Request):
    auth.require_allowed_ip(request)
    email = auth.current_admin(request)
    if not email:
        raise HTTPException(status_code=401, detail="尚未登入")
    return {"email": email}


@app.get("/api/ip")
def whoami(request: Request):
    """回看伺服器認定的客戶端 IP 與 X-Forwarded-For，用來確認 IP 名單設定正確。"""
    return {
        "ip": auth.trusted_client_ip(request),
        "x_forwarded_for": request.headers.get("x-forwarded-for", ""),
        "admin_ip_restricted": bool(auth.admin_allowed_ips()),
    }


@app.get("/api/admin/usage")
def admin_usage(days: int = Query(30, ge=1, le=90), admin: str = Depends(auth.require_admin)):
    """每日使用量：辨識次數、session 數、額度與 bot 擋下次數，以及今天用量最高的 session。"""
    return usage.STORE.stats(days)


@app.get("/api/admin/vocab")
def admin_vocab(grade_id: str = Query("4_kangxuan"), admin: str = Depends(auth.require_admin)):
    """生字庫：某一套課本每一課的生字、形近錯字與例詞。"""
    info = get_grade_info(grade_id)
    data = get_vocab_data(grade_id)
    lessons = []
    for num in sorted(data):
        ldata = data[num]
        lessons.append({
            "lesson_number": num,
            "title": ldata["title"],
            "characters": [
                {
                    "char": c["char"],
                    "similar_wrong": list(c.get("similar_wrong", [])),
                    "examples": list(c.get("examples", [])),
                }
                for c in ldata["characters"]
            ],
        })
    return {"grade_id": grade_id, "grade": info, "lessons": lessons}


@app.post("/api/check")
def check_answer(req: CheckAnswerRequest):
    """Simple character comparison check."""
    is_correct = req.expected_char == req.user_char
    return {"is_correct": is_correct, "expected": req.expected_char, "user_input": req.user_char}


# ---------------------------------------------------------------------------
# Serve frontend static files
# ---------------------------------------------------------------------------

STATIC_DIR = Path(__file__).parent / "static"

def register_static_mime_types() -> None:
    """python:3.12-slim 沒有 /etc/mime.types，Python 3.12 內建對照表不認得這兩種副檔名，
    StaticFiles／FileResponse 會退回 text/plain（首頁橫幅 .webp、一字千金書法字型 .woff2）。"""
    mimetypes.add_type("image/webp", ".webp")
    mimetypes.add_type("font/woff2", ".woff2")


register_static_mime_types()

# 成語數獨的情境圖與朗讀（約 230MB）不放進 git 和 Docker image，放在 Cloud Storage bucket 的 cysd/media/，
# Cloud Run 把 bucket 掛在 /data（cloudbuild.yaml），所以從 /data/cysd/media 讀。
# 本機開發沒有 /data：改用 npm run build 複製到 backend/static/cysd/media 的檔案。
CYSD_MEDIA_DIR = Path(os.environ.get("CYSD_MEDIA_DIR", "/data/cysd/media"))
CYSD_MEDIA_NAME = re.compile(r"^\d{1,6}\.(webp|mp3|jpg)$")


def cysd_media_file(name: str) -> Path | None:
    """只接受「《成語典》編號.副檔名」這種檔名，其他一律當成找不到（擋掉 ../ 之類的路徑）。"""
    if not CYSD_MEDIA_NAME.match(name):
        return None
    for folder in (CYSD_MEDIA_DIR, STATIC_DIR / "cysd" / "media"):
        candidate = folder / name
        if candidate.is_file():
            return candidate
    return None


@app.get("/cysd/media/{name}")
def serve_cysd_media(name: str):
    path = cysd_media_file(name)
    if path is None:
        raise HTTPException(status_code=404)
    # 關卡資料裡的網址帶 ?v=<版本>（build_cysd.media_url），檔案重新產生後網址就不同，所以可以讓瀏覽器快取久一點
    return FileResponse(path, headers={"Cache-Control": "public, max-age=2592000"})


if STATIC_DIR.exists():
    app.mount("/assets", StaticFiles(directory=STATIC_DIR / "assets"), name="assets")

    @app.get("/{full_path:path}")
    def serve_frontend(full_path: str, request: Request):
        """Serve the React frontend. 管理介面的頁面只給名單內的 IP，其他人看到 404。"""
        if full_path == auth.ADMIN_PATH.lstrip("/") or full_path.startswith(auth.ADMIN_PATH.lstrip("/") + "/"):
            auth.require_allowed_ip(request)
        # 解析後的路徑一定要在 STATIC_DIR 裡面：否則 /..%2Fmain.py 這種網址會讀到後端原始碼，
        # 也可能讀到容器裡其他檔案（例如掛在 /data 的 bucket）。2026-12-14 發現並修正。
        file_path = (STATIC_DIR / full_path).resolve()
        if file_path.is_file() and file_path.is_relative_to(STATIC_DIR.resolve()):
            return FileResponse(file_path)
        return FileResponse(STATIC_DIR / "index.html")
