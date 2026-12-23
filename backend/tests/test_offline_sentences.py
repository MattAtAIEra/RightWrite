"""Gemini 造句失敗時的題目:不能出小朋友無從判斷的句子。

單獨一個字套固定句型(「他把朵字寫錯了」)看不出原本是哪個字。關卡地圖又會把
還沒改對的字優先送來考(focus_chars),答不出來的字會一直留在名單裡、一直被考,
關卡就過不了。所以這種題目要改用課本例句,找不到例句就不出。
"""
import random

import main
from main import (
    _FALLBACK_CHAR_SENTENCES,
    _context_sentence,
    _example_sentences_up_to,
    _sentences_without_gemini,
    generate_article_with_errors,
)
from vocab_data import get_all_characters_in_range, get_all_compounds_in_range, get_vocab_data

GRADE_ID = "115_1_2_hanlin"   # 二年級翰林版
NO_SENTENCE_CHAR = "龘"        # 任何課本例句都不會有的字


def _gemini_down(words):
    raise RuntimeError("402 prepaid credits depleted")


def _is_char_template(sentence: str, ch: str) -> bool:
    return any(sentence == t.format(ch) for t in _FALLBACK_CHAR_SENTENCES)


def _lonely_chars(grade_id: str):
    """(課, 字):會被考、但不在這一課任何詞語裡、自己也沒有例句的字。"""
    for lesson in sorted(get_vocab_data(grade_id)):
        covered = {ch for c in get_all_compounds_in_range(lesson, lesson, grade_id) for ch in c["word"]}
        for c in get_all_characters_in_range(lesson, lesson, grade_id):
            if c["similar_wrong"] and c["char"] not in covered and not c["examples"]:
                yield lesson, c["char"]


def test_a_word_is_its_own_context():
    sentence = _context_sentence({"word": "放晴", "examples": []}, GRADE_ID)
    assert "放晴" in sentence


def test_own_example_wins():
    comp = {"word": "躲", "examples": ["小貓躲在桌子下面。"]}
    assert _context_sentence(comp, GRADE_ID) == "小貓躲在桌子下面。"


def test_a_single_char_borrows_a_textbook_sentence():
    corpus = set(_example_sentences_up_to("二年級"))
    lesson, ch = next((l, c) for l, c in _lonely_chars(GRADE_ID) if any(c in s for s in corpus))
    random.seed(1)
    sentence = _context_sentence({"word": ch, "examples": []}, GRADE_ID)
    assert sentence in corpus and ch in sentence
    assert not _is_char_template(sentence, ch)


def test_a_single_char_with_no_sentence_anywhere_gets_none():
    assert _context_sentence({"word": NO_SENTENCE_CHAR, "examples": []}, GRADE_ID) is None


def test_sentences_come_only_from_the_same_or_lower_grades():
    first, second, sixth = (set(_example_sentences_up_to(g)) for g in ("一年級", "二年級", "六年級"))
    assert first < second < sixth
    # 辭典式的釋義和太長的句子不收
    assert all(6 <= len(s) <= 40 and not s[0].isdigit() for s in sixth)


def test_a_question_without_context_is_replaced_by_one_that_has_it():
    lonely = {"word": NO_SENTENCE_CHAR, "examples": [], "_swappable": [(0, NO_SENTENCE_CHAR)]}
    word = {"word": "放晴", "examples": [], "_swappable": [(1, "晴")]}
    spare = {"word": "躲藏", "examples": ["他躲藏在門後面。"], "_swappable": [(0, "躲")]}
    kept, sentences = _sentences_without_gemini([lonely, word], [lonely, word, spare], GRADE_ID)
    assert [c["word"] for c in kept] == ["放晴", "躲藏"]
    assert sentences[1] == "他躲藏在門後面。"


def test_fewer_questions_when_nothing_can_replace_it():
    lonely = {"word": NO_SENTENCE_CHAR, "examples": []}
    word = {"word": "放晴", "examples": []}
    kept, sentences = _sentences_without_gemini([lonely, word], [lonely, word], GRADE_ID)
    assert [c["word"] for c in kept] == ["放晴"] and len(sentences) == 1


def test_never_returns_an_empty_round():
    lonely = {"word": NO_SENTENCE_CHAR, "examples": []}
    kept, sentences = _sentences_without_gemini([lonely], [lonely], GRADE_ID)
    assert kept == [lonely] and NO_SENTENCE_CHAR in sentences[0]


def test_no_single_char_template_reaches_the_child_when_gemini_is_down(monkeypatch):
    monkeypatch.setattr(main, "_generate_sentences_with_gemini", _gemini_down)
    lonely_by_lesson: dict[int, list[str]] = {}
    for lesson, ch in _lonely_chars(GRADE_ID):
        lonely_by_lesson.setdefault(lesson, []).append(ch)
    assert lonely_by_lesson, "這一冊應該有不在任何詞語裡的字,不然這個測試沒有測到東西"

    random.seed(7)
    asked_single = 0
    for lesson, chars in lonely_by_lesson.items():
        for _ in range(8):
            result = generate_article_with_errors(lesson, lesson, grade_id=GRADE_ID, mode="sentence", focus_chars=chars)
            lines = result["original_text"].split("\n")
            assert result["total_wrong"] >= 1
            assert len(lines) == result["total_wrong"]
            for line, info in zip(lines, result["wrong_chars"]):
                if len(info["word"]) == 1:
                    asked_single += 1
                    assert not _is_char_template(line, info["word"]), (lesson, info["word"], line)
                # 錯字的位置仍然指到被換掉的那個字
                assert result["display_text"][info["position"]] == info["wrong_char"]
    assert asked_single > 0, "借用課本例句的題目一題都沒出現,測試沒有測到東西"
