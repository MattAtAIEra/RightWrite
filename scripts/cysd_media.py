"""成語數獨的素材產生程式：用 Gemini 產生情境圖與朗讀音檔。會花錢，每次執行前先印出要做幾個、預估多少錢。

先執行 `python scripts/build_cysd.py` 產生關卡資料，這支程式讀 frontend/public/cysd/ 的分頁檔決定要做哪些成語：
- 情境圖：國小三個年段（一二、三四、五六年級）排進關卡的成語，每個一張。全區只出現在全區的成語先不畫。
- 朗讀：全區每個成語一段，內容是 build_cysd.py 組好的朗讀稿（成語 → 白話解釋 → 故事 → 例句）。

已經有、而且內容沒變的素材不會重做（比對 scripts/cysd_media.json 裡的內容 hash；模型、聲音、畫風、文字任何一項改了都算變）。
每次呼叫都把 Gemini 回傳的 usageMetadata 記進 manifest，`estimate` 依實測的平均用量估算剩下的費用。

用法：
    python scripts/cysd_media.py key                      看讀到的是哪一把金鑰（只印末四碼）
    python scripts/cysd_media.py estimate                 要做幾張圖、幾段朗讀，預估費用
    python scripts/cysd_media.py voices                   用幾種聲音念同一句話，存到 --out 資料夾給人試聽（不進 manifest）
    python scripts/cysd_media.py images --limit 6         產生情境圖（--limit 只做前幾個，試畫用；--ids 39,23 指定成語編號）
    python scripts/cysd_media.py audio --limit 5          產生朗讀音檔
    python scripts/cysd_media.py check --yes              請 Gemini 聽朗讀開頭的成語，寫出實際念的注音，和《成語典》比對
                                                          （只查 docs/cysd-idioms.csv 標「讀音要確認」的成語；--ids 指定其他成語）
    加 --yes 才會真的呼叫 API；沒加只印出計畫和預估費用。

金鑰只從環境變數 GEMINI_API_KEY 或 macOS 鑰匙圈（service 名稱 GEMINI_API_KEY）讀取，不讀任何 .env 檔，也不會印出來。
存進鑰匙圈：在終端機執行 `security add-generic-password -U -a "$USER" -s GEMINI_API_KEY -w`，再貼上金鑰。
"""
from __future__ import annotations

import argparse
import base64
import concurrent.futures
import io
import json
import os
import random
import re
import ssl
import subprocess
import sys
import time
import urllib.error
import urllib.request
import wave
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_cysd as cfg  # noqa: E402  模型、聲音、畫風、內容 hash 都以 build_cysd.py 為準

API_ROOT = "https://generativelanguage.googleapis.com/v1beta"
IMAGE_WIDTH = 960       # 情境圖縮到這個寬度存成 WebP（答案卡最寬約 34rem，平板的 2 倍像素也夠）
MP3_KBPS = 40           # 朗讀只有人聲，40 kbps 單聲道就很清楚
# 價格（US$／100 萬 token，Gemini Developer API 付費層，2026-12-11 查）：
#   gemini-nano-banana-3：文字輸入 1.50、文字與 thinking 輸出 7.50、圖片輸出 30（1K 圖 1,120 token ≈ 0.0336／張）；
#     Batch 各半價（目前程式只用標準呼叫）
#   gemini-3.8-flash-tts：文字輸入 0.50、音訊輸出 9（2027-01-01 起各漲成 1、18），音訊每秒 25 token
IMAGE_THINKING = "minimal"  # 2026-12-14 實測：thinking 從每張 800～1,850 token 降到約 500，畫面品質看不出差別
THINKING_CHOICES = ("minimal", "low", "high")  # --thinking：構圖難、重畫多次還是畫錯的圖，改用 high 再畫一次
BATCH_STATE = cfg.ROOT / "scripts" / "cysd_batches.json"  # 送出的 batch 工作（名稱、狀態、包含哪些成語）
PRICE = {
    "image": {"prompt": 1.50, "thoughts": 7.50, "text_out": 7.50, "image_out": 30.0},
    "audio": {"prompt": 0.50, "audio_out": 9.0},
}
BATCH_DISCOUNT = 0.5  # Batch API 是標準價的一半（Gemini API 計價頁）
DEFAULT_USAGE = {"image": {"prompt": 300, "image_out": 1120, "thoughts": 0}, "audio_tokens_per_second": 25}
VOICE_CHOICES = ["Sulafat", "Despina", "Kore", "Achird", "Charon", "Puck"]
SAMPLE_TEXT = "守株待兔。意思是：比喻不肯努力，只想等好運氣自己送上門。例句：考試前不念書，只希望題目都猜對，就像守株待兔一樣。"


