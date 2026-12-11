# RightWrite

國小國語學習工具集。同一個前後端裡有這些入口：

- `/` **國語學習樂園** — 入口 portal，用兩張插畫橫幅連到改錯字神器和一字千金（成語數獨還沒有橫幅，首頁上沒有連到它的入口，目前要在網址列直接輸入 `/cysd` 開啟）
- `/rightwrite` **改錯字神器** — 單人改錯字練習（康軒版 114 學年度第 2 學期等）
- `/yzqj`、`/g/{code}` **一字千金** — 多人即時成語改錯競賽（QR Code 加入、九宮格手寫、筆跡實況轉播、排名）。細節見 `README-yzqj.md`
- `/cysd` **成語數獨** — 單人填字遊戲。每一關有 3 個成語像填字遊戲一樣交叉排列：主角成語（這一關的主題，盤面上不預先顯示它的任何一個字）和兩個交叉成語，每個交叉成語都和盤面上另一個成語共用一格。分一二、三四、五六年級與「全區」（教育部《成語典》所有四字主條成語，只排除仇恨、情色、詆毀三類，大人也能玩），關卡由程式自動分組。學生填對一個成語，畫面就顯示它的答案卡（白話解釋、例句、情境圖、朗讀、教育部《成語典》原文）。不呼叫後端 API：關卡資料是 `frontend/public/cysd/` 的靜態檔，進度存在瀏覽器的 localStorage。選題摘要見 `docs/cysd-idioms.md`，每個成語的明細見 `docs/cysd-idioms.csv`
- `/backstage-admin` **管理介面**（要登入，且只開放 `ADMIN_ALLOWED_IPS` 名單內的 IP，其他 IP 看到 404）— 使用量儀錶板、成語題庫、成績後台、生字庫

## Development Commands

```bash
# Frontend (React + Vite)
cd frontend && npm install
npm run dev          # Dev server on :5173, proxies /api → localhost:8000
npm run build        # TypeScript check + Vite build → outputs to ../backend/static
npm run lint         # ESLint

# Backend (FastAPI)
cd backend && pip install -r requirements.txt
uvicorn main:app --reload   # Dev server on :8000
python -m pytest tests -q   # 一字千金整場流程的冒煙測試

# Idiom bank (MOE 成語典 xlsx + level/wrong-char annotations → backend/idiom_bank.json)
pip install openpyxl && python scripts/build_idiom_bank.py [annotations.json ...]

# 成語數獨 levels (inputs and outputs: see 成語數獨 under Key Patterns; re-run after changing any input)
pip install openpyxl && python scripts/build_cysd.py   # add --draft while some idioms still have no text
python scripts/cysd_media.py estimate                   # media still to generate and its cost; images/audio need --yes to call Gemini

# Calligraphy font subset (re-run after rebuilding backend/idiom_bank.json)
pip install fonttools brotli && python scripts/build_calligraphy_font.py

# Portal banners (re-run after replacing doc/Adventure Learning Banners_ Find and Write.png)
python scripts/build_portal_banners.py   # → frontend/src/portal/banners/*.webp

# Vocab scraper
cd scripts && python scrape_vocab.py   # Playwright-based, scrapes edu.tw textword API

# Docker
docker build -t rightwrite .           # 2-stage: node:20-slim → python:3.12-slim
```

## Architecture

**Stack**: React 19 + TypeScript / FastAPI + Uvicorn / Google Cloud Vision API

**3-stage user flow**: select (lesson range) → practice (find wrong chars + handwrite corrections) → result (accuracy summary)

**API endpoints** (backend/main.py):
- `GET /api/lessons` — lesson metadata
- `POST /api/generate` — generate article with intentional wrong characters
- `POST /api/recognize` — handwriting recognition via Vision API (fallback to dummy)
- `POST /api/check` — simple character comparison
- `GET /{path}` — SPA static file serving

**一字千金 endpoints** (backend/yzqj.py):
- `POST /api/yzqj/games` — create game → 3-char code + host_token
- `GET /api/yzqj/games/{code}` / `POST .../join` — game info / join with nickname (records IP, max 10)
- `WS /ws/yzqj/{code}?role=host&token=…` / `?role=player&player_id=…` — snapshots, stroke relay, submit
- `GET /api/yzqj/admin/games` — results backoffice (header `X-Admin-Token` when `YZQJ_ADMIN_TOKEN` is set)
- `GET/POST/DELETE /api/yzqj/idioms` — idiom bank (built-in + custom JSON at `YZQJ_IDIOMS_PATH`); admin only
- `POST /api/yzqj/admin/recognize` — try the strict handwriting verdict on one image (debug; admin only)

