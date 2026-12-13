"""
靜態檔路由不能讀到 STATIC_DIR 以外的檔案。

2026-12-14 發現：GET /..%2Fmain.py 會回傳後端原始碼（main.py），因為 serve_frontend 直接用
STATIC_DIR / full_path 組路徑，沒有檢查結果還在 STATIC_DIR 裡，所以容器裡其他檔案也可能被讀到。
修正後，這類網址一律回首頁（SPA fallback），不回檔案內容。

執行：cd backend && python -m pytest tests -q
"""
from __future__ import annotations

import sys
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND))

from fastapi.testclient import TestClient  # noqa: E402

import main  # noqa: E402


@pytest.mark.skipif(not main.STATIC_DIR.exists(), reason="需要先 npm run build 產生 backend/static")
@pytest.mark.parametrize("path", [
    "/..%2Fmain.py",
    "/%2E%2E/main.py",
    "/..%2F..%2Fbackend%2Fmain.py",
    "/cysd/..%2F..%2Fmain.py",
    "/..%2F..%2F..%2F..%2F..%2Fetc%2Fhosts",
])
def test_cannot_read_files_outside_static(path):
    res = TestClient(main.app).get(path)
    assert res.status_code == 200
    assert res.headers["content-type"].startswith("text/html"), path
    assert b"FastAPI" not in res.content and b"localhost" not in res.content[:200]


@pytest.mark.skipif(not main.STATIC_DIR.exists(), reason="需要先 npm run build 產生 backend/static")
def test_still_serves_real_static_files():
    res = TestClient(main.app).get("/cysd/bands.json")
    assert res.status_code == 200
    assert res.headers["content-type"].startswith("application/json")