# ---------------------------------------------------------------- 金鑰

def api_key() -> tuple[str, str]:
    key = os.environ.get("GEMINI_API_KEY", "").strip()
    if key:
        return key, "環境變數 GEMINI_API_KEY"
    try:
        out = subprocess.run(["/usr/bin/security", "find-generic-password", "-s", "GEMINI_API_KEY", "-w"],
                             capture_output=True, text=True, timeout=10)
        if out.returncode == 0 and out.stdout.strip():
            return out.stdout.strip(), "macOS 鑰匙圈（service GEMINI_API_KEY）"
    except (OSError, subprocess.TimeoutExpired):
        pass
    sys.exit("[錯誤] 找不到金鑰。請在終端機執行 security add-generic-password -U -a \"$USER\" -s GEMINI_API_KEY -w")


# ---------------------------------------------------------------- 要做哪些成語

def load_words() -> tuple[dict, set[str]]:
    """回傳 {編號: 成語資料}，以及要畫情境圖的編號（國小三個年段排進關卡的成語）。"""
    texts = cfg.merged_texts(cfg.load_json(cfg.SELECTION, {}))
    words: dict = {}
    kid: set[str] = set()
    for page in sorted(cfg.PUBLIC_DIR.glob("*-*.json")):
        data = json.loads(page.read_text(encoding="utf-8"))
        for level in data["levels"]:
            for w in level["words"]:
                words.setdefault(w["id"], {"id": w["id"], "idiom": w["idiom"], "narration": w["narration"],
                                           "scene": texts.get(w["idiom"], {}).get("scene", "")})
                if data["band"] != cfg.ALL_BAND:
                    kid.add(w["id"])
    if not words:
        sys.exit("[錯誤] 找不到關卡資料，先執行 python scripts/build_cysd.py")
    return words, kid


def load_manifest() -> dict:
    return cfg.load_json(cfg.MEDIA_MANIFEST, {"items": {}})


def save_manifest(manifest: dict) -> None:
    items = dict(sorted(manifest["items"].items(), key=lambda kv: int(kv[0])))
    manifest["items"] = items
    cfg.MEDIA_MANIFEST.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def todo(words: dict, kid: set[str], manifest: dict, kind: str,
         redo: frozenset[str] = frozenset()) -> tuple[list[dict], list[str]]:
    """還沒有、或內容改過的素材；第二個回傳值是缺文字（沒有朗讀稿或畫面描述）而不能做的成語。
    redo 裡的編號就算已經是最新的也重做（審圖後要重畫的）。"""
    jobs, blocked = [], []
    for wid, w in words.items():
        entry = manifest["items"].get(wid, {}).get(kind, {})
        if kind == "image":
            if wid not in kid:
                continue
            if not w["scene"]:
                blocked.append(w["idiom"])
                continue
            want = cfg.image_key(w["idiom"], w["scene"])
        else:
            if not w["narration"]:
                blocked.append(w["idiom"])
                continue
            want = cfg.audio_key(w["idiom"], w["narration"])
        if wid not in redo and entry.get("hash") == want and (cfg.MEDIA_DIR / entry.get("file", "-")).exists():
            continue
        jobs.append({**w, "hash": want})
    return jobs, blocked


# ---------------------------------------------------------------- 費用

def measured(manifest: dict, kind: str) -> dict | None:
    rows = [it[kind]["usage"] for it in manifest["items"].values() if it.get(kind, {}).get("usage")]
    if not rows:
        return None
    keys = {k for r in rows for k in r}
    return {k: sum(r.get(k, 0) for r in rows) / len(rows) for k in keys} | {"n": len(rows)}


def image_cost(u: dict, batch: bool = False) -> float:
    p = PRICE["image"]
    cost = (u.get("prompt", 0) * p["prompt"] + u.get("thoughts", 0) * p["thoughts"]
            + u.get("text_out", 0) * p["text_out"] + u.get("image_out", 0) * p["image_out"]) / 1e6
    return cost * (BATCH_DISCOUNT if batch else 1)


def audio_cost(u: dict) -> float:
    p = PRICE["audio"]
    return (u.get("prompt", 0) * p["prompt"] + u.get("audio_out", 0) * p["audio_out"]) / 1e6


def hanzi_count(text: str) -> int:
    return len(re.findall(r"[一-鿿]", text))