**Admin endpoints** (backend/main.py, auth in `backend/auth.py`):
- `POST /api/admin/login` {email, password} → HttpOnly cookie `rw_admin` (12h, HMAC-signed); `POST /api/admin/logout`; `GET /api/admin/me`
- `GET /api/admin/usage?days=30` — daily recognitions / sessions / quota & bot blocks + today's top sessions
- `GET /api/admin/vocab?grade_id=` — every lesson's characters with `similar_wrong` and examples
- Every admin route uses `Depends(auth.require_admin)`: IP allowlist first (`ADMIN_ALLOWED_IPS`, 404 when not listed; empty = no restriction), then cookie session or header `X-Admin-Token: <ADMIN_PASSWORD>` for scripts. With no `ADMIN_PASSWORD` set, admin routes always 401. The SPA page `/backstage-admin*` is also 404 for unlisted IPs.
- Client IP: on Cloud Run (`K_SERVICE` set) the **last** `X-Forwarded-For` entry is the real client (Cloud Run appends it; client-supplied values come first); locally the first entry. `GET /api/ip` echoes what the server sees.

**Abuse control** (`backend/usage.py`): costly endpoints (`/api/recognize`, yzqj create/join + grading) require a signed browser session cookie `rw_sid` (issued on demand, max `SESSION_CREATE_LIMIT_PER_IP`=100 new sessions per IP per day), reject bot User-Agents (403), and enforce daily quotas per session: `RW_DAILY_LIMIT`=60 recognitions for 改錯字神器, `YZ_DAILY_LIMIT`=50 for 一字千金 (429 / result `engine=quota` with message 「今日使用已經達到免費額度的上限」). Daily stats persist as `USAGE_DIR/<YYYY-MM-DD>.json` (Taipei dates; `/data/usage` on Cloud Run).

**Frontend routing**: `frontend/src/main.tsx` picks the app by pathname (portal / rightwrite / yzqj / cysd / admin);
一字千金 has its own tiny history-API router in `src/yzqj/router.ts`.

**Dev proxy**: Vite proxies `/api` and `/ws` to `localhost:8000`. In production, both served from same origin on :8080.

**Build output**: Frontend builds directly into `backend/static/` which is gitignored. Backend serves these as static files with SPA fallback to index.html.

## Key Patterns

**Vocab data** (backend/vocab_data.py): Dict keyed by lesson number. Each character has `char` and `similar_wrong` list (visually confusable characters). 14 lessons × ~14 chars each.

**Article generation**: Uses predefined sentence templates (not LLM-generated). Randomly picks 5-8 characters from selected lesson range, inserts into templates, then swaps some with similar_wrong alternatives. Tracks wrong char positions in display text.

