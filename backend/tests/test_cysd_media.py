"""
成語數獨的素材路由 /cysd/media/{name}。

正式環境的檔案在 Cloud Storage bucket（Cloud Run 掛在 /data，所以讀 /data/cysd/media）；
這裡把 CYSD_MEDIA_DIR 指到暫存資料夾，模擬 bucket。

執行：cd backend && python -m pytest tests -q
"""
from __future__ import annotations

import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND))

from fastapi.testclient import TestClient  # noqa: E402

import main  # noqa: E402


def client_with_media(tmp_path, monkeypatch) -> TestClient:
    (tmp_path / "39.mp3").write_bytes(b"ID3fake-mp3")
    (tmp_path / "39.webp").write_bytes(b"RIFF....WEBPfake")
    monkeypatch.setattr(main, "CYSD_MEDIA_DIR", tmp_path)
    return TestClient(main.app)


def test_serves_bucket_files_with_cache_header(tmp_path, monkeypatch):
    client = client_with_media(tmp_path, monkeypatch)
    res = client.get("/cysd/media/39.mp3?v=abcd1234")
    assert res.status_code == 200
    assert res.content == b"ID3fake-mp3"
    assert res.headers["content-type"] == "audio/mpeg"
    assert "max-age" in res.headers["cache-control"]
    assert client.get("/cysd/media/39.webp").headers["content-type"] == "image/webp"


def test_missing_file_is_404_not_index_html(tmp_path, monkeypatch):
    client = client_with_media(tmp_path, monkeypatch)
    assert client.get("/cysd/media/12345.webp").status_code == 404


def test_rejects_names_outside_the_pattern(tmp_path, monkeypatch):
    client = client_with_media(tmp_path, monkeypatch)
    (tmp_path / "secret.json").write_text("{}")
    for name in ["secret.json", "39.mp3.bak", "39.html"]:
        assert client.get(f"/cysd/media/{name}").status_code == 404, name
    # ../ 開頭的網址根本進不了這個路由（落到 serve_frontend，見 test_static_traversal.py）
    assert main.cysd_media_file("../main.py") is None
