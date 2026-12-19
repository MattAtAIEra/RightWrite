# RightWrite

國小國語學習工具集。同一個前後端裡有這些入口：

- `/` **國語學習樂園** — 首頁（portal）為每個工具顯示一張插畫橫幅，整張橫幅就是進入該工具的連結；手機版（寬度 ≤640px）改用只畫人物和場景的 5:4 插圖，文字排在插圖下方
- `/rightwrite` **改錯字神器** — 單人改錯字練習（康軒版 114 學年度第 2 學期等）
- `/yzqj`、`/g/{code}` **一字千金** — 多人即時成語改錯競賽（QR Code 加入、九宮格手寫、筆跡實況轉播、排名）。細節見 `README-yzqj.md`
- `/cysd` **成語數獨** — 單人填字遊戲。每一關通常有 3 個成語像填字遊戲一樣交叉排列；自動分組時，湊不成 3 個一組的成語會加進別的關卡（這一關變成 4 個成語；程式最多允許 5 個），或自己成為只有 1～2 個成語的關卡。每一關有一個主角成語，也就是這一關的主題，盤面上不會預先顯示它的任何一個字；同一關的其他成語叫交叉成語。人工挑選的關卡，主角成語是 `scripts/cysd_selection.json` 裡那一關列出的第一個成語；自動分組的關卡，選常見程度（`scripts/cysd_classification.json` 的 `familiar`）最高的成語，程度相同時，優先選《成語典》「典故說明」欄有內容的。成語數獨把關卡分成四區：一二年級、三四年級、五六年級，以及「全區」（收錄教育部《成語典》所有四字主條成語，只排除被標為仇恨、情色、詆毀的成語，大人也能玩）。三個國小年段各自的前 12 關（共 36 關）是人工挑選的，其餘關卡由 `scripts/build_cysd.py` 自動分組產生；每個沒被排除的成語都會放進「全區」的關卡；被分到某個國小年段的成語，也會另外放進那個年段的關卡。介面像電玩一樣一步一個畫面：學生選完四區中的一區（三個國小年段或「全區」），就直接進入那一區第一個還沒過的關卡（不經過關卡地圖）；關卡地圖要在遊戲畫面按「關卡」才會打開。前一關過了，下一關才會解鎖；過了的關卡在關卡地圖上是綠色，依學生按「填一格」（提示面板裡的按鈕，直接幫學生填好一格正確的字）的次數給梅花：沒用過 3 朵、用 1～2 次 2 朵、3 次以上 1 朵。遊戲畫面只放盤面、印章娃娃（用正在填的成語的白話解釋當題目，並告訴學生答對、填錯等結果）、字盤（這一關要填的字打散排在盤面下方，學生點一格再點字盤裡的字）和工具按鈕，「怎麼玩」「提示」「答案卡」都是按了圖示按鈕才打開的面板。學生填對一個成語，可以打開它的答案卡：白話解釋、例句、朗讀、教育部《成語典》原文、情境圖。整關過了顯示通關畫面。成語數獨的後端只負責回傳檔案，沒有處理關卡或進度的 API：關卡資料是 `frontend/public/cysd/` 裡的靜態檔，由瀏覽器直接下載；情境圖和朗讀放在 Cloud Storage bucket，瀏覽器向 `/cysd/media/<檔名>` 下載時，由後端 `main.py` 的 `serve_cysd_media` 讀檔回傳；學生的進度存在瀏覽器的 localStorage。選題摘要見 `docs/cysd-idioms.md`，每個成語的明細見 `docs/cysd-idioms.csv`
- `/backstage-admin` **管理介面**（要先登入。`ADMIN_ALLOWED_IPS` 有設定時，只有名單內的 IP 能開啟這個頁面和管理 API，其他 IP 送出的連線會收到 404；名單留空時不限制 IP）— 使用量儀錶板、成語題庫、成績後台、生字庫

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
python -m pytest tests -q   # 一字千金的 smoke test：把一整場遊戲從開始跑到結束，確認流程沒有壞掉