**Recognition** (`backend/recognition.py`): 改錯字神器 runs Gemini thinking-low → escalate → Vision (in main.py). 一字千金 uses `recognize_character`: one Gemini call returning `{char, closest, clear}` against candidate characters (correct + question's wrong char + confusables from `vocab_data.get_similar_wrong`); all three must point at the correct char. Per-student timeout `YZQJ_RECOGNIZE_TIMEOUT` (default 8s) → counted wrong. Engines without credentials are skipped; with no credentials at all, fallback mode marks any ink as correct (0.5) and blank as wrong.

**Game state** (backend/yzqj.py): all live games are in-process memory (`GAMES` dict) with asyncio timers; results and a `question_log` are persisted to SQLite (`backend/yzqj_store.py`, path `YZQJ_DB_PATH`). Deploy as a single instance. Question picking avoids idioms from the last 6 rounds across games and never repeats within a game.

**Idiom bank** (backend/idioms_data.py): built-in `IDIOMS` loaded from `backend/idiom_bank.json` (1,680 idioms: the 4-char main entries of 教育部《成語典》 + 38 older hand-written ones) plus custom entries in a JSON file (`YZQJ_IDIOMS_PATH`); `all_idioms()` merges both and applies admin level overrides from `idiom_levels.json` in the same folder. Each idiom has `level`: `common` 一般常用 / `advanced` 進階 / `hidden` 不出題; the host picks common or advanced before each round (`{type:"start", level}`), and `pick_questions` only draws that level. In production both JSON files live on a Cloud Storage volume mounted at `/data` (see cloudbuild.yaml). 《成語典》 is CC BY-ND 3.0 TW: meanings are quoted verbatim (first sense only) and must not be rewritten; attribution is on the 一字千金 landing footer and the idiom admin page.

**成語數獨** (`frontend/src/cysd/`, `scripts/build_cysd.py`, `scripts/cysd_media.py`): levels are generated, not hand-edited. Re-run `build_cysd.py` after changing any input file. Data flow (arrows point from what a script reads to what it writes; ⇢ = the browser fetches the file at runtime):

```
doc/dict_idioms_2020_20260929.xlsx  (教育部《成語典》 entries; fields merged verbatim)
backend/vocab_all.json              (which grade teaches each character)
scripts/cysd_classification.json    (per idiom: age 1–7, familiar 1–3, offensive none/hate/sexual/defame, optional band override)
scripts/cysd_texts.json             (per idiom: our own explain / example / scene)
scripts/cysd_selection.json         (band settings, the 36 hand-picked levels and their texts/stories)
scripts/cysd_media.json             (media manifest: file, content hash, measured token usage)
        │
        ▼
scripts/build_cysd.py               (assigns bands, auto-groups levels, lays out crossings, checks)
        │
        ├──▶ frontend/public/cysd/bands.json + <band>-<page>.json  ⇢  fetched by frontend/src/cysd/CysdApp.tsx
        ├──▶ docs/cysd-idioms.md   (summary: rules, counts, excluded and to-be-confirmed idioms)
        └──▶ docs/cysd-idioms.csv  (one row per idiom per band, for review in Excel)

scripts/cysd_media.py  reads the pages above → calls Gemini → frontend/public/cysd/media/<編號>.webp|mp3 + scripts/cysd_media.json
```

- **Bands**: `low` 一二年級, `mid` 三四年級, `high` 五六年級, `all` 全區 (every 4-char main entry except those labelled hate / sexual / defame; kid-band idioms are in 全區 too, grouped separately). `band_of()` in `build_cysd.py` maps labels to bands (thresholds `LOW_MAX_AGE`, `MIN_FAMILIAR`, `HIGH_MIN_FAMILIAR`); a `band` field in `cysd_classification.json` overrides it. 一二年級 idioms must use only characters taught by grade 2 per `vocab_all.json` (一～十 and 犬 count as grade 1 via `FIRST_GRADE_EXTRA`, because the lists skip the 注音符號 weeks); other kid bands allow up to grade 6, except a hand-picked main idiom with `rare_chars_ok` (a string giving the reason).
- **Levels**: each kid band starts with its 12 hand-picked levels from `cysd_selection.json` (first idiom = main idiom), followed by levels from `partition()`: every idiom used once, 3 per level (a leftover may join a level as the 4th), hardest-to-place idioms first. Idioms with no valid crossing are listed as unplaced in the summary and get no media. Layout rules are ported from `build_layout` in `tools/build.py` of an earlier idiom sudoku Matt (the repo owner) built as a 國立臺東大學 course demo (not in this repo; only on Matt's machine at `~/labs/NTTU-2026-3D-Game`). The rules listed here are complete: the first idiom goes across, each later idiom crosses one already on the board at a shared character, idioms in the same direction never overlap, side-by-side cells belong to one across idiom and stacked cells to one down idiom, the smallest board wins. Added here: the crossing character must have the same zhuyin in both idioms, and the board is at most 6×6.
- **Pages**: 24 levels per page file, so 全區 (500+ levels) never downloads at once; the backend does not gzip static files. Progress lives in localStorage key `cysd-v2`, keyed by level id (`mid-007`).
- **Texts**: `explain` must not contain the idiom (it is the clue, masked to ○○○○ anyway), `example` must contain it. `build_cysd.py --draft` lets idioms without text through, using the MOE first sense as the clue; without `--draft` missing text fails the build.
- **Media**: one narration per 全區 idiom, one image per kid-band idiom. File names use the entry number (column 編號, also the `ID` in `https://dict.idioms.moe.edu.tw/idiomView.jsp?ID=`), so reordering levels never mismatches media. The manifest stores a content hash (model + voice/style + text); when text changes, `build_cysd.py` drops the stale file from the level data and `cysd_media.py` regenerates it. `cysd_media.py` reads the key only from env `GEMINI_API_KEY` or the macOS Keychain (service `GEMINI_API_KEY`), never from a `.env`, and does nothing paid without `--yes`.
- Zhuyin sits to the right of each char in its own flex column (`Zhuyin.tsx`), no ruby / absolute positioning. Puzzle logic is the pure reducer in `engine.ts` (vitest in `src/cysd/__tests__`). `?band=mid&level=3` opens level 3 of a band directly (band ids above).

**Calligraphy font**: subsets of AR PL UKai TW containing only idiom characters, split in two: `ARPLUKaiTW-yzqj.woff2` (common-level idioms + UI text, ~1.1MB, preloaded only on 一字千金 pages) and `ARPLUKaiTW-yzqj-ext.woff2` (the rest, ~420KB). The generated `frontend/src/yzqj/calligraphy-font.css` declares both with `unicode-range`, so the browser fetches the ext file only when such a character appears. Don't use this font family outside 一字千金 (the portal would download 1MB+ for decoration). Regenerate with `scripts/build_calligraphy_font.py` whenever `backend/idiom_bank.json` changes.

**Portal banners**: the `/` portal shows two stacked illustrated banners (改錯字神器 on top, 一字千金 below); title, description, tags and the 進入 button are painted into the images, so each whole banner is one link. `scripts/build_portal_banners.py` finds the white separator in the source PNG, splits it, and writes 1672w/836w WebP for `srcset`. Below 640px the in-image description is too small to read, so `.portal-banner-caption` shows it as text under the image (screen-reader-only on wider screens).

**Environment variables**:
- `GOOGLE_APPLICATION_CREDENTIALS` — path to GCP service account JSON (for Vision API)
- `ADMIN_EMAIL` (default matt.jiang@gmail.com) / `ADMIN_PASSWORD` (Secret Manager `rightwrite-admin-password`) / `ADMIN_SESSION_SECRET` (Secret Manager `rightwrite-session-secret`) — admin login
- `ADMIN_ALLOWED_IPS` — comma-separated IPs allowed to reach `/backstage-admin` and admin APIs (production: `114.32.41.156`); empty = no restriction
- `RW_DAILY_LIMIT` (60) / `YZ_DAILY_LIMIT` (50) / `SESSION_CREATE_LIMIT_PER_IP` (100) / `USAGE_DIR` — quotas and usage stats
- `YZQJ_ADMIN_TOKEN` — password for the 一字千金 results backoffice (unset = open)
- `YZQJ_DB_PATH` — SQLite path for game results (default `backend/data/yzqj.sqlite3`)
- `YZQJ_QUESTION_SECONDS` (default 18) / `YZQJ_REVEAL_SECONDS` / `YZQJ_GRACE_SECONDS` — timing overrides (tests use short values)
- `YZQJ_RECOGNIZE_TIMEOUT` — seconds to wait for one student's recognition before counting it wrong (default 8)
- `YZQJ_IDIOMS_PATH` — custom idiom JSON (default `backend/data/custom_idioms.json`; Cloud Run uses `/data/custom_idioms.json`)

## Frontend Aesthetics

When generating or modifying frontend UI, always follow these principles:

**Typography**: Use distinctive, beautiful fonts — avoid generic choices like Arial, Inter, Roboto, or system fonts. For this project, use "ZCOOL KuaiLe" for headings (playful/bubbly) and "LXGW WenKai TC" for body text (warm handwriting feel). Both are Google Fonts.

**Color & Theme**: Commit to a cohesive, kid-friendly aesthetic. Use CSS variables for consistency. The palette is warm and playful: coral primary, teal accents, sunny yellow highlights, soft cream backgrounds. Avoid generic blue-on-white or purple gradients.

**Motion**: Use CSS animations for page load reveals (staggered `animation-delay`), hover micro-interactions, and transitions. Prefer CSS-only solutions. Focus on high-impact moments: bouncy entrances, wobble effects, and celebratory animations on results.

**Backgrounds**: Create atmosphere with layered gradients, geometric patterns (polka dots, waves), and contextual decorative elements. Never default to flat solid colors.

**Kid-Friendly Design**: This is for elementary school children (國小一到六年級；成語數獨分一二、三四、五六年級三組). Use:
- Large, readable text with generous spacing
- Playful SVG illustrations (happy characters, stars, pencils, books)
- Rounded, bubbly shapes
- Bright, engaging colors that feel like a fun adventure
- Celebratory feedback (confetti, stars, bouncing emojis)

**Avoid**:
- Overused font families (Inter, Roboto, Arial, system fonts)
- Clichéd color schemes (purple gradients on white)
- Predictable layouts and cookie-cutter patterns
- Generic "AI slop" aesthetics — make creative, distinctive choices

## Deployment

Google Cloud Run on `asia-east1` via `cloudbuild.yaml`:
- 512Mi memory, 1 CPU, 0-1 instances (single instance: 一字千金 keeps game state in memory), request timeout 3600s for WebSockets
- gen2 execution environment with Cloud Storage bucket `rightwrite-data-teamfollowme` mounted at `/data` (custom idioms persist across restarts)
- Port 8080, unauthenticated access
- Multi-stage Dockerfile: frontend build → copy static assets into Python image