def estimate(jobs: list[dict], kind: str, manifest: dict, batch: bool = False) -> str:
    if not jobs:
        return "0 個，不用花錢"
    m = measured(manifest, kind)
    if kind == "image":
        u = dict(m or DEFAULT_USAGE["image"])
        if IMAGE_THINKING == "minimal":
            u["thoughts"] = min(u.get("thoughts", 0), 560)  # minimal thinking 實測約 480～560 token
        each = image_cost(u, batch)
        note = (f"依已產生的 {m['n']} 張實測平均" if m else "依官方每張 1,120 個圖片 token 估算（還沒有實測）") + \
            f"，thinking {IMAGE_THINKING}" + ("，Batch 半價" if batch else "")
        return f"{len(jobs)} 張 × US${each:.4f} ≈ US${each * len(jobs):.2f}（{note}；不含重畫）"
    chars = sum(hanzi_count(j["narration"]) for j in jobs)
    rate = 3.26  # 範本 39 段實測：每秒 3.26 字
    if m and m.get("seconds"):
        per_char = m["audio_out"] / max(1, m.get("chars", 1))
        tokens = chars * per_char
        note = f"依已產生的 {m['n']} 段實測"
    else:
        tokens = chars / rate * DEFAULT_USAGE["audio_tokens_per_second"]
        note = "依每秒 3.26 字、每秒 25 個音訊 token 估算"
    cost = tokens * PRICE["audio"]["audio_out"] / 1e6 + chars * 1.5 * PRICE["audio"]["prompt"] / 1e6
    return f"{len(jobs)} 段、{chars:,} 字、約 {chars / rate / 3600:.1f} 小時 ≈ US${cost:.2f}（{note}；2027-01-01 起加倍）"


# ---------------------------------------------------------------- Gemini API

class ApiError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


def _ssl() -> ssl.SSLContext:
    try:
        import certifi  # type: ignore

        return ssl.create_default_context(cafile=certifi.where())
    except ImportError:
        return ssl.create_default_context()


