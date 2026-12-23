"""focus_chars:小朋友還沒改對過的字,後端要保證考得到。

關卡地圖的目標是「把一課的字全部改對」。照一般的出題規則,有些字永遠不會被挑
成錯字(同一個詞裡有別的字更適合出同音錯字),所以前端把還缺的字傳進來。
"""
import random

from fastapi.testclient import TestClient

import main

from main import _build_char_lookup, _pick_focus_entries, app, generate_article_with_errors


def test_a_char_the_normal_rules_never_pick_shows_up_when_focused(monkeypatch):
    """真實資料:六下康軒第 6 課的「碧株鋁」照一般規則考不到。"""
    # Gemini 正常造句時的保證。Gemini 失敗時,單獨一個字又沒有課本例句的題目
    # (這裡的「鋁」)會被拿掉,那條路徑在 test_offline_sentences.py 測。
    monkeypatch.setattr(main, "_generate_sentences_with_gemini", lambda words: [f"這一句裡有{w}。" for w in words])
    lookup = _build_char_lookup(6, 6, "6_kangxuan")
    targets = [ch for ch in "碧株鋁" if ch in lookup]
    assert targets, "題庫改了,換一課有考不到的字來測"

    random.seed(11)
    without = set()
    for _ in range(40):
        result = generate_article_with_errors(6, 6, "sentence", "6_kangxuan")
        without |= {wc["correct_char"] for wc in result["wrong_chars"]}
    assert not (set(targets) & without)

    result = generate_article_with_errors(6, 6, "sentence", "6_kangxuan", focus_chars=targets)
    assert set(targets) <= {wc["correct_char"] for wc in result["wrong_chars"]}


def test_focus_takes_at_most_half_of_the_questions():
    """整課都還沒改對時,一半的題目照原本的輪替規則出。"""
    lookup = _build_char_lookup(1, 6, "4_kangxuan")
    random.seed(12)
    for _ in range(10):
        result = generate_article_with_errors(
            1, 6, "sentence", "4_kangxuan", focus_chars=list(lookup),
        )
        total = len(result["wrong_chars"])
        assert 5 <= total <= 7
        assert len({wc["word"] for wc in result["wrong_chars"]}) == total  # 同一個詞不會出兩題


def test_focus_ignores_chars_outside_the_range_or_without_candidates():
    random.seed(13)
    result = generate_article_with_errors(
        1, 1, "sentence", "4_kangxuan", focus_chars=["龘", "", "x"],
    )
    assert len(result["wrong_chars"]) >= 5
    assert all(wc["position"] >= 0 for wc in result["wrong_chars"])


def test_focus_entry_can_only_go_wrong_on_the_focused_char():
    usable = [{"word": "碧綠", "lesson": 1, "lesson_title": "", "_swappable": [(0, "碧"), (1, "綠")]}]
    lookup = {"碧": ["壁"], "綠": ["錄"]}
    picked = _pick_focus_entries(usable, [], lookup, ["碧"], 3, None)
    assert [(p["word"], p["_swappable"]) for p in picked] == [("碧綠", [(0, "碧")])]


def test_focus_falls_back_to_a_single_char_question():
    range_chars = [{"char": "碧", "similar_wrong": ["壁"], "lesson": 3, "lesson_title": "湖"}]
    picked = _pick_focus_entries([], range_chars, {"碧": ["壁"]}, ["碧"], 3, None)
    assert picked[0]["word"] == "碧"
    assert picked[0]["lesson"] == 3


def test_focus_prefers_words_not_seen_in_recent_rounds():
    usable = [
        {"word": "碧綠", "_swappable": [(0, "碧")]},
        {"word": "碧玉", "_swappable": [(0, "碧")]},
    ]
    random.seed(14)
    for _ in range(20):
        picked = _pick_focus_entries(usable, [], {"碧": ["壁"]}, ["碧"], 1, [["碧綠"]])
        assert picked[0]["word"] == "碧玉"


def test_lessons_endpoint_lists_the_chars_that_can_be_tested():
    client = TestClient(app)
    body = client.get("/api/lessons", params={"grade_id": "115_1_6_nanyi"}).json()
    lesson = next(l for l in body["lessons"] if l["lesson_number"] == 5)
    assert set(lesson["practice_characters"]) < set(lesson["characters"])  # 「滅」沒有錯字候選
    assert "滅" not in lesson["practice_characters"]


def test_position_points_at_the_swapped_char_not_an_earlier_identical_one(monkeypatch):
    """句子前面本來就有和錯字一樣的字時,position 要指到被換掉的那一個。"""
    import main

    # 「在」先出現一次(對的),後面的「再見」被改成「在見」
    monkeypatch.setattr(main, "_generate_sentences_with_gemini", lambda words: ["他在門口說再見。"] * len(words))
    monkeypatch.setattr(main, "get_all_compounds_in_range", lambda *a: [
        {"word": "再見", "examples": [], "lesson": 1, "lesson_title": "道別"},
    ])
    monkeypatch.setattr(main, "_build_char_lookup", lambda *a: {"再": ["在"]})
    monkeypatch.setattr(main, "get_all_characters_in_range", lambda *a: [])

    result = main.generate_article_with_errors(1, 1, "sentence", "4_kangxuan")
    assert result["display_text"] == "他在門口說在見。"
    (wc,) = result["wrong_chars"]
    assert wc["position"] == 5
    assert result["display_text"][wc["position"]] == "在"
    assert "_pos_in_sentence" not in wc
