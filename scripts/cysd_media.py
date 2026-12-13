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
PRICE = {
    "image": {"prompt": 1.50, "thoughts": 7.50, "text_out": 7.50, "image_out": 30.0},
    "audio": {"prompt": 0.50, "audio_out": 9.0},
}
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


def todo(words: dict, kid: set[str], manifest: dict, kind: str) -> tuple[list[dict], list[str]]:
    """還沒有、或內容改過的素材；第二個回傳值是缺文字（沒有朗讀稿或畫面描述）而不能做的成語。"""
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
        if entry.get("hash") == want and (cfg.MEDIA_DIR / entry.get("file", "-")).exists():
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


def image_cost(u: dict) -> float:
    p = PRICE["image"]
    return (u.get("prompt", 0) * p["prompt"] + u.get("thoughts", 0) * p["thoughts"]
            + u.get("text_out", 0) * p["text_out"] + u.get("image_out", 0) * p["image_out"]) / 1e6


def audio_cost(u: dict) -> float:
    p = PRICE["audio"]
    return (u.get("prompt", 0) * p["prompt"] + u.get("audio_out", 0) * p["audio_out"]) / 1e6


def hanzi_count(text: str) -> int:
    return len(re.findall(r"[一-鿿]", text))


def estimate(jobs: list[dict], kind: str, manifest: dict) -> str:
    if not jobs:
        return "0 個，不用花錢"
    m = measured(manifest, kind)
    if kind == "image":
        u = m or DEFAULT_USAGE["image"]
        each = image_cost(u)
        note = f"依已產生的 {m['n']} 張實測平均" if m else "依官方每張 1,120 個圖片 token 估算（還沒有實測）"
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
    from PIL import Image

    body = {"contents": [{"parts": [{"text": cfg.image_prompt(job["idiom"], job["scene"])}]}],
            "generationConfig": {"responseModalities": ["IMAGE"], "imageConfig": {"aspectRatio": cfg.IMAGE_ASPECT}}}
    response = gemini(cfg.IMAGE_MODEL, body, key)
    raw, _ = inline_data(response)
    pic = Image.open(io.BytesIO(raw)).convert("RGB")
    original = f"{pic.width}×{pic.height}"
    if pic.width > IMAGE_WIDTH:
        pic = pic.resize((IMAGE_WIDTH, round(pic.height * IMAGE_WIDTH / pic.width)), Image.LANCZOS)
    name = f"{job['id']}.webp"
    pic.save(cfg.MEDIA_DIR / name, "WEBP", quality=80, method=6)
    usage = usage_of(response, "image")
    return {"file": name, "hash": job["hash"], "model": cfg.IMAGE_MODEL, "original_size": original,
            "usage": usage, "cost_usd": round(image_cost(usage), 5),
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
    jobs, blocked = todo(words, kid, manifest, kind)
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
    parser = argparse.ArgumentParser(description="成語數獨的素材產生程式")
    parser.add_argument("command", choices=["key", "estimate", "voices", "images", "audio", "check"])
    parser.add_argument("--limit", type=int, default=0)
    parser.add_argument("--ids", default="")
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--yes", action="store_true", help="真的呼叫 API（會花錢）")
    parser.add_argument("--voices", default=",".join(VOICE_CHOICES))
    parser.add_argument("--text", default=SAMPLE_TEXT)
    parser.add_argument("--out", default="cysd-voice-samples")
    args = parser.parse_args()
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
    else:
        run("image" if args.command == "images" else "audio", args)


if __name__ == "__main__":
    main()