def gemini(model: str, body: dict, key: str, attempts: int = 5) -> dict:
    """429、5xx 等一下再試；400、403 這類設定錯誤直接停下來。"""
    url = f"{API_ROOT}/models/{model}:generateContent"
    data = json.dumps(body, ensure_ascii=False).encode("utf-8")
    for attempt in range(1, attempts + 1):
        req = urllib.request.Request(url, data=data, method="POST",
                                     headers={"x-goog-api-key": key, "Content-Type": "application/json; charset=utf-8"})
        try:
            with urllib.request.urlopen(req, timeout=240, context=_ssl()) as res:
                return json.loads(res.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", "replace")[:300]
            if exc.code in (429, 500, 502, 503, 504) and attempt < attempts:
                time.sleep(min(60, 2 ** attempt) + random.random())
                continue
            raise ApiError(exc.code, f"HTTP {exc.code}：{detail}") from None
        except (urllib.error.URLError, TimeoutError) as exc:
            if attempt < attempts:
                time.sleep(2 ** attempt)
                continue
            raise ApiError(0, f"網路連線失敗：{exc}") from None
    raise ApiError(0, "重試次數用完")


def inline_data(response: dict) -> tuple[bytes, str]:
    for cand in response.get("candidates") or []:
        for part in (cand.get("content") or {}).get("parts") or []:
            inline = part.get("inlineData")
            if inline and inline.get("data"):
                return base64.b64decode(inline["data"]), inline.get("mimeType", "")
    reason = (response.get("candidates") or [{}])[0].get("finishReason", "")
    raise ApiError(0, f"回應裡沒有音檔或圖片（finishReason={reason or '無'}）")


_printed_raw: set[str] = set()


def usage_of(response: dict, kind: str) -> dict:
    """usageMetadata 換成 manifest 裡的欄位：輸入、thinking、圖片或音訊輸出、文字輸出。
    kind 是 "image" 或 "audio"。回應沒有逐類拆開（沒有 candidatesTokensDetails）時，
    整個 candidatesTokenCount 都算成圖片或音訊輸出，寧可估高，不要把費用算成 0。
    每種素材第一次呼叫時印出原始的 usageMetadata，方便核對欄位。"""
    meta = response.get("usageMetadata") or {}
    if kind not in _printed_raw:
        _printed_raw.add(kind)
        print(f"  （第一次呼叫的原始 usageMetadata：{json.dumps(meta, ensure_ascii=False)}）")
    out = {"prompt": meta.get("promptTokenCount", 0), "thoughts": meta.get("thoughtsTokenCount", 0)}
    by_mod = {d.get("modality"): d.get("tokenCount", 0) for d in meta.get("candidatesTokensDetails") or []}
    if by_mod:
        out["image_out"] = by_mod.get("IMAGE", 0)
        out["audio_out"] = by_mod.get("AUDIO", 0)
        out["text_out"] = by_mod.get("TEXT", 0)
    else:
        out[f"{kind}_out"] = meta.get("candidatesTokenCount", 0)
    return out


def make_image(job: dict, key: str) -> dict:
    response = gemini(cfg.IMAGE_MODEL, image_request(job), key)
    return save_image(job, response, batch=False, thinking=IMAGE_THINKING)


def image_request(job: dict) -> dict:
    return {"contents": [{"parts": [{"text": cfg.image_prompt(job["idiom"], job["scene"])}]}],
            "generationConfig": {"responseModalities": ["IMAGE"], "imageConfig": {"aspectRatio": cfg.IMAGE_ASPECT},
                                 "thinkingConfig": {"thinkingLevel": IMAGE_THINKING}}}


def save_image(job: dict, response: dict, batch: bool, thinking: str) -> dict:
    from PIL import Image

    raw, _ = inline_data(response)
    pic = Image.open(io.BytesIO(raw)).convert("RGB")
    original = f"{pic.width}×{pic.height}"
    if pic.width > IMAGE_WIDTH:
        pic = pic.resize((IMAGE_WIDTH, round(pic.height * IMAGE_WIDTH / pic.width)), Image.LANCZOS)
    name = f"{job['id']}.webp"
    pic.save(cfg.MEDIA_DIR / name, "WEBP", quality=80, method=6)
    usage = usage_of(response, "image")
    return {"file": name, "hash": job["hash"], "model": cfg.IMAGE_MODEL, "original_size": original,
            "thinking": thinking, "batch": batch, "usage": usage, "cost_usd": round(image_cost(usage, batch), 5),
            "generated_at": datetime.now().isoformat(timespec="seconds")}


def wav_pcm(raw: bytes, mime: str) -> tuple[bytes, int]:
    """3.8 TTS 回傳 audio/wav；舊模型回傳沒有檔頭的 PCM（audio/L16;rate=24000）。兩種都接受。"""
    if raw[:4] == b"RIFF":
        with wave.open(io.BytesIO(raw)) as w:
            return w.readframes(w.getnframes()), w.getframerate()
    m = re.search(r"rate=(\d+)", mime)
    return raw, int(m.group(1)) if m else 24000


def to_mp3(pcm: bytes, rate: int) -> bytes:
    cmd = ["ffmpeg", "-loglevel", "error", "-f", "s16le", "-ar", str(rate), "-ac", "1", "-i", "pipe:0",
           "-b:a", f"{MP3_KBPS}k", "-f", "mp3", "pipe:1"]
    return subprocess.run(cmd, input=pcm, capture_output=True, check=True).stdout


def speak(text: str, voice: str, key: str) -> tuple[bytes, float, dict]:
    body = {"contents": [{"parts": [{"text": text}]}],
            "generationConfig": {"responseModalities": ["AUDIO"], "speechConfig": {
                "voiceConfig": {"prebuiltVoiceConfig": {"voiceName": voice}}, "languageCode": cfg.TTS_LANGUAGE}}}
    response = gemini(cfg.TTS_MODEL, body, key)
    raw, mime = inline_data(response)
    pcm, rate = wav_pcm(raw, mime)
    return to_mp3(pcm, rate), len(pcm) / 2 / rate, usage_of(response, "audio")


def make_audio(job: dict, key: str) -> dict:
    mp3, seconds, usage = speak(cfg.tts_text(job["idiom"], job["narration"]), cfg.TTS_VOICE, key)
    name = f"{job['id']}.mp3"
    (cfg.MEDIA_DIR / name).write_bytes(mp3)
    chars = hanzi_count(job["narration"])
    usage = {**usage, "seconds": round(seconds, 1), "chars": chars}
    return {"file": name, "hash": job["hash"], "model": cfg.TTS_MODEL, "voice": cfg.TTS_VOICE,
            "seconds": round(seconds, 1), "chars_per_second": round(chars / seconds, 2) if seconds else 0,
            "usage": usage, "cost_usd": round(audio_cost(usage), 5),
            "generated_at": datetime.now().isoformat(timespec="seconds")}


# ---------------------------------------------------------------- 指令

def run(kind: str, args) -> None:
    words, kid = load_words()
    manifest = load_manifest()
    jobs, blocked = todo(words, kid, manifest, kind, redo_ids(args))
    if args.ids:
        wanted = set(args.ids.split(","))
        jobs = [j for j in jobs if j["id"] in wanted]
    if args.limit:
        jobs = jobs[: args.limit]
    label = "情境圖" if kind == "image" else "朗讀"
    print(f"{label}：要產生 {estimate(jobs, kind, manifest)}")
    if blocked:
        print(f"  另有 {len(blocked)} 個成語還沒有{'畫面描述' if kind == 'image' else '朗讀稿'}，先跳過（例如：{'、'.join(blocked[:8])}）")
    if not jobs or not args.yes:
        if jobs:
            print("  沒有加 --yes，不呼叫 API。")
        return
    key, _ = api_key()
    cfg.MEDIA_DIR.mkdir(parents=True, exist_ok=True)
    make = make_image if kind == "image" else make_audio
    failures, spent = [], 0.0
    with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as pool:
        futures = {pool.submit(make, job, key): job for job in jobs}
        for future in concurrent.futures.as_completed(futures):
            job = futures[future]
            try:
                result = future.result()
            except (ApiError, subprocess.CalledProcessError, OSError) as exc:
                failures.append(f"{job['id']} {job['idiom']}：{exc}")
                print(f"  ✗ {job['id']} {job['idiom']}：{exc}")
                continue
            manifest["items"].setdefault(job["id"], {"idiom": job["idiom"]})[kind] = result
            save_manifest(manifest)
            spent += result["cost_usd"]
            u = result["usage"]
            detail = (f"圖片 {u.get('image_out')}、thinking {u.get('thoughts')}、輸入 {u.get('prompt')} token"
                      if kind == "image" else f"{result['seconds']} 秒、音訊 {u.get('audio_out')} token")
            print(f"  ✓ {job['id']} {job['idiom']}（{detail}，US${result['cost_usd']:.4f}）")
    print(f"完成 {len(jobs) - len(failures)} 個，這次約 US${spent:.2f}。" + (f"失敗 {len(failures)} 個，再執行一次會只補做失敗的。" if failures else ""))
    print("記得重新執行 python scripts/build_cysd.py，讓關卡資料帶上新的素材。")


def run_voices(args) -> None:
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    voices = args.voices.split(",")
    print(f"用 {len(voices)} 種聲音念同一句話（約 {hanzi_count(args.text)} 字），存到 {out}，不寫進 manifest。")
    if not args.yes:
        print("  沒有加 --yes，不呼叫 API。")
        return
    key, _ = api_key()
    for v in voices:
        mp3, seconds, usage = speak(args.text, v, key)
        (out / f"voice-{v}.mp3").write_bytes(mp3)
        print(f"  ✓ {v}：{seconds:.1f} 秒、音訊 {usage.get('audio_out')} token")


# ---------------------------------------------------------------- Batch（情境圖）

def http_json(method: str, url: str, key: str, body: dict | None = None, headers: dict | None = None,
              data: bytes | None = None, want_headers: bool = False):
    req = urllib.request.Request(url, method=method, data=data if data is not None else
                                 (json.dumps(body).encode("utf-8") if body is not None else None),
                                 headers={"x-goog-api-key": key, **({"Content-Type": "application/json"} if body is not None else {}),
                                          **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=600, context=_ssl()) as res:
            raw = res.read()
            parsed = json.loads(raw.decode("utf-8")) if raw and raw[:1] in (b"{", b"[") else raw
            return (parsed, dict(res.headers)) if want_headers else parsed
    except urllib.error.HTTPError as exc:
        raise ApiError(exc.code, f"HTTP {exc.code}：{exc.read().decode('utf-8', 'replace')[:400]}") from None


def download(url: str, key: str, dest: Path) -> None:
    req = urllib.request.Request(url, headers={"x-goog-api-key": key})
    tmp = dest.with_suffix(".part")
    with urllib.request.urlopen(req, timeout=600, context=_ssl()) as res, tmp.open("wb") as f:
        while chunk := res.read(1 << 20):
            f.write(chunk)
    tmp.rename(dest)


def upload_jsonl(path: Path, key: str) -> str:
    """Files API 的 resumable upload，回傳 files/... 名稱。"""
    size = path.stat().st_size
    _, headers = http_json("POST", "https://generativelanguage.googleapis.com/upload/v1beta/files", key,
                           body={"file": {"display_name": path.name}}, want_headers=True,
                           headers={"X-Goog-Upload-Protocol": "resumable", "X-Goog-Upload-Command": "start",
                                    "X-Goog-Upload-Header-Content-Length": str(size),
                                    "X-Goog-Upload-Header-Content-Type": "application/jsonl"})
    upload_url = {k.lower(): v for k, v in headers.items()}["x-goog-upload-url"]
    result = http_json("POST", upload_url, key, data=path.read_bytes(),
                       headers={"Content-Length": str(size), "X-Goog-Upload-Offset": "0",
                                "X-Goog-Upload-Command": "upload, finalize"})
    return result["file"]["name"]


def batch_info(job: dict) -> tuple[str, str | None]:
    """batch 工作的狀態與結果檔名稱。文件裡的欄位位置有兩種寫法，兩種都接受。"""
    meta = job.get("metadata") or {}
    state = job.get("state") or meta.get("state") or ("JOB_STATE_SUCCEEDED" if job.get("done") else "")
    state = state.replace("BATCH_STATE_", "JOB_STATE_")  # 實際回傳 BATCH_STATE_*，文件寫 JOB_STATE_*（2026-12-14）
    out = ((job.get("dest") or {}).get("fileName") or (job.get("response") or {}).get("responsesFile")
           or (meta.get("output") or {}).get("responsesFile") or ((meta.get("dest") or {}).get("fileName")))
    return state, out


def redo_ids(args) -> frozenset[str]:
    if args.redo and not args.ids:
        sys.exit("--redo 要搭配 --ids，指定要重做哪幾個編號")
    return frozenset(args.ids.split(",")) if args.redo else frozenset()


def run_batch_create(args) -> None:
    words, kid = load_words()
    manifest = load_manifest()
    jobs, blocked = todo(words, kid, manifest, "image", redo_ids(args))
    pending = cfg.load_json(BATCH_STATE, {"batches": []})
    waiting = {i for b in pending["batches"] if b.get("status") not in ("fetched", "failed") for i in b["ids"]}
    jobs = [j for j in jobs if j["id"] not in waiting]  # 已經在別的 batch 裡等結果的不重送
    if args.ids:
        wanted = set(args.ids.split(","))
        jobs = [j for j in jobs if j["id"] in wanted]
    if args.limit:
        jobs = jobs[: args.limit]
    print(f"情境圖（Batch）：要產生 {estimate(jobs, 'image', manifest, batch=True)}")
    if waiting:
        print(f"  另有 {len(waiting)} 張已經在送出的 batch 裡等結果（scripts/cysd_batches.json）")
    if not jobs or not args.yes:
        if jobs:
            print("  沒有加 --yes，不呼叫 API。")
        return
    key, _ = api_key()
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    path = Path(f"/tmp/cysd-batch-{stamp}.jsonl")
    with path.open("w", encoding="utf-8") as f:
        for j in jobs:
            f.write(json.dumps({"key": j["id"], "request": image_request(j)}, ensure_ascii=False) + "\n")
    file_name = upload_jsonl(path, key)
    created = http_json("POST", f"{API_ROOT}/models/{cfg.IMAGE_MODEL}:batchGenerateContent", key,
                        body={"batch": {"display_name": f"cysd-images-{stamp}", "input_config": {"file_name": file_name}}})
    name = created.get("name") or (created.get("metadata") or {}).get("name")
    pending["batches"].append({"name": name, "input_file": file_name, "created_at": datetime.now().isoformat(timespec="seconds"),
                               "model": cfg.IMAGE_MODEL, "thinking": IMAGE_THINKING, "status": "submitted",
                               "ids": [j["id"] for j in jobs], "hashes": {j["id"]: j["hash"] for j in jobs}})
    BATCH_STATE.write_text(json.dumps(pending, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"已送出 batch {name}（{len(jobs)} 張）。官方說最多 24 小時內完成；用 batch-fetch 查狀態並下載結果。")


def run_batch_fetch(args) -> None:
    pending = cfg.load_json(BATCH_STATE, {"batches": []})
    open_batches = [b for b in pending["batches"] if b.get("status") not in ("fetched", "failed")]
    if not open_batches:
        print("沒有等待中的 batch。")
        return
    key, _ = api_key()
    words, _ = load_words()
    manifest = load_manifest()
    for b in open_batches:
        job = http_json("GET", f"{API_ROOT}/{b['name']}", key)
        state, out = batch_info(job)
        print(f"{b['name']}：{state or '（沒有狀態欄位）'}，{len(b['ids'])} 張")
        if args.verbose:
            print(json.dumps({k: v for k, v in job.items() if k != "response"}, ensure_ascii=False)[:1500])
        if state in ("JOB_STATE_FAILED", "JOB_STATE_CANCELLED", "JOB_STATE_EXPIRED"):
            b["status"] = "failed"
            continue
        if state != "JOB_STATE_SUCCEEDED":
            continue
        if not out:
            print("  已完成，但回應裡找不到結果檔的欄位；用 --verbose 看完整回應。")
            continue
        # 結果檔每張圖約 3MB（base64），一批幾百張就是 1GB 上下：先串流存到磁碟，再一行一行解析，
        # 解析出錯時不用重新下載（也不用重花錢）。
        local = Path(f"/tmp/{b['name'].replace('/', '-')}.jsonl")
        if not local.exists():
            download(f"https://generativelanguage.googleapis.com/download/v1beta/{out}:download?alt=media", key, local)
        ok = bad = 0
        spent = 0.0
        seen = set()
        with local.open(encoding="utf-8") as f:
            for line in f:
                if not line.strip():
                    continue
                item = json.loads(line)
                # 一定要靠 key 對應成語：結果的順序沒有保證，照順序對應的話，圖可能配到別的成語
                wid = item.get("key") or (item.get("metadata") or {}).get("key")
                if wid not in b["hashes"]:
                    bad += 1
                    print(f"  ✗ 結果裡的 key {wid!r} 不在這個 batch 裡，略過")
                    continue
                seen.add(wid)
                w = words.get(wid)
                if "error" in item or not w:
                    bad += 1
                    print(f"  ✗ {wid}：{json.dumps(item.get('error', '關卡資料裡找不到這個成語'), ensure_ascii=False)[:200]}")
                    continue
                try:
                    result = save_image({**w, "hash": b["hashes"][wid]}, item.get("response") or item, batch=True,
                                        thinking=b.get("thinking", IMAGE_THINKING))
                except (ApiError, OSError) as exc:
                    bad += 1
                    print(f"  ✗ {wid} {w['idiom']}：{exc}")
                    continue
                manifest["items"].setdefault(wid, {"idiom": w["idiom"]})["image"] = result
                spent += result["cost_usd"]
                ok += 1
        missing = [i for i in b["ids"] if i not in seen]
        if missing:
            bad += len(missing)
            print(f"  ✗ 結果裡沒有這 {len(missing)} 張：{', '.join(missing[:20])}")
        save_manifest(manifest)
        if bad:
            print(f"  結果檔留在 {local}，方便檢查失敗原因")
        else:
            local.unlink()
        b["status"] = "fetched"
        b["fetched"] = {"ok": ok, "failed": bad, "cost_usd": round(spent, 4), "at": datetime.now().isoformat(timespec="seconds")}
        print(f"  下載完成：成功 {ok} 張、失敗 {bad} 張，約 US${spent:.2f}（Batch 半價）。失敗的再送一次 images --batch 會補做。")
    BATCH_STATE.write_text(json.dumps(pending, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


CHECK_MODEL = "gemini-3.8-flash"
CHECK_OUT = cfg.ROOT / "docs" / "cysd-reading-check.json"


def normalize_zy(text: str) -> list[str]:
    """把注音字串拆成每個字一個音節，去掉空白與標點。"""
    return [t for t in re.split(r"[\s　,，、。]+", text.strip()) if t]


def run_check(args) -> None:
    """聽寫比對抓不到破音字念錯（「車」念ㄔㄜ或ㄐㄩ，聽寫出來都是「車」），所以請模型寫出實際念的注音。
    結果寫到 docs/cysd-reading-check.json，不寫 manifest（配音的批次程式可能同時在寫 manifest）。"""
    import csv

    manifest = load_manifest()
    zhuyin: dict[str, list[str]] = {}
    for page in sorted(cfg.PUBLIC_DIR.glob("*-*.json")):
        for level in json.loads(page.read_text(encoding="utf-8"))["levels"]:
            for w in level["words"]:
                zhuyin[w["id"]] = w["zhuyin"]
    if args.ids:
        wanted = set(args.ids.split(","))
    else:
        rows = csv.DictReader(cfg.OUT_TABLE.open(encoding="utf-8-sig"))
        wanted = {r["《成語典》編號"] for r in rows if r["讀音要確認"]}
    jobs = [(wid, manifest["items"][wid]) for wid in sorted(wanted, key=int)
            if manifest["items"].get(wid, {}).get("audio", {}).get("file")]
    print(f"要檢查 {len(jobs)} 段朗讀（另有 {len(wanted) - len(jobs)} 個成語還沒有音檔）")
    if not jobs or not args.yes:
        if jobs:
            print("  沒有加 --yes，不呼叫 API。")
        return
    key, _ = api_key()
    results = cfg.load_json(CHECK_OUT, {})

    def listen(job):
        wid, entry = job
        idiom = entry.get("idiom", "")
        audio = (cfg.MEDIA_DIR / entry["audio"]["file"]).read_bytes()
        # 不告訴模型是哪個成語：告訴它的話，它常照自己記得的念法回答，而不是照實際聽到的（2026-12-14 實測）
        prompt = ("請仔細聽這段錄音一開頭的前四個音節，用注音符號寫出實際聽到的讀音（包含聲調，一聲不標），"
                  "四個音節用一個空白分開。只輸出這四個注音，不要其他文字。")
        body = {"contents": [{"parts": [{"inlineData": {"mimeType": "audio/mp3", "data": base64.b64encode(audio).decode()}},
                                        {"text": prompt}]}]}
        response = gemini(CHECK_MODEL, body, key)
        parts = ((response.get("candidates") or [{}])[0].get("content") or {}).get("parts") or []
        heard = normalize_zy("".join(p.get("text", "") for p in parts))
        return wid, idiom, heard

    with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as pool:
        for future in concurrent.futures.as_completed([pool.submit(listen, j) for j in jobs]):
            try:
                wid, idiom, heard = future.result()
            except ApiError as exc:
                print(f"  ✗ {exc}")
                continue
            expected = zhuyin.get(wid, [])
            ok = heard == expected
            results[wid] = {"idiom": idiom, "expected": expected, "heard": heard, "ok": ok,
                            "audio_hash": manifest["items"][wid]["audio"]["hash"]}
            print(f"  {'✓' if ok else '✗'} {idiom}：應念 {' '.join(expected)}；聽到 {' '.join(heard)}")
    CHECK_OUT.write_text(json.dumps(dict(sorted(results.items(), key=lambda kv: int(kv[0]))), ensure_ascii=False, indent=2)
                         + "\n", encoding="utf-8")
    bad = [r["idiom"] for r in results.values() if not r["ok"]]
    print(f"不一致 {len(bad)} 個：{'、'.join(bad) or '無'}（結果在 {CHECK_OUT.relative_to(cfg.ROOT)}）")
    print("注意：這是模型聽出來的讀音，可能聽錯；不一致的成語請人工試聽確認，再決定要不要改朗讀稿或重新配音。")


def main() -> None:
    global IMAGE_THINKING
    parser = argparse.ArgumentParser(description="成語數獨的素材產生程式")
    parser.add_argument("command", choices=["key", "estimate", "voices", "images", "audio", "check", "batch-fetch"])
    parser.add_argument("--batch", action="store_true", help="情境圖改用 Batch API（半價，最多 24 小時）")
    parser.add_argument("--verbose", action="store_true")
    parser.add_argument("--limit", type=int, default=0)
    parser.add_argument("--ids", default="")
    parser.add_argument("--redo", action="store_true", help="搭配 --ids：已經是最新的也重做（審圖後重畫）")
    parser.add_argument("--thinking", choices=THINKING_CHOICES, default=IMAGE_THINKING,
                        help="情境圖的 thinking 等級；預設 minimal，構圖一直畫錯的圖可以改用 high")
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--yes", action="store_true", help="真的呼叫 API（會花錢）")
    parser.add_argument("--voices", default=",".join(VOICE_CHOICES))
    parser.add_argument("--text", default=SAMPLE_TEXT)
    parser.add_argument("--out", default="cysd-voice-samples")
    args = parser.parse_args()
    IMAGE_THINKING = args.thinking
    if args.command == "key":
        key, source = api_key()
        print(f"金鑰來源：{source}，末四碼 …{key[-4:]}")
    elif args.command == "estimate":
        words, kid = load_words()
        manifest = load_manifest()
        for kind, label in (("image", "情境圖"), ("audio", "朗讀")):
            jobs, blocked = todo(words, kid, manifest, kind)
            print(f"{label}：{estimate(jobs, kind, manifest)}" + (f"；另有 {len(blocked)} 個還沒有文字" if blocked else ""))
    elif args.command == "voices":
        run_voices(args)
    elif args.command == "check":
        run_check(args)
    elif args.command == "batch-fetch":
        run_batch_fetch(args)
    elif args.command == "images" and args.batch:
        run_batch_create(args)
    else:
        run("image" if args.command == "images" else "audio", args)


if __name__ == "__main__":
    main()