# Idiom bank (MOE 成語典 xlsx + level/wrong-char annotations → backend/idiom_bank.json)
pip install openpyxl && python scripts/build_idiom_bank.py [annotations.json ...]

# 成語數獨 levels (inputs and outputs: see 成語數獨 under Key Patterns; re-run after changing any input)
pip install openpyxl && python scripts/build_cysd.py   # add --draft while some idioms still have no text
python scripts/cysd_media.py estimate                   # media still to generate and its cost; images/audio need --yes to call Gemini
python scripts/cysd_media.py images --batch --limit 150 --yes   # submit images to the Batch API (half price, up to 24 h)
python scripts/cysd_media.py batch-fetch                # download finished batches into frontend/public/cysd/media
python scripts/cysd_media.py images --batch --ids 58,243 --redo --yes   # redraw pictures that failed review, even if they are current
python scripts/cysd_media.py images --batch --ids 104 --redo --thinking high --yes   # a composition the model keeps getting wrong: more thinking (~US$0.035 instead of 0.019)
gcloud storage rsync frontend/public/cysd/media gs://rightwrite-data-teamfollowme/cysd/media   # publish media (production reads it from the bucket)
gcloud storage rsync gs://rightwrite-data-teamfollowme/cysd/media frontend/public/cysd/media   # fresh clone: fetch media first, or build_cysd.py fails

# Calligraphy font subset (re-run after rebuilding backend/idiom_bank.json)
pip install fonttools brotli && python scripts/build_calligraphy_font.py

# Portal banners (Gemini art: preview without --yes; see Portal banners under Key Patterns)
python scripts/gen_portal_banner.py --app cysd --kind desktop --yes   # 2 candidates → doc/portal-banner-candidates/
python scripts/build_portal_banners.py   # doc/portal-banner-<app>[-mobile].png → frontend/src/portal/banners/*.webp

# Vocab scraper
cd scripts && python scrape_vocab.py   # Playwright-based, scrapes edu.tw textword API

# Docker
docker build -t rightwrite .           # 2-stage: node:20-slim → python:3.12-slim
```

## Architecture

**Stack**: React 19 + TypeScript / FastAPI + Uvicorn / Google Cloud Vision API

**3-stage user flow (改錯字神器)**: select (lesson range) → practice (find wrong chars + handwrite corrections) → result (accuracy summary)

**改錯字神器 API endpoints** (backend/main.py):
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
frontend/public/cysd/media/  ──gcloud storage rsync──▶  gs://rightwrite-data-teamfollowme/cysd/media/  (mounted at /data on Cloud Run)
        ⇢ browser requests /cysd/media/<編號>.mp3?v=<version>  →  serve_cysd_media in backend/main.py reads /data/cysd/media
```

- **Bands**: `low` 一二年級, `mid` 三四年級, `high` 五六年級, `all` 全區 (every 4-char main entry except those labelled hate / sexual / defame; kid-band idioms are in 全區 too, grouped separately). `band_of()` in `build_cysd.py` maps labels to bands (thresholds `LOW_MAX_AGE`, `MIN_FAMILIAR`, `HIGH_MIN_FAMILIAR`); a `band` field in `cysd_classification.json` overrides it. 一二年級 idioms must use only characters taught by grade 2 per `vocab_all.json` (一～十 and 犬 count as grade 1 via `FIRST_GRADE_EXTRA`, because the lists skip the 注音符號 weeks); other kid bands allow up to grade 6, except a hand-picked main idiom with `rare_chars_ok` (a string giving the reason).
- **Levels**: each kid band starts with its 12 hand-picked levels from `cysd_selection.json` (first idiom = main idiom), followed by levels from `partition()`, which places every non-excluded idiom of the band (Matt, 2026-12-13: no idiom is left out). Order of attempts: groups of 3, hardest-to-place idioms first, preferring boards within `PREFERRED_SIDE` (6) and accepting bigger ones only when nothing smaller fits; leftovers join a level as the 4th or 5th idiom; then a 2-idiom level with any band idiom sharing a character (that idiom then appears twice in the band); a 1-idiom level only when no band idiom shares a character. Idioms whose MOE entry lists two readings need `zhuyin_overrides` in `cysd_selection.json` (e.g. 難兄難弟). Layout rules are ported from `build_layout` in `tools/build.py` of an earlier idiom sudoku Matt (the repo owner) built as a 國立臺東大學 course demo (not in this repo; only on Matt's machine at `~/labs/NTTU-2026-3D-Game`). The rules listed here are complete: the first idiom goes across, each later idiom crosses one already on the board at a shared character, idioms in the same direction never overlap, side-by-side cells belong to one across idiom and stacked cells to one down idiom, the smallest board wins. The two idioms at a crossing may read the shared character differently (e.g. 車 ㄐㄩ／ㄔㄜ); each cell keeps every idiom's reading (`zyBy` in `engine.ts`) and the board shows the reading of the idiom being filled.
- **Pages**: 24 levels per page file, so 全區 (500+ levels) never downloads at once; the backend does not gzip static files. Progress lives in localStorage key `cysd-v2`, keyed by level id (`mid-007`); level ids are contiguous (`mid-001`, `mid-002`, …), so `progress.ts` finds the first unsolved level and which levels are locked from localStorage alone, without fetching every page. Levels unlock in order: from the level map, solved levels plus the first unsolved one are playable (`isUnlocked()` in `progress.ts`; change it there to open everything); a direct `?band=…&level=…` link skips this check.
- **MOE rare characters**: 《成語典》 writes characters missing from computer fonts as `&code.jpg;` (shown as images on its website). Most codes are MOE's own ids (`zhun3`, `a04506-002`), not Unicode, so `MOE_RARE_CHARS` in `build_cysd.py` lists only codes checked one by one; any other code in a level's MOE text fails the build.
- **Texts**: `explain` must not contain the idiom (it is the clue, masked to ○○○○ anyway), `example` must contain it. `build_cysd.py --draft` lets idioms without text through, using the MOE first sense as the clue; without `--draft` missing text fails the build.
- **Media**: one narration and one image for every idiom that appears in a level (every idiom is in 全區, so 1,633 of each). File names use the entry number from 教育部《成語典》 (the 編號 column in `doc/dict_idioms_2020_20260929.xlsx`, also the `ID` in `https://dict.idioms.moe.edu.tw/idiomView.jsp?ID=`), so reordering levels never mismatches media. The manifest stores a content hash (model + voice/style + text); when an idiom's text changes, its existing media no longer matches the hash, so `build_cysd.py` leaves that file's URL out of the level data. Run `cysd_media.py` with `--yes` to generate a new file, then re-run `build_cysd.py` (the manifest is one of its inputs) to put the URL back. `cysd_media.py` reads the key only from env `GEMINI_API_KEY` or the macOS Keychain (service `GEMINI_API_KEY`), never from a `.env`, and does nothing paid without `--yes`.
  - **Storage**: the `.webp` / `.mp3` files (about 330MB) are gitignored and not in the Docker image. They live in the bucket under `cysd/media/`; `serve_cysd_media` in `main.py` reads `CYSD_MEDIA_DIR` (default `/data/cysd/media`) and falls back to `backend/static/cysd/media` for local dev. It only accepts names like `123.mp3` and sends a 30-day cache header, so `build_cysd.py` appends `?v=<version>` (from the manifest's hash and generation time) to every media URL. Upload new media to the bucket **before** pushing level data that points at it; otherwise the production level data links to images and narrations that are not in the bucket yet, and the browser cannot load them.
  - **Images**: `gemini-nano-banana-3` with `thinkingLevel: minimal` (2026-12-14: thinking dropped from 800–1,850 to about 550 tokens with no visible quality loss). For a picture that keeps failing review because of its composition (which way an army faces, what a hand covers), first rewrite the scene as a different composition, then redraw with `--thinking high`; rewording the same composition did not help. `images --batch` sends them through the Batch API at half price; jobs are recorded in `scripts/cysd_batches.json`, and `batch-fetch` matches results to idioms by `key` only (result order is not guaranteed). Each image is about 3MB in the result file, so submit 100–150 at a time; the Files API keeps uploads for 48 hours, so fetch soon after a batch finishes.
  - **Narration**: Gemini TTS voice Despina. `tts_spelling` in `cysd_selection.json` gives TTS-only spellings (homophones or pinyin) for polyphones the model misreads; the screen text is unchanged. `cysd_media.py check` has Gemini transcribe the first four syllables of each narration to zhuyin without telling it the idiom and compares the result with the MOE reading (results in `docs/cysd-reading-check.json`). Its tone hearing is not reliable, so a person should listen to anything it still flags.
- Zhuyin sits to the right of each char in its own flex column (`Zhuyin.tsx`), no ruby / absolute positioning. Puzzle logic is the pure reducer in `engine.ts` (vitest in `src/cysd/__tests__`). Screens are query-string routes pushed with `history.pushState`, so the browser/tablet Back button works: `/cysd` grade picker, `?band=mid` level map, `?band=mid&level=3` play (`level` counts from 1, so `level=3` is `mid-003`; band ids above). A `level` link opens that level even if it is still locked (for teachers sharing a level). Query strings, not `/cysd/...` paths, because `/cysd/bands.json` and `/cysd/media/` already live there. 怎麼玩、提示、答案卡 are `<dialog>` overlays (`Sheet.tsx`) on top of a mounted `Game`, so a half-filled board survives opening them. Icons (印章娃娃, grade plant pots, plum-blossom rating, button icons) are inline SVG in `Icons.tsx`.

**Calligraphy font**: subsets of AR PL UKai TW containing only idiom characters, split in two: `ARPLUKaiTW-yzqj.woff2` (common-level idioms + UI text, ~1.1MB, preloaded only on 一字千金 pages) and `ARPLUKaiTW-yzqj-ext.woff2` (the rest, ~420KB). The generated `frontend/src/yzqj/calligraphy-font.css` declares both with `unicode-range`, so the browser fetches the ext file only when such a character appears. Don't use this font family outside 一字千金 (the portal would download 1MB+ for decoration). Regenerate with `scripts/build_calligraphy_font.py` whenever `backend/idiom_bank.json` changes.

**Portal banners**: the `/` portal shows one illustrated banner per app (改錯字神器, 一字千金, 成語數獨); each whole banner is one link. Desktop (≥641px) shows a 4:1 illustration with title, description, tags and the 進入 button painted in, and the HTML text is screen-reader-only. Phones (≤640px) get a `<picture>` source with a separate 5:4 illustration of just the characters and scene, and the same text laid out in HTML below it (readable at 360px). The art is drawn by `scripts/gen_portal_banner.py` (Gemini; previews prompt and cost unless `--yes`; candidates go to `doc/portal-banner-candidates/`, whose PNGs are gitignored). The chosen pictures are `doc/portal-banner-<app>.png` (desktop) and `doc/portal-banner-<app>-mobile.png`; two desktop picks had stray marks fixed by `doc/portal-banner-candidates/retouch-20261214.py`. `scripts/build_portal_banners.py` turns them into `<app>-1672.webp`, `-836.webp` and `-mobile.webp` (it can still split Matt's old two-banner `doc/Adventure Learning Banners_ Find and Write.png` when an app has no new art). `Portal.tsx` shows a banner only when all three files exist. The painted text must match `APPS` in `Portal.tsx` and `APPS[app]["texts"]` in `gen_portal_banner.py`; Gemini often miswrites characters, so have someone who has not seen the answer transcribe the picture before accepting it.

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

**Kid-Friendly Design**: This is for elementary school children (國小一到六年級；成語數獨分一二、三四、五六年級三組，另有大人也能玩的「全區」). Use:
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
