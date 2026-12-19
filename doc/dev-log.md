# RightWrite Dev Log

> This document records a work summary for each development phase, for review and tracking.

---

## Phase 1: Fix Handwriting Recognition Returning "?" on Cloud Run

**Date**: 2026-04-04
**Trigger**: User reported handwriting recognition always returns "?" on all devices via Cloud Run endpoint.

### Completed Items

1. **Root Cause Investigation**
   - Identified two failures in the recognition fallback chain (`backend/main.py:300-340`)
   - Vision API: `403 Cloud Vision API has not been used in project before or it is disabled`
   - Gemini: `ValueError: No API key was provided`

2. **Gemini Model Fix** (`backend/main.py:374`)
   - Changed recognition model from `gemini-3.1-flash-lite-preview` to `gemini-2.5-flash`
   - Lite model does not support image/multimodal inputs; only text generation worked with it
   - Text generation (`_generate_sentences_with_gemini`) keeps using `gemini-3.1-flash-lite-preview`

3. **Secret Manager Configuration**
   - Created `gemini-api-key` secret in GCP Secret Manager
   - Granted `Secret Manager Secret Accessor` role to Cloud Run service account `532818994163-compute@developer.gserviceaccount.com`
   - Verified `GEMINI_API_KEY` env var is properly injected after deploy

4. **Logging Improvement** (`backend/main.py:319`)
   - Added `exc_info=True` to Vision API fallback warning log

5. **Deployed** to Cloud Run revision `rightwrite-00019-9v2`

### Discoveries & Fixes

- **Symptom**: Handwriting recognition returns "?" on all devices (not iPad-specific)
- **Cause 1 (Gemini API key missing)**:
  - `cloudbuild.yaml` referenced `gemini-api-key:latest` but the secret did not exist in Secret Manager
  - Cloud Run deployed successfully but without `GEMINI_API_KEY` env var — silently missing
  - Article generation appeared to work because it has a fallback to pre-existing example sentences (`backend/main.py:179-185`), masking the Gemini failure
- **Cause 2 (Vision API disabled)**: Cloud Vision API is not enabled on GCP project `532818994163`
- **Fix**: Created the secret, granted IAM permissions, redeployed
- **Lesson**:
  - **When `--set-secrets` references a non-existent secret, Cloud Run may deploy without the env var instead of failing loudly. Always verify secrets exist before deploying.**
  - **Debugging checklist for "all recognition methods failed"**: (1) Check `gcloud run services describe` for actual env vars, (2) Check `gcloud secrets list` for secret existence, (3) Check Cloud Run logs (`gcloud logging read`) for the actual exception — don't guess from code alone.
  - **Fallback code can mask upstream failures.** The article generation fallback made it seem like Gemini was working when it wasn't. When diagnosing, test the specific failing feature, not a related one.

### Test Results

- Cloud Build: SUCCESS
- Deployment: SUCCESS (revision `rightwrite-00019-9v2`, 100% traffic)
- `GEMINI_API_KEY` injection: verified via `gcloud run services describe`

---

## Phase 2: Download All Vocabulary Excel Files from pedia.cloud.edu.tw

**Date**: 2026-04-04
**Trigger**: User requested downloading vocabulary Excel files for all grades and publishers.

### Completed Items

1. **URL Pattern Research**
   - Decoded TextNameId format: `01{publisher:02d}{grade:02d}{year:03d}{semester:02d}{lesson:02d}`
   - Publisher codes: `01`=翰林版, `02`=南一版, `03`=康軒版
   - Download mechanism: POST to `/Bookmark/ExportExcel` with CSRF token and `isAllWords=true`

2. **Download Script** (`scripts/download_vocab_excel.py`)
   - Fetches lesson IDs from Textword listing pages
   - Downloads Excel via curl subprocess (bypasses SSL cert issue with Python requests)
   - Skips existing files, validates Excel format via PK zip header

3. **Downloaded 213 Excel files** into `resource/` directory
   - 18 directories: 3 publishers x 6 grades (e.g., `一下-康軒版`, `四下-南一版`)
   - Grades 1-5: 12 lessons each; Grade 6: 9 lessons each
   - Naming convention: `{lesson_name}.xlsx` (e.g., `第一課：一束鮮花.xlsx`)

### Discoveries & Fixes

- **Symptom**: Python `requests` library fails with `SSLCertVerificationError: Missing Subject Key Identifier`
- **Cause**: Government education website (`pedia.cloud.edu.tw`) has a non-standard SSL certificate missing the Subject Key Identifier extension. macOS system curl uses SecureTransport and accepts it; Python's urllib3/requests uses its own stricter cert bundle.
- **Fix**: Rewrote HTTP calls to use curl subprocess instead of Python requests
- **Lesson**: For Taiwan government/education websites, prefer curl over Python requests for SSL compatibility.

### Test Results

- Download: 213/213 files successful, 0 failures
- All files validated as Excel format (PK zip header)

---

## Phase 3: Multi-Grade Support, Async Recognition, UI Improvements

**Date**: 2026-04-04
**Trigger**: User requested supporting all grades/publishers from downloaded Excel files, and improving handwriting recognition UX.

### Completed Items

1. **Excel Parser & Vocab Data Generation** (`scripts/build_vocab_json.py`)
   - Parses 213 Excel files from `resource/` into `backend/vocab_all.json`
   - 3570 characters across 18 grade/publisher combinations (1-6年級 x 康軒/南一/翰林)
   - 98% have `similar_wrong` lists: 400 manually curated entries preserved, rest generated via pypinyin homophones
   - Title extraction fixed: falls back to filename when Excel row 1 is empty
   - Curated data saved separately in `scripts/curated_similar_wrong.json` for reproducibility

2. **Backend Rewrite** (`backend/vocab_data.py`)
   - Loads from `vocab_all.json` instead of hardcoded Python dicts (922→95 lines)
   - Backward compatible: `grade4` → `4_kangxuan`, `grade2` → `2_hanlin` aliases
   - Same public API: `get_grade_registry()`, `get_grade_info()`, `get_vocab_data()`, etc.
   - `main.py` updated: `GRADE_REGISTRY` → `get_grade_registry()`

3. **Async Handwriting Recognition** (`frontend/src/components/ArticlePractice.tsx`)
   - Canvas dismisses immediately on submit — no more blocking await
   - Pending state with ⏳ pulse animation while recognition runs in background
   - Characters can be re-clicked to correct answers (only pending chars blocked)
   - Recognition callbacks update annotations and results asynchronously

4. **Grade/Publisher Selector Redesign** (`frontend/src/components/LessonSelector.tsx`)
   - Split from 18-button list into two compact radio groups: publisher (3) + grade (6)
   - No full-page reload on switch — content dims with opacity transition during AJAX fetch
   - Lessons sorted by `lesson_number` (was unsorted)

5. **Result View Enhancements** (`frontend/src/components/ResultView.tsx`)
   - Confetti celebration (40 particles falling animation) + "恭喜全對" banner on 100% accuracy
   - Student's handwritten image (canvas screenshot) shown instead of AI-recognized text
   - 訂正 button for wrong answers: inline practice canvas, write/clear/rewrite, no recognition needed
   - Result flow: 錯字 → 手寫圖 → 正確答案

6. **Recognition Model Changes** (`backend/main.py:374`)
   - `gemini-2.5-flash` → `gemini-3.1-flash-preview` (404) → `gemini-3-flash-preview` (correct)
   - Text generation remains `gemini-3.1-flash-lite-preview`

### Discoveries & Fixes

- **Symptom**: `gemini-3.1-flash-preview` returns 404 NOT_FOUND
- **Cause**: Model name does not exist. Correct ID is `gemini-3-flash-preview` (no ".1")
- **Fix**: Listed available models via `client.models.list()` and used correct name
- **Lesson**: **Always verify model names against `ListModels` API before deploying.** Model naming is inconsistent (3.1-flash-lite-preview exists but 3.1-flash-preview does not). Check with: `python -c "from google import genai; client = genai.Client(); [print(m.name) for m in client.models.list() if 'flash' in m.name]"`

- **Symptom**: Many lesson titles empty after Excel parsing
- **Cause**: Most Excel files have empty row 1; title is only in the filename
- **Fix**: Parser falls back to extracting title from filename when cell A1 is empty

- **Symptom**: Full page refresh when switching grade/publisher
- **Cause**: `loading` state caused early return replacing entire component with loader
- **Fix**: Separate `lessonsLoading` state; keep selectors always visible, dim content area only

### Test Results

- TypeScript: zero errors
- Frontend build: SUCCESS
- Backend smoke tests: 18 grades loaded, all API endpoints functional, backward compat verified
- Cloud Build + Deploy: SUCCESS (multiple revisions)

---

## Phase 4: Show Handwritten Image in Results & Correction Canvas

**Date**: 2026-04-04
**Trigger**: User feedback that AI recognition doesn't always match handwriting, especially for children's writing. Teachers need to see actual handwriting to assist correction.

### Completed Items

1. **Handwritten Image in Results** (`frontend/src/components/ResultView.tsx`, `ArticlePractice.tsx`)
   - Added `imageData?: string` field to `AnswerResult` interface
   - Results display student's canvas screenshot (48x48 thumbnail) instead of recognized character
   - Applied to both wrong-char results and false-alarm records

2. **Correction Practice Canvas** (`frontend/src/components/ResultView.tsx`)
   - 訂正 button appears next to every wrong answer (not missed)
   - Opens inline `CorrectionCanvas` component with grid guides
   - Students write the correct character, can clear and rewrite unlimited times
   - No API recognition — pure writing practice for teacher-guided correction
   - Toggle open/close with button text change (訂正/收起)

### Test Results

- TypeScript: zero errors
- Frontend build: SUCCESS
- Cloud Build + Deploy: SUCCESS

---

## Phase 5: Personalization — Per-Profile Tracking, Weighted Review, Dashboard

**Date**: 2026-05-23 (design) → 2026-05-28 (merged, PR #6)
**Trigger**: User requested a personalization feature — default-off, multi-profile mistake tracking stored on the iPad, weighted review of previously-wrong characters, and a learning dashboard. Cloud sync reserved as a future paid tier.

Design spec: `docs/superpowers/specs/2026-05-23-personalization-design.md`
Implementation plan: `docs/superpowers/plans/2026-05-23-personalization.md`
Executed subagent-driven, 6 phases, ~28 commits, with per-task spec + code-quality review.

### Completed Items

1. **Build setup** (`frontend/package.json`, `vite.config.ts`, `vitest.setup.ts`, `backend/requirements.txt`)
   - Added vitest + fake-indexeddb + @testing-library/* for frontend tests; pytest for backend
   - `idb` for IndexedDB; (recharts was added here then removed in Phase 6)

2. **IndexedDB storage layer** (`frontend/src/storage/`)
   - `db.ts` — 4 object stores: `profiles`, `sessions`, `charStats`, `handwritingImages` with indexes; `closeDB()` closes the live connection (needed for test isolation)
   - `profileStore.ts`, `sessionStore.ts` (`recordSession` writes session + char aggregates + images), `charStatsStore.ts` (`applyEvent` event→stat rules, `listTopMistakes`), `imageStore.ts` (TTL purge), `quota.ts` (`ensureRoomForImage`)
   - Cloud-sync hooks: every record carries `updatedAt` / `syncedAt`

3. **Personalization context + UI** (`frontend/src/personalization/`)
   - `PersonalizationContext.tsx` — default-off toggle (localStorage), active profile state
   - `ProfilePicker.tsx` — profile cards + add modal (name + 1 of 8 animal emoji)
   - `LessonSelector.tsx` — ⚙️ settings dropdown, profile bar, 📊 dashboard entry, start disabled until a profile is chosen
   - `ArticlePractice.tsx` — records a session on finish; builds `weightedChars` (filtered by current gradeId) before generating

4. **Weighted review** (`frontend/src/personalization/weights.ts`, `backend/main.py`)
   - Frontend weight = `1 + mistakeRate*3`, decayed by `0.5^streak`, floored at 1
   - Backend `GenerateArticleRequest.weighted_chars` + `_weighted_sample_without_replacement` (Efraimidis-Spirakis)

5. **Dashboard** (`frontend/src/dashboard/`)
   - `derive.ts` (pure stats helpers) + 4 widgets: StatsCards, MistakeTrendChart, LessonProgressGrid, TopMistakesList (expandable handwriting thumbnails)

6. **Storage lifecycle** (Phase 5 plan §6)
   - 4-month (120-day) TTL auto-purge of handwriting images on app mount
   - Quota warning modal (>80% warn / >95% block) shown after recording, via pending-results pattern so results still display
   - Persistent "skip images" flag + manual cleanup buttons in settings

### Discoveries & Fixes

- **Spec/test contradiction in `listTopMistakes`**: plan's impl filtered `mistakes > 0` but the test expected a 0-mistake char included. Resolved in favour of the impl (a "top mistakes" list should exclude never-wrong chars); test updated.
- **`applyEvent` wiping metadata**: a `false_alarm` event carries `lesson=0`/`word=""`; unconditional overwrite erased good metadata from a prior `found_wrong`. Added `hasFreshMeta` guard.
- **IndexedDB test flakiness**: fake-indexeddb's `deleteDatabase` deadlocks when a connection is still open. Fixed with `closeDB()` closing the live connection + per-test `new IDBFactory()` reset.

### Test Results

- Frontend: 49/49 vitest tests pass (storage, context, weights, dashboard derive)
- Backend: 10/10 pytest tests pass (weighted sampling + generate integration)
- Build: SUCCESS; no new lint errors
- Cloud Build + Deploy (PR #6 merge): SUCCESS — **but shipped a production blank screen, see Phase 6**

---

## Phase 6: Fix Production Blank Screen (recharts / es-toolkit / Rolldown)

**Date**: 2026-05-29 (merged, PR #7)
**Trigger**: After PR #6 deployed, the live Cloud Run site rendered a blank screen with console error `Uncaught TypeError: t is not a function`.

### Completed Items

1. **Replaced recharts with a hand-rolled SVG line chart** (`frontend/src/dashboard/MistakeTrendChart.tsx`, `frontend/src/index.css`)
   - Same props + window selector (近7次/近30天/全部); removed `recharts` dependency entirely
   - Bundle dropped from 569 KB → 239 KB minified (no more chunk-size warning)

### Discoveries & Fixes

- **Symptom**: Blank screen in production only (dev + tests were fine); minified error `t is not a function`, unminified `require_isUnsafeProperty is not a function`, thrown at module-eval before React mounts.
- **Root cause**: recharts 3.8.1 imports `es-toolkit/compat/*`, whose package `exports` expose **only CommonJS** for those subpaths (no ESM condition). Vite 8's **Rolldown** bundler mis-generates the CJS interop wrapper for es-toolkit's `get.js` — `var require_isUnsafeProperty = require_isUnsafeProperty()` self-references an undefined binding → calls `undefined()`. recharts is loaded at startup (static `import Dashboard`), so the whole app fails to mount.
- **Why dev passed**: dev uses esbuild pre-bundling which handles the CJS correctly; only the Rolldown production build hits the bug. `npm run build` succeeds (it's a runtime, not compile, error), so CI/build checks didn't catch it.
- **Fix**: recharts was the sole consumer of es-toolkit and added ~1.3 MB for one chart. Hand-rolled SVG removes the dependency, the bundler incompatibility, and the bloat.
- **Lesson**: **`npm run dev` does NOT reveal Rolldown CJS-interop bugs.** Verify the production build by serving it through the FastAPI backend (mirrors Cloud Run) and loading it in a browser before merging. Treat CJS-only deps with suspicion on the Vite 8 / Rolldown toolchain. (Recorded in auto-memory `project_charting_no_recharts.md`.)

### Verification

- Reproduced + verified with headless Chrome against the production build (FastAPI serving `backend/static` + `/api`): before — empty `#root` + pageerror; after — full LessonSelector renders, zero console errors
- 49 frontend + 10 backend tests still pass
- Live verification post-deploy: revision `rightwrite-00039-dtw` serving 100% traffic; live `#root` renders full UI

---

## Phase 7: Academic Redesign — 「墨韻硃砂」Scholarly Aesthetic

**Date**: 2026-06-05
**Trigger**: User invoked `/frontend-design` on a new `new-design` branch: supply Zen Maru Gothic + LXGW WenKai TC fonts, fix the inconsistent-font problem, and redesign the UI in an academic style (學院風) — explicitly *not* cute.

Full-frontend visual redesign. No backend, API, storage, or logic changes. Class names, the 直書 `vertical-rl` layout, the zhuyin ruby rules, and the hand-rolled SVG chart structure were all preserved — only typography, colour, motion, and decorative motifs changed.

### Completed Items

1. **Typography unification** (`frontend/index.html`, `frontend/src/index.css`)
   - Removed the third font `ZCOOL KuaiLe`; the Google Fonts link now loads `Zen Maru Gothic` (400/500/700) + `LXGW WenKai TC` (400/700)
   - Two-font system via tokens: `--font-display` = Zen Maru Gothic (UI chrome, numerals, headings, labels), `--font-body` = LXGW WenKai TC (article text, characters, seals)
   - Eliminated the dashboard/personalization `font-family: inherit` (system-font) inconsistency — the root cause of the "字體不一" report
   - Favicon ✏️ emoji → inline cinnabar 「正」 seal SVG; added `theme-color`; title → `改錯字練習 · RightWrite`

2. **Design-system rewrite** (`frontend/src/index.css`, full rewrite)
   - New `:root` design tokens: rice-paper surfaces (宣紙) + fractal-noise grain overlay, ink text hierarchy (墨), and a semantic colour system — cinnabar 硃砂 (primary action / corrections), indigo 青黛 (selection / secondary), bamboo 竹綠 (success), gold 赭金 (highlight / warnings)
   - Old coral/teal/yellow aliases (`--primary` etc.) remapped onto the new palette so any stray references stay coherent
   - Refined geometry (radii 12/8/6 px, warm low shadows) and calm `ease-out` motion; removed spring/overshoot, wobble, sparkle, and floating-blob animations
   - All component sections restyled in place (selector, practice, canvas, result, dashboard, personalization, responsive)

3. **De-cuting component edits** (academic motifs replace cartoon elements)
   - `LessonSelector.tsx` — `HappyKidsIllustration` (cartoon kids) → `ScholarMark`: a brushed ensō ink ring with a cinnabar 「正」 seal stamped over it
   - `ResultView.tsx` — `getEmoji` (🏆🌟👍💪📖) → `getGradeMark` returning traditional grades 優/甲/乙/丙/丁, rendered as a 硃砂 seal (`.result-emoji`, 白文 style, stamp animation); confetti + celebration-star + accuracy-circle colours moved to the academic palette; correction canvas grid → cinnabar 米字格 + ink stroke
   - `HandwritingCanvas.tsx` — 九宮格 grid `#e0e0e0` → cinnabar `rgba(178,58,46,.22)` (authentic red practice-grid), stroke `#333` → ink `#2a241d`
   - `MistakeTrendChart.tsx` — hand-rolled SVG line/dots/labels/grid recoloured to cinnabar + ink-faint (kept the no-recharts hand-rolled structure per `project_charting_no_recharts`)

4. **Branch + auto-memory**
   - Committed to `new-design` and pushed (`origin/new-design`, upstream set); single commit `feat(design): 學院風格重新設計（墨韻硃砂）`
   - Saved auto-memory `feedback_academic_design.md` recording the pivot away from CLAUDE.md's cute aesthetic

### Discoveries & Fixes

- **Font inconsistency was three-fold**: ZCOOL KuaiLe (headings) + LXGW WenKai TC (body) + system fonts (`inherit`) in the dashboard/personalization code added during Phase 5. The dashboard panels also used generic styling (`#fff` cards, `#888` grey, `rgba(0,0,0,.05)` shadows) with no shared design language — fixed by a single token-driven card chrome.
- **`.lesson-card` class collision**: used by both the selector preview and the dashboard progress grid with different children. Gave it a shared neutral base and scoped the context-specific bits under `.lesson-preview .lesson-card` / `.lesson-progress-grid` to avoid one overriding the other.
- **Recognition safety**: kept the handwriting canvas *background* white (max contrast for the Vision/Gemini OCR pipeline) and only recoloured the guide grid + stroke — the cinnabar guides mimic a real 米字格 practice sheet without risking recognition.
- **CLAUDE.md is now stale**: its "Frontend Aesthetics" section still mandates ZCOOL KuaiLe, cute shapes, confetti, and bouncy motion — all of which this phase intentionally reverses. Flagged for update (see TODO).
- **Pre-existing lint debt unchanged**: the 5 lint errors (`Math.random` in confetti, setState-in-effect, unused vars) live on lines this phase did not touch; no new lint errors were introduced.

### Test Results

- Build: SUCCESS (`tsc -b && vite build`; CSS 35 KB / gzip 6.7 KB, JS 238 KB)
- Visual verification: headless Chrome (Playwright) screenshots of all four stages (select / practice / result / dashboard) at mobile 430 px + desktop 880 px against an offline harness loading the built CSS — zero console/page errors, no font-load failures, design confirmed cohesive
- Lint: 5 errors, all pre-existing (unchanged from before this phase); 0 introduced

---

## Phase 8: 提升手寫辨識準確率（繁體約束 + Gemini 主辨識 + 簡轉繁）

**日期**：2026-06-21
**觸發**：國小使用者回報——手寫常需重寫好幾次仍辨識不出。詢問是否有以「繁體中文」角度辨識。經查兩條辨識路徑皆未約束繁體，且引擎優先序不利。

### 完成項目

1. **辨識引擎優先序對調**（`backend/main.py` `recognize_handwriting`）
   - 改為 Gemini 多模態「主辨識」、Google Vision OCR「備援」
   - 根因：舊版 Vision 先跑且幾乎總會回傳某字（即使錯），較弱的 OCR 承擔了多數辨識，較強的 Gemini 只在 Vision 完全無輸出時才備援
   - 訂正：舊 TODO 稱「Vision API 停用」已過時——`vision.googleapis.com` 實際已啟用，故對調為真實品質改動而非 no-op

2. **Gemini prompt 繁體約束 + 手寫情境**（`_recognize_with_gemini`）
   - 明確要求「以繁體中文（台灣教育部標準字形）辨識並輸出繁體字，絕不輸出簡體」
   - 補上「國小四年級手寫、筆畫不工整、比例不一、線條歪斜」情境以增加容錯
   - 回傳改用 `_first_cjk()` 容錯解析（取首個 CJK，容許多餘空白/標點）

3. **Vision 路徑強化**（`_recognize_with_vision_api`）
   - `text_detection` → `document_text_detection`（手寫導向偵測）
   - 加 `language_hints=["zh-Hant", "zh-TW"]`
   - `_first_cjk()` 過濾米字格雜訊，只取首個 CJK

4. **簡轉繁正規化保險**
   - 新增 `_normalize_to_traditional()`（OpenCC `s2tw`），套用於兩條路徑輸出
   - `backend/requirements.txt` 加入 `opencc-python-reimplemented>=0.1.7`
   - 避免引擎回傳簡體（学/过/为）被嚴格 `==` 比對誤判為錯字

### 發現與修正

- **問題**：初次「驗證」用 PIL 乾淨印刷字體（無米字格、無歪斜），全中但不能證明手寫改善，被使用者當場識破。
- **原因**：測試輸入與真實畫布輸出差距過大。真實輸入為 `HandwritingCanvas.tsx`：白底 + 淡紅虛線米字格（`rgba(178,58,46,0.22)`，中線十字+對角線）+ 黑筆觸（`#2a241d`, lineWidth 4）→ `toDataURL("image/png")`。
- **修正**：改用「米字格 + 台灣標楷體 TW-Kai + 旋轉/錯切/波形扭曲」的合成圖，並直接打 **live production endpoint** 驗證。
- **教訓**：辨識類改動須用接近真實輸入驗證，且以部署後 endpoint 為準（`conf=0.85`=Gemini 路徑、`0.9`=Vision 路徑）。本機無 Vision ADC（`DefaultCredentialsError`），本機 Vision 結果一律無效、不可作對照證據。合成扭曲字仍比真小孩潦草字工整，真實幅度須待實際使用確認。

### 測試結果

- 單元測試：10/10 通過（pytest）
- 模型名核對：`gemini-3-flash-preview` 存在（ListModels API）
- OpenCC `s2tw`：学→學、过→過、为→為、说→說 正確；繁體輸入維持不變
- 簡轉繁確定性展示：引擎回傳 学/过/爱/万 → 舊判定「錯」、新判定「對」（4/4 假性錯誤消除）
- **線上 production 實打**（revision `rightwrite-00041-lfg`）：合成扭曲圖 8/8 命中（學/過/愛/萬/葉/廣/鄉/懂），`conf=0.85` 確認走 Gemini 主路徑
- Build / 部署：成功（Cloud Run `rightwrite-00041-lfg`，asia-east1，100% 流量）

---

## Phase 9: Logo 重新設計 — 紅筆圈正字加打勾

**日期**：2026-06-21
**觸發**：使用者回報首頁 logo「很奇怪」，並指定方向——用「正」字、加打勾、紅筆圈起來。

### 完成項目

1. **品牌標記 `ScholarMark`**（`frontend/src/components/LessonSelector.tsx`）
   - 舊版：斷掉的墨色 ensō 圓環 + 偏在右下的硃砂方形印章「正」——正字未被圈住、語意不清
   - 新版：墨黑「正」字置中，硃砂紅筆「圈起來 + 右側打勾」，呼應老師批改「答對」的手勢，貼合「改錯字」主題
   - 紅圈為程式生成的手繪感路徑：橢圓 + 輕微抖動（sin 疊加）+ 收筆 overshoot 自然交疊，Catmull-Rom 平滑，非死板正圓
   - 改用主題色票 `var(--ink)` / `var(--cinnabar)`（取代寫死的 hex），與全站硃砂自動一致
   - favicon（`frontend/index.html`）維持原紅方塊「正」——細節在 16px 才清晰，圈+勾會糊

### 發現與修正

- **問題**：本機以建置產物截圖時，首頁卡在「載入中…」，logo 未顯示。
- **原因**：`ScholarMark` 在 lessons/grades API 載入後才渲染；純靜態 server 無 `/api`。
- **修正**：改以本機 `uvicorn main:app` 跑真實後端再截圖，確認 logo 在實際 app 內正確渲染、CSS 變數有解析。
- **教訓**：前端視覺改動須在「資料就緒」狀態下驗證真實畫面，不能只看靜態檔；延續 Phase 8 的「以真實渲染為準」原則。

### 測試結果

- Build：成功（`tsc -b && vite build`；CSS 35.06 KB / gzip 6.73 KB、JS 238.34 KB）
- 設計驗證：headless Chrome 截圖比較三變體（圈+勾並排 / 勾鑲圈右上 / 閉合圈+並排勾），採「手繪圈+右側並排勾」
- 真實畫面驗證：本機 uvicorn + 截圖、線上 production 截圖各一，logo 皆正確渲染
- 部署：成功（Cloud Run `rightwrite-00042-r42`，asia-east1，100% 流量）

---

## Phase 10: 修正手寫畫布「清除重寫」格線與筆跡位移

**日期**：2026-06-30
**觸發**：學生回報——寫字時按下「清除重寫」，手寫區的虛線米字格底稿會位移，手寫筆跡也跟著位移（嚴重問題）。

### 完成項目

1. **手寫畫布尺寸初始化**（`frontend/src/components/HandwritingCanvas.tsx`）
   - backing store（`canvas.width/height`）改用 `clientWidth/clientHeight`（layout 尺寸）量測，取代 `getBoundingClientRect()`
   - 以 `ctx.setTransform(dpr,0,0,dpr,0,0)` 取代 `ctx.scale(dpr,dpr)`（冪等，避免重複呼叫累積縮放）
   - 抽出單一 `paintBackground(ctx,w,h)` 供初始化與清除共用，消除 init／clearCanvas 兩份會分歧的重複格線程式碼
   - `clearCanvas` 直接呼叫 `setupCanvas()`，保證清除與初始化走同一條路徑、尺寸一致

### 發現與修正

- **問題描述**：按「清除重寫」後，虛線米字格底稿位移、且之後的手寫筆跡與指標位置對不上。
- **原因**：init `useEffect`（`[]`，mount 時執行）用 `getBoundingClientRect()` 量尺寸設定 backing store，但當下 `.canvas-dialog` 正播 `popIn` 的 `scale(0.9→1)` 進場動畫（`index.css`）。`getBoundingClientRect()` 受 CSS transform 影響，回傳動畫中被縮小的視覺尺寸（約 90%），使 backing store 偏小。動畫結束後 canvas 以全尺寸顯示（瀏覽器放大偏小的 backing store），而 `clearCanvas` 又用 settled 後的全尺寸重畫格線 → 兩套尺寸不匹配 → 格線跳位；且 `getPos` 以全尺寸座標對映到偏小的 backing store → 筆跡偏移。兩症狀同源。
- **修正**：改用不受 transform 影響的 `clientWidth/clientHeight`（動畫進行中即為最終 layout 尺寸），詳見完成項目。
- **教訓**：canvas 的 backing store 尺寸量測不可用 `getBoundingClientRect()`（會被祖先的 CSS transform／進場動畫污染），應用 `clientWidth/clientHeight`；初始化與重繪務必共用同一路徑，避免尺寸來源分歧。

### 測試結果

- Root-cause 重現（真實瀏覽器）：popIn 動畫中 `getBoundingClientRect().width=360` vs `clientWidth=400`，證實量測被縮放污染
- 修正前後不變量對照：舊邏輯清除後 backing `720` ≠ 顯示需求 `800`（位移）；新邏輯 `800===800`（不位移）
- 真實 app E2E（Playwright + 本機 uvicorn）：導到練習頁 → 點字開畫布 → 畫一筆 → 按清除；不變量 `backing===clientW*dpr` 於清除前後皆成立，截圖確認格線清除前後位置完全一致、筆跡正常清除
- 線上 production 驗證：revision `rightwrite-00043-fch` E2E 不變量成立 + 截圖確認
- Build：成功（`tsc -b && vite build`）
- 部署：成功（Cloud Run `rightwrite-00043-fch`，asia-east1，100% 流量）

---

## Phase 11：設定 dropdown 定位跑位修正

**日期**：2026-07-08
**觸發**：使用者回報——點齒輪展開的「個人化記錄」設定彈窗位置不對，不在齒輪旁邊，跑位到畫面之外。

### 完成項目

1. **設定彈窗 DOM 巢狀修正**（`frontend/src/components/LessonSelector.tsx`）
   - 將 `{showSettings && <div className="settings-dropdown">…}` 從 `.settings-bar` 的**兄弟節點**改為其**子節點**，使 `.settings-bar`（`position:relative`）成為彈窗的定位包含塊
   - 彈窗為 `position:absolute`、不參與 flex 排版，移入後不影響標題列 `justify-content:space-between` 佈局

### 發現與修正

- **問題描述**：點齒輪後，`.settings-dropdown` 未出現在齒輪下方，而是掉到畫面外。
- **原因**：`index.css` 的 `.settings-dropdown` 用 `position:absolute; right:0; top:calc(100% + 6px)`，作者在「學院風重設計」(42d0fc8) 為 `.settings-bar` 加了 `position:relative`，意圖讓彈窗錨定在標題列下方。但 JSX 中彈窗是 `.settings-bar` 的兄弟節點而非子節點，`.settings-bar` 只是兄弟不是祖先，錨不到；`#root`／`.app`／`.selector-container` 皆為 `static`，於是定位包含塊退回 viewport，`top:calc(100% + 6px)` 解析成 `100vh + 6px` → 彈窗掉到畫面下方之外。
- **為何是回歸**：原始版 (b1966c5) 用固定像素 `right:16px; top:60px` 錨定 viewport，剛好落在頂端齒輪附近而「湊巧正常」；重設計改用百分比 `top` 後才暴露巢狀錯誤。
- **修正**：把彈窗移入 `.settings-bar` 內，讓既有的 `position:relative` 真正成為定位祖先，`right:0`＝標題列右緣（＝齒輪右緣）、`top:calc(100% + 6px)`＝標題列正下方，回到齒輪下方右對齊。CSS 完全未動。
- **教訓**：`position:absolute` 的百分比 `top/right` 依賴「最近的已定位**祖先**」，加了 `position:relative` 也要確認目標元素在 DOM 上真的是它的後代，兄弟關係無效。

### 測試結果

- Root-cause 追溯：git 比對確認 `top:calc(100%+6px)` 於 42d0fc8 導入、彈窗自 b1966c5 起即為 `.settings-bar` 兄弟；原始 CSS 為 `right:16px; top:60px`（viewport 錨定）
- 型別檢查：`tsc --noEmit` 通過（exit 0），JSX 標籤平衡
- 真實 app E2E（本機 vite:5173 + uvicorn:8000）：點齒輪 → 截圖確認「個人化記錄」彈窗出現在齒輪正下方、右對齊、完整在畫面內
- Build：成功（Cloud Build `52467f3c-96e2-4b9c-841e-a087e4708ee6`，多階段 Docker）
- 部署：成功（Cloud Run `rightwrite-00044-vxn`，asia-east1，100% 流量，取代 `rightwrite-00043-fch`）
- 線上 production 驗證：導到 `https://rightwrite-532818994163.asia-east1.run.app/` → 點齒輪 → 截圖確認彈窗定位正確、完整在畫面內

---

## Phase 12：115 學年度上學期生字表 ＋ 學期 radio ＋ 偏好記憶

**日期**：2026-08-20
**觸發**：使用者提供 `doc/115上114下學期生字表_大腦與語言實驗室_20260723.xlsx`（115上＋114下、三版本、1–6 年級），要求加入系統、以 radio 讓使用者選「115上學期／114下學期」（預設 115上），並記住上次的選擇（含要不要顯示注音）；有開個人化記錄的小朋友要各自記住。

### 完成項目

1. **115上 生字資料**（`resource/<年級>上-<出版社>/`、`backend/vocab_all.json`）
   - 實驗室 xlsx 只有生字／課次／同音旁字／雙字詞，沒有課名與例句；先驗證其 114下 資料與現有 pedia.cloud.edu.tw 資料逐課完全吻合，再用 `scripts/download_vocab_excel.py --year 115_1` 從 pedia 抓 115_1 逐課 Excel（課名＋詞語＋例句），共 201 檔、18 套
   - `scripts/build_vocab_json.py` 支援 `上/下` 目錄；`TERMS` 對照 `上→115_1`、`下→114_2`；metadata 新增 `term`、`term_label`、`semester`
   - **grade_id 相容**：114下 沿用 `{grade}_{pub}`（使用者 IndexedDB 的 sessions／charStats 以 gradeId 為 key，不能變）；115上 為 `115_1_{grade}_{pub}`
   - **以實驗室表為權威交叉驗證**全部 36 套：缺字補入、pedia 獨有字移除；一對一差異視同音（袪→祛、賭→睹、壼→壺、始→使、險→顯）連詞語／例句一起改寫，非同音（罩→嬤、盛→耗、澈→激、施→凡）只換生字、詞語保留
   - `similar_wrong` 優先序：curated → 實驗室「同音旁字」（常見程度 ≥3，最多 3 個）→ pypinyin 同音字補到 4 個。6968 字中 99% 有候選
2. **後端 API**（`backend/main.py`）：`/api/grades` 回傳 `term`／`term_label`／`semester`，共 36 套；`/api/lessons`、`/api/generate` 直接吃新 id
3. **學期 radio**（`frontend/src/components/LessonSelector.tsx`、`index.css`）：`學期` 區塊放在出版社之上，選項由 `/api/grades` 的 term 推導、新到舊排序；`.term-radio` 與 `.grade-btn` 同一家族（硃砂圓點＋靛藍邊框）
4. **偏好記憶**（`storage/prefsStore.ts`、`personalization/PreferencesContext.tsx`、`storage/types.ts`）
   - `Preferences = { term, publisher, gradeNum, practiceMode, showZhuyin }`，預設 `115_1／康軒版／四年級／句子改錯／不顯示注音`
   - 兩層：裝置層 `localStorage["rightwrite:prefs"]` 永遠寫入；個人化開啟且有選小朋友時同步寫 `Profile.prefs`（IndexedDB，`updateProfile` patch 擴充）。解析順序 defaults ← device ← profile；切換小朋友從 IndexedDB 重新讀（context 裡的 `activeProfile` 是選取當下快照，不會看到之後的寫入）
   - `LessonSelector` 的 學期／出版社／年級／練習模式 改為 read-through／write-through 偏好；`ArticlePractice` 的注音開關改讀寫 `prefs.showZhuyin`
   - `sanitizePrefs` 只收型別正確的欄位，壞掉的 blob 不會污染狀態
5. **下載腳本修正**（`scripts/download_vocab_excel.py`）：加 `--year`；原本 id 清單與 `<strong>第…課</strong>` 清單分開配對，遇到無課次單元（南一一上首單元「魔法文字」）會整目錄錯位一課，改為同一格內成對擷取

### 發現與修正

- **課名錯位**：重抓後 `一上-南一版/第一課：小船.xlsx` 內容其實是「魔法文字」的 日月山木水人手門；與實驗室表比對才發現。修正配對後重抓，現在 `魔法文字.xlsx` 因無 `第N課` 被 build 略過（實驗室表亦列為無課次特殊單元），其餘逐課吻合
- **114下 既有資料有 12 處單字差異**（多為異體／誤植：壼、袪、賭）：採實驗室表；同音視為同一詞改寫詞語，非同音保留舊詞語以免造出「口嬤」這種假詞
- **偏好層次的陷阱**：`PersonalizationContext.activeProfile` 是 `setActiveProfile` 當下從 IndexedDB 讀的快照，若偏好層直接依賴它會在「關掉再開個人化」時回到舊值，所以 `PreferencesProvider` 在 profileId 變化時自行 `getProfile()` 重讀
- 本機沒有 Gemini 憑證時句子退回 `他學會了X這個詞語。`，屬既有 fallback，production 不受影響

### 測試結果

- 後端：`pytest` 15 通過（新增 `tests/test_terms.py` 5 項：36 套、兩學期各 18、legacy id 仍指 114_2、`/api/grades` term 欄位、115_1 四上康軒 L1＝實驗室表「泳串般姿溜耳鷹滑遨緩陀螺轉躍煩」、115_1 generate 正常）
- 前端：`vitest` 58/58（新增 prefsStore 5 項、PreferencesContext 4 項）；`tsc -b` 通過；`eslint` 剩原本 5 個既有錯誤，無新增
- 真實 app E2E（vite:5180 + uvicorn:8000，Chrome）：清空 localStorage → 預設 115上學期、副標「康軒版 四年級 115學年度第1學期」→ 切 114下／翰林／二／短文改錯 → reload 全部保留 → 開始練習 → 顯示注音（72 個 ruby）→ reload 再進入預設即顯示（按鈕為「隱藏注音」）→ 開個人化、新增小明、切 115上 → IndexedDB `profiles[小明].prefs = {term:"115_1"}`
- Build：成功（Cloud Build `4a3f9c20-da5c-46eb-b22c-0b5fcd4842ba`，多階段 Docker）
- 部署：成功（Cloud Run `rightwrite-00045-kxv`，asia-east1，100% 流量，取代 `rightwrite-00044-vxn`）
- 線上 production 驗證：`/api/grades` 36 套（115上學期／114下學期各 18）；`/api/lessons?grade_id=115_1_4_kangxuan` → 115學年度第1學期、12 課、第1課「水陸小高手」；`/api/generate` 115_1 四上康軒 L1–6 → Gemini 造句正常（捐錢／翻山越嶺／谷底／轉身，課名「永遠的馬偕」「攀登生命的高峰」「水陸小高手」）；Chrome 開官網：無偏好時預設 115上學期、副標「康軒版 四年級 115學年度第1學期」、新 bundle `index-9laxi_Dk.js`；切 114下 → reload 仍為 114下 → 切回 115上

---

## Phase 13：辨識降本評估 ＋ 兩段式辨識路由（low thinking → 判錯前升級複核）

**日期**：2026-08-25
**觸發**：用戶要求試算月成本（3,000 人次 × 100 字辨識），並在成本／品質間找最佳化；期間依用戶要求評估本地小模型可行性

### 完成項目

1. **成本實測與試算**（scratchpad 實驗，未入 repo）
   - 實測 `gemini-3-flash-preview` 每次辨識：input 固定 1,213 tokens（影像 360/640px 同價，media_resolution 預設 high）＋ thinking 600–1,000（難字可至 2,700+）；30 萬次/月 ≈ US$1,006
   - `thinking_level="low"`：24 字同圖 A/B → 23/24 答案相同（僅「箍」由對變錯）、平均延遲 7.31s→4.15s、月估 $572
   - `media_resolution="low"` 否決（複雜字失敗、flash-lite 自信答錯）；「驗證題」提示詞框架否決（嚴格版誤殺正樣本 58–67%、寬容版漏抓形近錯字）
2. **本地小模型評估（否決，含實測）**
   - PaddleOCR `chinese_cht_PP-OCRv3_mobile_rec`：AI-FREE 真人手寫 440 張 top-1 24.3%、合成扭曲宋體 8/24（同圖 Gemini 17/24）；閘門模擬誤放 0% 但覆蓋僅 5–12.5%（≈只省 $50/月）→ 淘汰
   - AI-FREE 資料集僅資料＋教學 notebook、無成品權重；若日後走本地應訓練單字分類器而非微調 OCR 行模型
   - 實驗紀錄（重生圖＋逐輪 console log）發佈為 Artifact：https://claude.ai/code/artifact/7c7d6fd7-5159-4427-b440-3848afb21049
3. **兩段式辨識路由**（`backend/main.py`）
   - `_recognize_with_gemini(image_data_b64, thinking_level=None)`：新增 thinking_level 參數
   - `/api/recognize`：先跑 `thinking_level="low"`，結果＝預期字即回傳；不符或失敗才以預設 thinking 複核後定判；兩段皆失敗回退 Vision API（原邏輯不變）
   - 設計理由：寫對（多數流量）走便宜快路；貴的深思只花在「即將判學生寫錯」處，low 偶發誤判（箍→篩）由複核吸收

### 發現與修正

- **背景 shell 的 gcloud 活躍帳號被其他 session 切走**（gemini-marketing-deployer 無權讀 secret）→ 本機起服務時 GEMINI_API_KEY 取值失敗、全部請求落到「？」。修正：取 secret 一律加 `--account=teamfollowme-deployer@…` 明確指定。教訓：gcloud active account 是全域可變狀態，腳本不可依賴
- AI-FREE zip 檔名為 UTF-8 flag 正常的中文，但 macOS `unzip` 解不了（Illegal byte sequence）；改用 Python zipfile 直讀

### 測試結果

- 本機 E2E（uvicorn:8010，seed 固定合成圖打 `/api/recognize`）：寫對 6/6 走單次 low（2.2–7.5s、conf 0.85）；寫錯形近字 3/3 觸發升級、認出實際的字（力／候／源）並判 False；「箍」品質回收成功（low 誤認 → 升級後判對）
- Build：成功（Cloud Build，多階段 Docker）
- 部署：成功（Cloud Run `rightwrite-00046-4s8`，asia-east1，取代 `rightwrite-00045-kxv`）
- 線上 production 驗證：寫對（配 6.9s／姆 3.1s，True）；寫錯 3/3 升級判 False 並認出實際字；箍 True（1.7s）
- 成本結論：月估 US$1,006 → 約 $500–650（依升級率；正確書寫佔比越高越省），多數學生等待時間約減半

---

## Phase 14：集章簿——學習目標、硃砂印章與家長獎品兌換（Phase A＋B）

**日期**：2026-08-25
**觸發**：用戶要求實作「學生／家長目標設定＋目標達成率」；經 AskUserQuestion 決策：A＋B 一次做、家長區用 4 位數 PIN

### 完成項目

1. **資料層**（IndexedDB v2）
   - `storage/db.ts`：DB_VERSION 1→2，新增 `stamps`（byProfile index）與 `parentSettings` 兩個 store，upgrade 沿用 contains-check 冪等模式
   - `storage/stampStore.ts`：印章 CRUD、`redeemStamps` 消耗最舊 N 枚（集點卡歸零重來，紀錄保留）
   - `storage/parentStore.ts`：家長設定（週目標／獎品清單）＋ PIN（SHA-256(pin:profileId)，定位為 speed bump 非安全邊界）
2. **規則引擎**（`rewards/stampEngine.ts`，純函式）
   - 五種印章：首練印／滿分印（全對且題數>0）／週達印（ISO 週、本地時區、週一起算）／連三印（連續三天有練習）／百字印（累計訂正每滿 100，落後里程碑一次補齊）
   - 以 (type, scopeKey) 去重；`rewards/weekKey.ts` 提供 ISO 週鍵
   - `rewards/awardStamps.ts`：掛在 `recordSession` 成功之後（ArticlePractice），透過 `onFinish(results, stampAward)` 傳遞
3. **UI**（墨韻硃砂學院風，印章＝硃砂印視覺）
   - `rewards/StampSeal.tsx`：CSS 硃砂印章元件（stamp-thump 蓋章動畫、已兌換淡化）
   - ResultView：新章「蓋章囉！」overlay（逐枚蓋下）＋本週/集章進度列
   - `rewards/RewardStrip.tsx`：首頁進度條（本週 X/Y 次＋集章 X/N 枚換「獎品」），點擊進集章簿
   - `rewards/StampBook.tsx`：集點卡（N 格 punch grid）／印章牆／兌換紀錄／家長區（PIN 設定→輸入→開啟；忘記 PIN 兩段式重設，獎品設定保留；集滿才可按確認兌換）
   - App 新增 stage `"stampbook"`；個人化關閉或無 profile 時整套 UI 隱藏
4. **測試**：`rewards/__tests__/stampEngine.test.ts`（11 項：五規則＋去重＋週界）、`stampStores.test.ts`（6 項：最舊優先消耗、PIN roundtrip、activeReward）；`db.test.ts` 店數 4→6 更新

### 發現與修正

- **測試資料踩到 ISO 週界**：T0=週二，往前推 2 天落在上一 ISO 週（週日屬 W34），週達印測試失敗——引擎行為正確、測試資料改為同週三天。連帶確認「連三印」跨週合法、「週達印」嚴格按 ISO 週
- 本機 :8000 被其他專案服務佔用且 Vite proxy 寫死 :8000 → E2E 改打 `backend/static` 產物直出的 :8010（production-like，反而更接近線上組態）

### 測試結果

- 前端：`vitest` 74/74（新增 17 項）；`tsc -b`＋`vite build` 通過；`eslint` 維持既有 5 筆債、無新增
- 真實瀏覽器 E2E（Chrome × :8010）：開個人化→建「測試豆」→句子改錯直接交卷→「蓋章囉！」首練印動畫＋已集 1 枚＋本週 1/3→首頁進度條即時更新→集章簿設 PIN 1234→設獎品「去動物園玩一天」×10→集點卡第 1 格已蓋、還差 9 枚、兌換鈕正確鎖定→reload 後全部持久（v1→v2 migration 正常）
- Build/部署：成功（Cloud Run `rightwrite-00047-vv8`，asia-east1，取代 00046-4s8）；線上驗證：正式站開個人化→建「小豆」→集章進度條正常顯示（本週 0/3、已集 0 枚），IndexedDB v2 於 production 正常

---

## Phase 15：印章收集簿口語化；出題不再沿用上次、錯字改以同音為主

**日期**：2026-09-06
**觸發**：用戶回報三件事——（1）「滿分印」改「滿分章」、「集章簿」改「印章收集簿」、其他標題儘量口語化；（2）小朋友反映選單一課時第二次做的題目跟第一次幾乎一樣；（3）出題會挑到形狀類似但不同音的錯字，句子讀起來聯想不起來

### 完成項目

1. **印章收集簿文案口語化**
   - `rewards/types.ts` STAMP_LABELS：首練印→新手章、滿分印→滿分章、週達印→本週達標章、連三印→連三天章、百字印→一百字章（印面兩字同步改「新手」「達標」）
   - `rewards/StampBook.tsx`：集點卡→我要換的獎品、我的印章→我蓋到的章、兌換紀錄→換過的獎品、家長設定→爸爸媽媽專區；「枚」一律改「個」；家長欄位改「一個禮拜要練習幾次」「集滿要換什麼獎品」「要集滿幾個章」
   - 印章下方原本只顯示裸日期「9/6」，用戶問那是什麼意思 → 改成「8月25日蓋的」
   - `RewardStrip.tsx`／`ResultView.tsx` 連帶改（「本週」→「這禮拜」、「兌換」→「換」）

2. **同一課連做兩次不再出同一批題目**
   - 根因：單課可用詞語只有 8～11 個（實測 4_kangxuan 各課 8–11、115_1_4_kangxuan 7–13），一次要出 5～8 題，`random.sample` 兩次的重疊率平均 45%、最高 100%
   - `storage/recentQuestionsStore.ts`（新）：localStorage 記最近 3 輪的詞與 60 組「詞|正字|錯字」，key 含 profileId＋grade＋課別範圍。刻意不用 IndexedDB／profile，沒開個人化的裝置也要能輪替
   - `main.py _pick_words_with_rotation`：詞池切成 fresh／stale，新詞優先抽完，不夠才從「最久沒出現的那一輪」補；選完再打散順序
   - `main.py _pick_variant`：同一個詞換不同的錯字組合，重複的詞看起來也不一樣
   - 單課題庫擴充：詞語數 < 16 時把「沒被任何詞語收進來的生字」拉進題庫（這些生字原本永遠不會被考到，補進來同時修掉這個死角）
   - 實測（各課連做 4 輪 ×6 次）：連續兩輪詞語重疊率 45% → 2%（115_1_4_kangxuan 43% → 0%）

3. **錯字改以同音為主**
   - 根因：`similar_wrong` 是「字形相似」清單，全資料集 24.1% 的配對讀音完全不同（耳→聞、投→殺、憑→媽、與→學）。改錯字考的是「這個音該寫哪個字」，讀音差很遠的錯字只會變成語意不通的怪句
   - `main.py _sound_tier`：用 pypinyin 把候選分成 0=完全同音／1=同音不同調／2=讀音不同；`_pick_variant` 只有整個詞湊不出同音／近音候選時（全資料集僅 0.6% 的生字）才用第 2 級
   - `vocab_data.get_known_characters()`：以整份 vocab_all.json 出現過的 2987 個字當「小朋友看過的字」判準，在同一讀音等級內排前面，避開「幸→婞」「束→庶」這種課本不教的同音字
   - 實測（三版本 × 各課 ×3 輪，655 題）：不同音 34.3% → 0.8%，冷僻錯字 5.1% → 1.2%

4. **句子多樣性**：Gemini prompt 加隨機情境（10 選 1）＋「不要用課本標準例句」，temperature 0.9→1.1；造句失敗時的墊底句子從單一句型擴成 4＋3 種

### 發現與修正

- **pypinyin 的 heteronym 會吐罕用音**：`抗` 除了 kang4 還有 gang1、`爾` 除了 er3 還有 mi3/ni3，開 heteronym 會把「康→抗」判成完全同音，反而選出唸起來不像的錯字 → 改用常用讀音（`heteronym=False`）
- **詞語輪替救不了太小的詞池**：第一版只做輪替，單課 8 個詞出 7 題時重疊仍高達 5/7（數學上無解）→ 必須同時擴大題庫（拉進未涵蓋生字）

### 測試結果

- 後端：`pytest` 29/29（新增 `tests/test_rotation.py` 13 項：詞語輪替、錯字變體、同音分級、常見字優先、真實資料端到端）
- 前端：`vitest` 80/80（新增 `recentQuestionsStore.test.ts` 6 項）；`tsc -b`＋`vite build` 通過；`eslint` 維持既有 5 筆債、無新增
- 真實瀏覽器 E2E（Chrome × :8010 production build）：印章收集簿全部新文案正確顯示（含「8月25日蓋的」）→ 自訂範圍選第 2 課 → 練習 → 再練習一次 → localStorage 記到兩輪，第二輪與第一輪詞語 0 重疊
- Build/部署：成功（Cloud Run `rightwrite-00049-nkz`，asia-east1，取代 00047-vv8）；線上驗證：同一課連打兩次 `/api/generate`（第二次帶 recent_rounds）→ 重複的詞 0 個、錯字全為同音／近音、無冷僻字；線上 bundle 確認新文案已生效、舊字串已消失

---

## Phase 16：new-design 合併進 main；一字千金老師監看格修正

**日期**：2026-10-03
**觸發**：用戶把 `main`（含 PR #8 一字千金）部署上線後回報三件事——（1）老師監看畫面的學生筆跡小九宮格被垂直拉長、下半截跑出可視範圍；（2）改錯字神器退回舊的 114 下學期生字集，115 上學期選項不見；（3）「新增小朋友」按「建立」沒反應、開始練習按鈕也沒反應

### 完成項目

1. **MiniGrid 在 dpr=2 螢幕被垂直拉長兩倍**（`frontend/src/yzqj/components/MiniGrid.tsx`）
   - 根因：`<canvas>` 預設尺寸 300×150，MiniGrid 只在 `canvas.width !== size*dpr` 時才重設寬高。size=150、dpr=2 時寬度剛好等於預設的 300，設定被跳過，height 留在 150。畫格子與筆跡用的是 150 CSS px × dpr 2 = 300 px 的座標，塞進 150 px 高的 backing store，等於只顯示上半截再拉長兩倍。截圖裡只看得到一條橫向虛線（1/3 那條被拉到 2/3 的位置）、沒有下邊框，與推論一致
   - 修法：寬高都檢查，任一不符就重設

2. **改錯字神器退回舊版、按鈕失效 → 把 `new-design` 合併進 `main`**
   - 根因一：PR #8（一字千金）是從 `e719b71` 分出去，`new-design` 的 22 個 commit（Phase 7–15：學院風、115 上生字表、學期 radio、偏好記憶、印章收集簿、同音錯字）從未合進 `main`。部署 `main` 就是部署舊的改錯字神器
   - 根因二：舊 `main` 的 IndexedDB `DB_VERSION` 是 1，`new-design` 升到 2（多了 stamps、parentSettings 兩個 store）。瀏覽器已被 `rightwrite-00049` 升到版本 2，舊程式用版本 1 開同一個資料庫會丟 `VersionError`，profiles 讀不到、`createProfile` 失敗 → 「建立」沒反應；個人化開著卻沒有 active profile → 快速選擇與「開始練習！」一直停用。這就是「原本可以用的程式壞掉」的真正機制
   - conflict 只有兩個檔案：
     - `backend/main.py`：PR #8 把 `_recognize_with_vision_api`／`_recognize_with_gemini` 搬到 `recognition.py`，`new-design` 卻在原位置改良了這兩個函式。解法是把 `new-design` 的改良版（Vision 用 `document_text_detection`＋zh-Hant 提示＋取第一個中文字＋OpenCC s2tw；Gemini 加 `thinking_level` 參數＋繁體限定 prompt）搬進 `recognition.py`，`main.py` 只留 import。改錯字神器的兩段式辨識（low → 升級）與一字千金的 `recognize_character` 共用同一份實作
     - `frontend/index.html`：Google Fonts 同時載 LXGW WenKai TC（兩邊共用）、Zen Maru Gothic（改錯字神器學院風）、ZCOOL KuaiLe（portal 與一字千金）；保留楷體 `ARPLUKaiTW-yzqj.woff2` preload；`<title>` 預設「國語學習樂園」，改錯字神器的分頁標題改在 `main.tsx` 依路徑設定（Portal 與一字千金本來就在元件內自己設）
   - 其餘 44 個檔案自動合併，`comm` 比對兩邊自 `e719b71` 以來改過的檔案只有上述兩個重疊，沒有語意衝突的候選

### 發現與修正

- **`gcloud builds submit` 印出 ERROR 不等於 build 失敗**：訊息是「This tool can only stream logs if you are Viewer/Owner」，build 已在 Cloud Build 上繼續跑，用 `gcloud builds describe <id>` 查實際狀態即可（本次兩個 build 都是 SUCCESS）
- **本機 Playwright（Python）要的 Chromium 版本沒下載**：改用 `executable_path` 指到 `/Applications/Google Chrome.app`，跟 `frontend/capture.cjs` 的做法一致；`wait_until="networkidle"` 在這個 app 永遠等不到（有長連線），改 `"load"` 加固定等待
- **字型檔 content-type 不對**：`/fonts/ARPLUKaiTW-yzqj.woff2` 回 `text/plain`，`GET /{path}` 用 Python `mimetypes` 猜型別而 3.12 的表沒有 `.woff2`。瀏覽器靠 magic bytes 仍會載入，先記 TODO

### 測試結果

- 前端：`vitest` 80/80、`tsc -b`＋`vite build` 通過；後端：`pytest` 32/32（含 `test_yzqj.py` 整場流程）
- 真實瀏覽器 E2E（Chrome headless、dpr=2、本機 :8001 production build）：
  - 改錯字神器：⚙️ 開個人化 → ➕ 新增 → 填名字 → 建立 → profile 立刻成為 active、提示 banner 消失 → 快速選擇「期中考範圍」直接進練習（7 句、115 上生字）→ 重新載入後 profile 仍記得 → 自訂範圍「開始練習！」也能進練習；console 零錯誤
  - 一字千金：建立賽局 → 兩名學生加入 → 老師按開始 → 學生端經 WebSocket 送「才」三筆 → 老師端 mini-grid canvas backing store 300×300（修前 300×150）、九宮格四條虛線與下邊框齊全、筆跡完整落在格內
  - Portal `/` 標題「國語學習樂園」、連到 `/rightwrite` 與 `/yzqj`
- Build/部署：成功（Cloud Run `rightwrite-00053-szd`，asia-east1，取代 00051-628）；線上驗證：bundle hash `index-CxQTpEiL.js` 與本機合併後 build 相同；Chrome headless（dpr=2）在線上走完 開個人化 → 新增小朋友 → 建立 → 自訂範圍開始練習，console 零錯誤；首頁學期 radio 顯示「115上學期（預設）／114下學期」；一字千金建局 → 兩人加入 → 開始 → 學生經 wss 送筆跡 → 老師端 mini-grid backing store 300×300、九宮格完整

---


## Phase 17：一字千金——出題不重複、送出一次就好、18 秒、辨識逾時、成語題庫頁、潦草字不放水

**日期**：2026-10-03
**觸發**：用戶實際上課後回報六件事——（1）近幾局的題目會重複；（2）寫完字按「送出」要按兩次；（3）每題改 18 秒；（4）有時等手寫辨識等太久，要有上限，辨識不出來就算錯；（5）要一個成語資料庫清單頁，能看成語表也能新增題庫；（6）字寫太潦草有時會被判對，懷疑是只跟正確字比相似度，要拿可能寫錯的候選字一起比，排除故意潦草矇混的人

### 完成項目

1. **近幾輪不重複出題**（`backend/idioms_data.py pick_questions`、`backend/yzqj.py Game.pick_round_questions`、`backend/yzqj_store.py question_log`）
   - 原本每輪 `random.sample` 142 個成語抽 5 個，跨輪、跨賽局都可能撞題
   - 新增 SQLite `question_log`（賽局代碼、輪次、成語、時間）；每輪開始先讀最近 6 輪（30 個成語）當「盡量避開」清單，這一場已出過的成語當「絕對避開」清單；題庫不夠時才回頭用最舊的
   - 實測三場連開各 5 題共 15 題零重複；同一場「再來一輪」零重複

2. **送出要按兩次**（`frontend/src/yzqj/yzqj.css`、`PlayerView.tsx`、`components/GridCanvas.tsx`）
   - 用 Chrome 的滑鼠與 CDP 模擬觸控都重現不了：一次點擊就送出。所以是 iPad Safari 特有行為：`.yz-btn:hover` 沒包在 `@media (hover: hover)` 裡，iOS 會把第一下點擊拿去觸發 hover、第二下才是 click（Safari 的已知行為）
   - 修法：所有 hover 效果只給 `(hover: hover) and (pointer: fine)` 的裝置；按鈕加 `touch-action: manipulation`、關掉 tap highlight
   - 順手把送出流程改穩：原本把 `send()` 這個 side effect 塞在 `setState` 的 updater 裡，改成 ref 守門＋直接送；送出時剛好斷線會先留著，重連成功自動補送；畫面在伺服器確認前顯示「送出中…」而不是直接顯示「已送出」
   - `GridCanvas` 補 `onLostPointerCapture` 與 `setPointerCapture` 的 try/catch，避免某些觸控瀏覽器漏掉 pointerup 讓畫板卡在「畫到一半」
   - 沒有 iPad 可以親手驗，請用戶在 iPad 上確認；若還是要按兩次，下一步是把送出改成 `onPointerUp` 觸發

3. **每題 18 秒**：`YZQJ_QUESTION_SECONDS` 預設 20 → 18；首頁的「每題 N 秒」與題庫數改成讀 `/api/yzqj/meta`，不再寫死

4. **辨識逾時就算錯**（`backend/yzqj.py _grade_current`、`backend/recognition.py`）
   - 根因：線上只有 `GEMINI_API_KEY`，沒有 Vision 憑證；原本順序是 Vision → Gemini，Gemini 用預設深度思考（實測常 5～10 秒、偶爾更久），而且整段沒有任何 timeout
   - 新增 `YZQJ_RECOGNIZE_TIMEOUT`（預設 8 秒）：`asyncio.wait_for` 包住每位學生的辨識，超過就記成 `engine=timeout`、`timed_out=true`、答錯；學生端顯示「⏱ 辨識超過 8 秒，這題算答錯」，老師端顯示「✗ 辨識逾時」
   - Gemini 改用 thinking low（實測 1.5～2.5 秒）並設 HTTP deadline；發現 **Gemini API 的 deadline 最少 10 秒**（給 8 秒回 400），所以 HTTP 層取 max(10s, 設定值)，真正的上限由 asyncio 那層控制
   - 沒有對應金鑰的引擎直接跳過：本機沒憑證時 Vision 的 ADC 探測要等近 10 秒，會把逾時額度吃光，備援模式反而被判逾時（第一版測試就這樣炸）

5. **成語題庫頁**（`frontend/src/yzqj/IdiomsView.tsx`、`/yzqj/idioms`；`GET/POST/DELETE /api/yzqj/idioms`）
   - 清單：序號、成語（楷體）、「題目會長這樣」（錯字紅色波浪底線＋正確字）、解釋、來源徽章（內建／自訂）、搜尋
   - 新增表單：四字成語 → 點選要換掉的是第幾個字（四個格子即時顯示該字）→ 錯字 → 解釋；即時預覽題目長相；有設 `YZQJ_ADMIN_TOKEN` 時要輸入後台密碼
   - 自訂成語存 JSON（`YZQJ_IDIOMS_PATH`），寫檔用 tmp＋`os.replace` 避免寫到一半；`validate_item` 的檢查訊息直接給畫面（四個字、只能中文、不能重複、錯字不能等於正確字也不能已在成語裡）；內建成語不能刪
   - **線上持久化**：Cloud Run 檔案系統重啟就清空，所以建了 Cloud Storage bucket `rightwrite-data-teamfollowme`（asia-east1），`cloudbuild.yaml` 改 gen2 執行環境並把 bucket 掛到 `/data`，`YZQJ_IDIOMS_PATH=/data/custom_idioms.json`。SQLite 不適合放 Cloud Storage FUSE，成績庫維持本機磁碟
   - 自訂成語的字若不在楷體子集字型裡，CSS 會自動退到 LXGW WenKai TC；要用楷體就重跑字型子集腳本

6. **潦草字不放水**（`backend/recognition.py recognize_strict_with_gemini`／`decide_strict`、`idioms_data.distractors_for`、`vocab_data.get_similar_wrong`）
   - 原本一字千金只做自由辨識再跟正確字比，模型「覺得像」就過
   - 改成一次 Gemini 呼叫回 JSON 三欄：`char`（不給提示的自由辨識）、`closest`（在候選字裡最接近哪一個）、`clear`（筆畫是否完整可辨）。候選字＝正確字＋題目錯字＋其他成語在同一個字用過的錯字＋生字表 2974 個字的 `similar_wrong` 形近字（最多 5 個，順序打亂避免位置偏好）。三個都指向正確字才算對
   - 用 Hiragino Sans GB 合成 13 張學生端格式（白底黑字、無格線）的圖做對照：乾淨字、學童程度歪斜加粗、寫成錯字（嗚／步／勵／明）、重度潦草、半個字、亂塗。結果：
     - v1（嚴格措辭）× thinking low：10/13，乾淨字被誤殺 1、放水 2
     - v2（clear 定義放寬到「歪斜不工整沒關係，部件缺漏或只能猜才 false」）× low：**12/13，零誤殺，放水 1**，平均 1.9 秒 → 採用
     - v3（要模型先找候選字差異部件）× low：12/13 但平均 2.5 秒，沒有比 v2 好
     - thinking default：常超過 10 秒 deadline 直接 504，不可用
   - 唯一沒擋住的是「嗚」被讀成「鳴」（烏／鳥只差一橫，圖本身人眼清楚），自由辨識與候選比對都認成鳴。這是模型在這一組形近字的固有弱點，先記 TODO
   - 新增 `POST /api/yzqj/admin/recognize`，可以丟一張圖看判定細節（`recognized`、`closest`、`clear`、耗時），上線後用它驗線上行為

### 發現與修正

- **測試裡 `Game.start()` 會 `asyncio.create_task`**，同步測試沒有 event loop 會炸，把挑題拆成 `pick_round_questions()` 讓測試直接呼叫
- **`畫龍點睛` 本來就在內建清單**，第一版題庫 API 測試用它當自訂成語被判重複；改成從候選裡挑不在內建清單的
- **Playwright 的 `.yz-idiom-form input` 會選到隱藏的 radio**，要排除 `[type=radio]`
- **送出重現腳本的判準過時**：辨識變成瞬間完成後，伺服器一收到就進入公布答案，`.yz-monitor-card.submitted` 立刻變成 `.correct`；改成攔截 WebSocket 的 `submit` 訊息數（必須剛好 1）加老師端卡片任一已確認狀態

### 測試結果

- 後端：`pytest` 40/40（新增 `tests/test_yzqj_phase17.py` 8 項：軟／硬排除、跨賽局與同場不重複、辨識逾時 0.3 秒內算錯且不等慢引擎、`decide_strict` 三條件、候選字內容、題庫 API 的新增／驗證訊息／刪除／JSON 落檔、後台辨識端點）
- 前端：`vitest` 80/80；`tsc -b`＋`vite build` 通過
- 真實瀏覽器 E2E（Chrome headless、本機 :8002 production build）：滑鼠與 CDP 觸控各一次點擊 → 剛好 1 個 submit 訊息、老師端卡片立即確認；成語題庫頁 142 筆載入 → 新增「守望相助／住」預覽正確 → 清單 143 筆含自訂徽章 → 搜尋 → 重複新增顯示「已經在題庫裡了」→ 刪除；首頁秒數與題庫數來自 meta
- Gemini 實測（本機拿 Secret Manager 的金鑰直接呼叫）：見上面第 6 項的對照表
- Build/部署：成功（Cloud Run `rightwrite-00056-l4d`，asia-east1，取代 00053-szd；gen2＋Cloud Storage volume）；線上驗證：`/api/yzqj/meta` 回 18 秒／8 秒逾時／142 個成語；首頁顯示「每題 18 秒」與成語題庫連結；題庫頁在線上新增「守望相助」→ 清單 143 筆 → 刪除，`gs://rightwrite-data-teamfollowme/custom_idioms.json` 確實被寫入（gcsfuse 可寫）；`POST /api/yzqj/admin/recognize` 丟 9 張合成圖：8/9 符合預期（同樣只漏「嗚→鳴」），伺服器端耗時 1.1～3.1 秒、冷啟動第一題 6.1 秒，都在 8 秒內；Chrome 一次點擊送出 → 剛好 1 個 submit、老師端卡片立即確認

---


## Phase 18：管理介面登入、每日免費額度、bot 攔截、使用量儀錶板

**日期**：2026-10-05
**觸發**：用戶要求——（1）成語題庫與成績後台不可以公開，要一個管理 URI，帳號 matt.jiang@gmail.com、密碼動態產生；（2）防機器人，並對每個進線的 session 控制次數：改錯字每天最多辨識 60 字、一字千金同一個用戶最多 50 字，超過顯示「今日使用已經達到免費額度的上限」；（3）管理介面要能看每天的使用量與辨識次數統計；（4）管理介面四個功能：成語題庫、成績後台、生字庫、使用次數分佈儀錶板

### 完成項目

1. **管理介面 `/admin`**（`frontend/src/admin/`：`AdminApp.tsx`、`UsageView.tsx`、`VocabView.tsx`、`admin.css`、`api.ts`）
   - 四個分頁：使用量儀錶板、成語題庫（搬過來的 `yzqj/IdiomsView`）、成績後台（搬過來的 `yzqj/AdminView`）、生字庫（新）
   - 舊網址 `/yzqj/admin`、`/yzqj/idioms` 轉到 `/admin/...`；一字千金首頁的後台連結拿掉
   - 生字庫：挑課本 → 每課生字 → 點一個字看常見錯字與例詞，可搜尋；資料來自新的 `GET /api/admin/vocab`
   - 儀錶板：今天 5 張數字卡、最近 7／30／90 天的 SVG 長條圖（手刻，不用 recharts）、每天的表、今天用量最高的 session

2. **登入**（`backend/auth.py`）
   - `POST /api/admin/login`：帳號 `ADMIN_EMAIL`、密碼 `ADMIN_PASSWORD`，成功發 HMAC 簽章的 HttpOnly cookie `rw_admin`，12 小時；`/logout`、`/me`
   - 所有管理端點用 `Depends(auth.require_admin)`：cookie 或 header `X-Admin-Token` 帶管理密碼（給腳本與測試用）；**沒設 `ADMIN_PASSWORD` 時一律 401**，忘了設密碼不會把後台開給大眾
   - 同一個 IP 十分鐘內密碼錯 8 次就暫停登入
   - 密碼用 `secrets` 產生 18 碼，存 Secret Manager `rightwrite-admin-password`；session 簽章用另一把 `rightwrite-session-secret`；`cloudbuild.yaml` 以 `--set-secrets` 注入，compute SA 已授權 accessor
   - 原本的 `YZQJ_ADMIN_TOKEN` 機制移除，`list_idioms` 也改成管理員才看得到

3. **防濫用與每日額度**（`backend/usage.py`）
   - 瀏覽器 session：簽章的 cookie `rw_sid`，會花錢的端點（`/api/recognize`、一字千金建局／加入／評分）一定要有；沒有就當場發，但同一個 IP 一天最多 `SESSION_CREATE_LIMIT_PER_IP`（100）個，擋狂換 cookie 的腳本
   - bot：User-Agent 含 bot、crawl、spider、curl、wget、python-requests、python-urllib、httpx、scrapy、HeadlessChrome 等直接 403，並計入統計
   - 額度：改錯字 `RW_DAILY_LIMIT`=60、一字千金 `YZ_DAILY_LIMIT`=50，以台北時間計日。改錯字超過回 429；一字千金加入時額度已用完回 429，評分時用完則該題 `engine=quota`、算錯，學生端與老師端都顯示訊息
   - 統計存 `USAGE_DIR/<日期>.json`（tmp＋replace），背景 thread 每 5 秒寫回、關機再寫一次；線上 `USAGE_DIR=/data/usage` 在 Cloud Storage volume，實例重啟不歸零
   - 前端：`recognizeHandwriting` 遇 429／403 丟 `QuotaError`；`ArticlePractice` 原本把辨識失敗當作答對，現在額度用完改成「不給分也不扣分」並顯示紅字；`ResultView` 的重寫驗證也顯示訊息

### 發現與修正

- **辨識失敗被當作答對**：`ArticlePractice` 的 `.catch` 原本「Fallback: treat as correct」，額度一上線等於全部答對；改成只有非額度錯誤才走原本的寬鬆處理
- **headless Chrome 的 UA 含 HeadlessChrome，被自己的 bot 名單擋掉**：E2E 腳本改用一般 Chrome 的 UA；名單保留，因為那是真實的爬蟲特徵
- **Playwright 的 `page.request` 沿用 context 的 UA 與 cookie**：拿來打 429 流程剛好，同一個瀏覽器 session 連打到額度用完

### 測試結果

- 後端：`pytest` 49/49（新增 `tests/test_admin_quota.py` 8 項：登入流程與登出、錯 8 次鎖定、沒設密碼全擋、改錯字額度 2 次後 429、bot UA 403、同 IP session 上限、一字千金加入被擋與評分扣額度、統計端點與落檔重載）
- 前端：`vitest` 80/80；`tsc -b`＋`vite build` 通過
- 真實瀏覽器 E2E（本機 :8003，RW_DAILY_LIMIT=3）：公開頁沒有後台連結、舊網址轉向、沒登入 401、密碼錯誤訊息、登入後四個分頁都載入（生字庫 12 課、點字看錯字）、同一瀏覽器辨識 3 次 200 第 4 次 429 且訊息正確、儀錶板數字卡對得上、登出後 401、python-urllib 直接打 API 403
- Build/部署：成功（Cloud Run `rightwrite-00059-2wf`，asia-east1，取代 00056-l4d）；線上驗證：revision 的 env 與三把 secret（GEMINI、ADMIN_PASSWORD、ADMIN_SESSION_SECRET）掛對；Chrome（一般 UA）在線上走完：一字千金首頁無後台連結、舊網址轉向 /admin、未登入四個 API 皆 401、密碼錯誤訊息、登入後四個分頁載入、同一瀏覽器辨識 60 次 200 第 61 次 429 且訊息正確、儀錶板今天改錯字 60／額度擋下 2、登出後 401、python-urllib 直打 403；`gs://rightwrite-data-teamfollowme/usage/2026-10-05.json` 已寫入（rw 60、quota_hits 2、1 個 session）

---


## Phase 19：管理網址改成 /backstage-admin，並限制只有 114.32.41.156 能存取

**日期**：2026-10-05
**觸發**：用戶要求管理網址不要用 `/admin` 這種一猜就中的名字，改成 `/backstage-admin`，同時只允許 IP 114.32.41.156 存取

### 完成項目

1. **網址**：前端路由、分頁路徑、舊網址轉向全部改成 `/backstage-admin/...`；API 路徑不變（它們本來就要登入）
2. **IP 名單**（`backend/auth.py`）：`ADMIN_ALLOWED_IPS` 逗號分隔；`require_admin` 先查 IP，登入、`/me`、所有管理 API 與 `/backstage-admin*` 頁面對名單外的 IP 一律回 404，讓管理介面對外看起來不存在。名單空的不限制（本機與測試）
3. **客戶端 IP 要取對**：Cloud Run 會把真實 IP「附加」在 `X-Forwarded-For` 最後面，客戶端自己塞的假 IP 排在前面；原本的 `client_ip` 取第一個，名單會被一個 header 騙過。改成有 `K_SERVICE` 時取最後一個，本機取第一個；`usage.client_ip` 與 `yzqj.client_ip` 同一規則。加 `GET /api/ip` 回看伺服器認定的 IP，方便換網路時確認
4. `cloudbuild.yaml` 加 `ADMIN_ALLOWED_IPS=114.32.41.156`

### 發現與修正

- **IP 名單如果取 X-Forwarded-For 的第一個，等於沒有名單**：任何人加一個 header 就能冒充。測試 `test_cloud_run_takes_last_forwarded_ip` 固定這個行為：`114.32.41.156, 198.51.100.9` 在 Cloud Run 規則下認定為 198.51.100.9

### 測試結果

- 後端：`pytest` 51/51（新增名單擋下／放行、名單空不限制、Cloud Run 取最後一個 IP 三項）
- 前端：`tsc -b`＋`vite build` 通過
- 本機 E2E（:8004，`ADMIN_ALLOWED_IPS=127.0.0.1`）：名單內 IP 整套管理流程 ALL OK（登入、四分頁、3 次後 429、登出）；用 `X-Forwarded-For: 1.2.3.4` 冒充名單外 IP，`/backstage-admin`、`/backstage-admin/usage`、`/api/admin/me`、帶密碼的 `/api/yzqj/idioms` 與 `/api/admin/usage` 全部 404，`/`、`/rightwrite`、`/yzqj`、`/api/yzqj/meta` 仍 200
- Build/部署：成功（Cloud Run `rightwrite-00062-lr4`，取代 00059-2wf）；線上驗證：從 114.32.41.156（Matt 透過 VPN 連公司網路的固定 IP）：`/api/ip` 回 114.32.41.156，帶假 header `X-Forwarded-For: 1.2.3.4` 時 Cloud Run 把真實 IP 附加在後（`1.2.3.4,114.32.41.156`）且伺服器仍認定 114.32.41.156；`/backstage-admin` 200、`/api/admin/me` 未登入 401、舊網址 `/yzqj/idioms` 轉到 `/backstage-admin/idioms`、登入後四個分頁載入（成語 142 筆、生字庫 12 課）、登出後回登入頁；名單外 IP 用 Cloud Build 工作機探測（build `da0b52e7`）：`/backstage-admin`、`/api/admin/me`、`/api/yzqj/idioms` 皆 404，`/` 與 `/yzqj` 200

---

## Phase 20：首頁入口改成上下兩張插畫橫幅

**日期**：2026-10-14
**觸發**：用戶提供一張插畫（`doc/Adventure Learning Banners_ Find and Write.png`，上半改錯字神器、下半一字千金），要取代首頁原本左右並排、用幾何圖形裝飾的兩張卡片，入口改成上下排列

### 完成項目

1. **裁圖 script**（`scripts/build_portal_banners.py`）：自動找出原圖中間整列都是白色的分隔帶，上半存成改錯字神器、下半存成一字千金，兩張裁成一樣高（1672×459），各輸出 1672 與 836 寬的 WebP（約 100 KB／40 KB）給 `srcset`。換新原圖後重跑即可
2. **首頁**（`frontend/src/portal/`）：標題、說明、標籤、進入按鈕都已畫在圖裡，所以整張橫幅就是一個 `<a>`，`alt` 寫應用名稱與「單人練習／多人競賽」。hover 時橫幅浮起、外圍出現跟圖中進入按鈕同色的光暈，並有一道光從左掃到右；`prefers-reduced-motion` 時關掉。舊卡片的 CSS 與兩個 SVG 圖示移除
3. **窄螢幕**：640px 以下圖裡的說明字只剩約 6px 看不清楚，改在圖下方用文字顯示說明；寬螢幕這段文字只給螢幕閱讀器
4. **靜態檔 Content-Type**（`backend/main.py` 的 `register_static_mime_types()`、`backend/tests/test_static_mime.py`）：見下方「發現與修正」
5. **文件**：`CLAUDE.md` 補上重新產生橫幅的指令與設計說明；原圖 `doc/Adventure Learning Banners_ Find and Write.png` 一起 commit，裁圖 script 要讀它

### 對其他模組的影響

- `register_static_mime_types()` 作用在所有靜態檔：一字千金的書法字型 `.woff2` 也從 `text/plain` 改成 `font/woff2`
- 改錯字神器、一字千金、管理介面都沒有改動；首頁的標題區（書本圖示、「國語學習樂園」）維持原樣

### 發現與修正

- **線上的 .webp 被當成 `text/plain` 送出**
  - 現象：線上四張橫幅的 `Content-Type` 是 `text/plain; charset=utf-8`，本機是 `image/webp`；Chrome 會自己判斷圖片格式，所以畫面看起來正常
  - 原因：Cloud Run 的 `python:3.12-slim` 容器沒有 `/etc/mime.types`，Python 3.12 內建對照表不認得 `.webp` 與 `.woff2`，StaticFiles／FileResponse 退回 `text/plain`；macOS 有系統的 mime.types，所以本機看不出來
  - 修正：`main.py` 啟動時註冊這兩個副檔名；測試用只有內建對照表的 `mimetypes.MimeTypes()` 模擬容器狀況
  - 教訓：新增一種靜態檔副檔名時，部署後用 `curl -sI` 看線上回應的 `Content-Type`，不要只看本機。Phase 16 其實已記下 `.woff2` 的同一個問題，但一直沒處理
- **push 到 main 就會自動部署**
  - 現象：手動 `gcloud builds submit` 之後 revision 從 00065 跳到 00067，下一次又跳到 00070，同一個 commit 部署了好幾次
  - 原因：GitHub 上有 Cloud Build trigger（`rmgpgab-rightwrite-asia-east1-...`），push 到 `main` 就用 Dockerfile 建 image 並 `gcloud run services update --image`，只換 image、保留環境變數與 bucket 掛載
  - 修正：只改程式時 push 後等 revision 換新即可，不再手動 submit
  - 教訓：手動 `gcloud builds submit` 只在改了 `cloudbuild.yaml` 的部署設定（環境變數、記憶體、掛載）時才需要

### 測試結果

- 後端：`pytest` 53/53（新增 `.webp`／`.woff2` Content-Type 一項）
- 前端：`tsc -b`＋`vite build` 通過；`src/portal` lint 無錯誤（其他既有檔案的 6 個 lint 錯誤與這次無關）
- 本機 E2E（vite :5180、production build 用 backend :8001）：1280／768／390 寬截圖正常；hover 光暈與光澤正常；點上方橫幅進 `/rightwrite`、點下方進 `/yzqj`
- 部署：Cloud Run `rightwrite-00070-s5z`（100% 流量，取代 00065-b9r）；線上驗證：四個 WebP 回 `image/webp`、書法字型回 `font/woff2`；1280 寬載入 1672 版、390 寬（DPR 2）載入 836 版；兩張橫幅點擊分別進到改錯字神器與一字千金

---

## Phase 21：收錄教育部《成語典》主條成語，出題分「一般常用」與「進階」

**日期**：2026-10-14
**觸發**：用戶提供教育部《成語典》資料檔（`doc/dict_idioms_2020_20260929.xlsx`），要把 V 欄「主條成語」收進成語庫，並評估哪些適合小學生、哪些比較難，介面上可以選「進階」或「一般常用」

### 完成項目

1. **成語庫擴充**：《成語典》主條成語 1,664 個，其中四個字的 1,642 個收進來（遊戲畫面是四格，22 個非四字的如「小巫見大巫」不收），加上原本就有、但不是主條的 38 個（莫名其妙、狼吞虎嚥等），共 1,680 個。內建成語從 `backend/idioms_data.py` 的 Python 清單改成 `backend/idiom_bank.json`（一筆一行），由 `scripts/build_idiom_bank.py` 從 `doc/dict_idioms_2020_20260929.xlsx`＋難度與錯字標註產生；後面的標註檔可以只蓋過部分欄位，方便用小的修正檔改錯字
2. **難度判斷**：分 8 批交給 AI 判斷，參考兩個客觀訊號：成語是否出現在專案的國小課本資料（175 個）、字是否在國小課本生字裡。結果一般常用 1,052、進階 619、不出題 9（血流漂杵、殺人如麻、殺人越貨、水性楊花、坐懷不亂、拈花惹草、金屋藏嬌、尋花問柳、酒池肉林）。出現在國小課本的成語一律算一般常用
3. **錯字**：優先用《成語典》「形音辨誤」明寫「不可／不宜寫作」的字（208 個成語有這項說明）；其次是同音而且字形相近的字。替換後如果是《成語典》收錄的寫法（主條、非主條、參考詞語）就不能當錯字，除非形音辨誤明寫不宜（例如「按步就班」「大廷廣眾」仍可當錯字）
4. **解釋**：照錄《成語典》「用法說明-語義說明」的第一個義項；原本就有的 142 個沿用自己寫的白話解釋
5. **授權**：教育部國語辭典公眾授權網載明《成語典》採「創用CC 姓名標示-禁止改作 3.0 臺灣」，可重製散布但要標出處、不能改原文。出處標在一字千金首頁頁尾與成語題庫頁
6. **老師選難度**（`frontend/src/yzqj/HostView.tsx`、新增 `frontend/src/yzqj/components/LevelPicker.tsx`、`backend/yzqj.py` 的 `Game.start`／`pick_round_questions`）：大廳與「再來一輪」前各有「一般常用／進階」選項，`start` 訊息帶 `level`，出題只從該難度挑；不夠一輪時用另一個難度補，不出題的永遠不出。狀態列顯示這一輪的難度
7. **管理介面成語題庫**（`frontend/src/yzqj/IdiomsView.tsx`、`backend/idioms_data.py` 的 `set_level`）：依難度篩選、逐筆調整難度（含不出題）、新增自訂成語時選難度。調整存在 `/data/idiom_levels.json`，跟預設值相同時自動拿掉；重新產生 `idiom_bank.json` 不會蓋掉
8. **書法字型拆成兩檔**（`scripts/build_calligraphy_font.py` 產生 `frontend/public/fonts/ARPLUKaiTW-yzqj.woff2`、`ARPLUKaiTW-yzqj-ext.woff2` 與 `frontend/src/yzqj/calligraphy-font.css`）：一般常用成語＋介面文字 1,653 字（1.1MB）與其餘 574 字（420KB），用 `unicode-range` 讓瀏覽器只在需要時下載補充檔。`frontend/index.html` 的全域 preload 拿掉，改由 `frontend/src/main.tsx` 只在一字千金加上
9. **出處標示**：`frontend/src/yzqj/Landing.tsx` 頁尾、成語題庫頁說明文字
10. **API 變更**（`backend/yzqj.py`）
    - 新增 `PUT /api/yzqj/idioms/{idiom}/level`（管理員）：body `{level}`，可設 common／advanced／hidden；找不到成語 404、難度不合法 422
    - `GET /api/yzqj/meta`：`idiom_count` 改成只算可出題的（一般常用＋進階），新增 `level_counts`
    - `GET /api/yzqj/idioms`：每筆多 `level`、`meaning_source`（moe／curated／custom），回應多 `level_counts`
    - `POST /api/yzqj/idioms`：多收 `level`（預設 common）
    - WebSocket 老師訊息 `{type:"start", level}`；snapshot 多 `level`
11. **測試**：新增 `backend/tests/test_yzqj_levels.py`；`backend/tests/test_yzqj_phase17.py` 改成不依賴題庫大小（原本假設只有 142 個成語），新增自訂成語的範例改用「認真讀書」這類一定不是成語的四字詞

### 對其他模組的影響

- **首頁**：背景飄浮的裝飾字從書法字型改成霞鶩文楷（`frontend/src/portal/portal.css`），首頁與改錯字神器不再下載書法字型
- **一字千金的書法字型**：學生端第一次下載量從 307KB 變成 1.1MB（只在一字千金頁面）
- **手寫辨識的候選錯字**（`idioms_data.distractors_for`）：會加入其他成語在同一個正確字上用過的錯字。題庫變大後，每個正確字最多對應 3 種題庫錯字，候選上限是 5 個，生字表的形近字不會被擠掉
- **出題避重**：`question_log` 的邏輯不變；題庫從 142 個變成每個難度數百個，跨賽局撞題的機會大幅降低

### 發現與修正

- **原本人工挑的錯字有 4 個其實是《成語典》收錄的寫法**
  - 現象：走投無路→「頭」、言不由衷→「中」、異口同聲→「一」、鋌而走險→「挺」，替換後的寫法都列在《成語典》的非主條或參考詞語裡（例如「頭，通『投』」）
  - 原因：當初人工挑錯字時只憑「學生常寫錯」，沒有對照辭典收錄的寫法
  - 修正：換成走投無「露」、言不由「哀」（形音辨誤明寫）、「意」口同聲、鋌而走「臉」；`build_idiom_bank.py` 對所有成語（包含人工挑的）都檢查「替換後不能是收錄寫法」，形音辨誤明寫「不可／不宜寫作」的字例外
  - 教訓：錯字要對照權威辭典的收錄寫法，否則家長一查辭典就會發現題目把對的當成錯的
- **國小生字表有缺口**
  - 現象：subagent 回報「一」到「十」、「犬」「漏」「扣」被列成超出國小生字
  - 原因：`backend/vocab_all.json` 只有 114 下學期一到六年級與 115 上學期一年級，其他學期教的字都不在裡面
  - 修正：判斷難字改用「課本資料裡出現過的所有字」（含課文例詞例句，3,786 字）；subagent 判斷難度時不把這些基本字當難字
  - 教訓：用資料當判斷依據前，先抽查涵蓋範圍，不要只看總數
- **首頁會下載 1.5MB 書法字型**
  - 現象：本機 E2E 發現首頁把兩個字型檔都下載了
  - 原因：首頁背景的 8 個飄浮裝飾字指定書法字型；以前只有一個 307KB 的檔，拆檔後這幾個字分散在兩個檔
  - 修正：裝飾字改用首頁本來就載入的霞鶩文楷；`index.html` 的全域 preload 拿掉，只在一字千金由 `main.tsx` 加上
  - 教訓：書法字型只給一字千金用，已寫進 `CLAUDE.md`
- **出題的補位邏輯會漏掉選定難度的成語**
  - 現象：測試 `test_hidden_never_picked_even_when_pool_is_short` 失敗，一般常用只剩 3 個時，有時只抽到 2 個
  - 原因：原本把兩個難度合成一個池子隨機抽
  - 修正：先抽選定難度，不夠才用另一個難度補（`_sample` 拆出來重用）
  - 教訓：補位要分優先順序，「混在一起抽」不等於「不夠才補」
- **教育部資料互相矛盾**
  - 現象：大庭廣眾、偃旗息鼓、言簡意賅、殺身成仁、既往不咎的形音辨誤寫「不可／不宜寫作某字」，但同一個寫法又列在參考詞語；subagent 依「不能是收錄寫法」的規則避開了教育部指定的錯字
  - 修正：形音辨誤明寫的字優先，用修正檔補回；比對規則也從「不可寫作」放寬到「不可／不宜＋寫作／寫成／作」
  - 教訓：同一份資料的兩個欄位可能衝突，規則要先決定哪個欄位優先

### 字型與難字檢查

- 書法字型沒有缺字：題庫用到的 2,226 個字（成語＋錯字）全部有字形。《成語典》資料本身有 4 處特殊字（杞人憂天的形音辨誤寫「不可寫作『□』」，懷才不遇、一無所有、枯木逢春的釋義有擴充 A 區字），都不在遊戲用到的欄位
- 一般常用裡，學生要手寫的答案字沒出現在國小課本資料的有 25 個成語（例如功虧一簣的「簣」、揠苗助長的「揠」）；錯字與正確字只差一筆的有 19 題（例如未／末、己／已、穎／潁），手寫辨識比較容易判錯。清單交給 Matt 決定要不要改成進階

### 測試結果

- 後端：`pytest` 60/60（新增 `test_yzqj_levels.py` 7 項：題庫格式、只從選定難度出題、不出題永遠不出、難度調整存檔與還原、難度 API、`/meta` 數量、老師選進階開局）
- 前端：`tsc -b`＋`vite build` 通過；改到的檔案 lint 無錯誤
- 本機 E2E（:8001）：大廳顯示兩個難度與數量、選進階開局後題目都是進階、管理介面篩選與改難度再改回、首頁與改錯字神器不下載書法字型、一字千金只下載一般常用檔
- 部署：push 到 main 自動部署 Cloud Run `rightwrite-00072-hkn`；線上驗證：`/api/yzqj/meta` 回一般常用 1,052、進階 619；兩個字型檔回 `font/woff2`；同一支 E2E 對線上跑（唯讀，不改難度）：選進階開局第一題「差強人意」是進階、管理介面數量正確、頁面無錯誤。線上留下一場測試賽局（代碼 NFW，學生「測試小明」）

---


## Phase 22：新增「成語數獨」（/cysd），三個年段各 12 關，先審選題與畫面

**日期**：2026-12-10
**觸發**：Matt 把自己開發的成語數獨範本（`~/labs/NTTU-2026-3D-Game/game/index.html`，國立臺東大學文學院教材）加進工作目錄，要依一二、三四、五六年級挑選適合的成語、分組，當作出題範圍，做一個兒童版的成語數獨放進 RightWrite。這一輪不產生朗讀音檔；選題和畫面都確認以後，再產生其他情境圖和成語解釋的音檔

### 完成項目

1. **玩法沿用範本**：每一關有一個主角成語（遊戲開始時四格都是空的）和兩個交叉成語，彼此共用一格。交叉成語裡不和別的成語共用的格子，會先填好一部分的字：入門難度先填 2 個字，進階和挑戰難度各填 1 個字；挑戰難度還會在盤面下方讓小朋友挑字的「字盤」裡多放 2 個用不到的字。這三種是成語數獨每一關固定的難度（寫在 `cysd_selection.json`），和 Phase 21 一字千金的「一般常用／進階」無關。小朋友填滿一個成語，遊戲馬上判斷對錯，答對就打開答案卡
2. **選題方法**（結果見 `docs/cysd-idioms.md`）
   - 每個成語只歸一個年段，三個年段各 12 關、每關 3 個成語，共 108 個，全部是教育部《成語典》的四字主條成語
   - 用 `backend/vocab_all.json`（三家版本一～六年級生字）算出每個成語的四個字「最晚幾年級才全部教到」。一二年級是硬性上限：四個字都要在二年級以前教過；三到六年級的字都要在國小生字表裡
   - 字的年級只是上限，年段主要看意思好不好懂：一二年級選數字、手腳動作、心情、熱鬧場面、自然景色這類看得到的成語；三四年級的主角是寓言故事（守株待兔、畫蛇添足、狐假虎威……）；五六年級的主角是歷史故事（聞雞起舞、完璧歸趙、三顧茅廬、破釜沉舟……）
   - 先算交叉關係再挑關卡：寫一支搜尋程式，替每個主角找出同年段裡能交叉、排版合法的成語組合，再人工挑；內容不適合國小的成語（例如兔死狗烹、借刀殺人、同床異夢）先排除
   - 交叉格兩個成語的讀音要相同（字盤上的注音才會對）；用《成語典》注音欄找出「這裡念的不是這個字在《成語典》最常見的讀音」的字，在審閱表標成「讀音要確認」，之後配音要特別聽。最後選進來的有 4 個：排山倒海（倒念ㄉㄠˇ）、少見多怪（少念ㄕㄠˇ）、車水馬龍（車念ㄔㄜ）、塞翁失馬（塞念ㄙㄞˋ）
3. **建置程式**（新增 `scripts/build_cysd.py`、`scripts/cysd_selection.json`、`scripts/cysd_media.json`）：讀《成語典》Excel 與 `cysd_selection.json`，排出交叉位置（規則和範本的 `build_layout` 相同，另加讀音檢查、盤面不超過 6×6），檢查成語不重複、字的年級、主角成語有沒有故事，產生 `frontend/public/cysd/levels.json`（140KB，執行期才下載，不打包進首頁的 JavaScript）與審閱表 `docs/cysd-idioms.md`
4. **兒童版文字**：108 個成語都另外寫了給小朋友的白話解釋（遊戲裡當線索，成語本身遮成○○○○）和生活例句，25 個有典故的主角成語寫了白話故事。《成語典》是「禁止改作」授權，原文另外放在答案卡的「教育部《成語典》怎麼說」裡原樣顯示，並連到該成語在《成語典》網站的頁面。朗讀稿由程式組成（成語 → 意思 → 故事 → 例句），答案卡的「朗讀稿」可以先審
5. **前端**（新增 `frontend/src/cysd/`，`frontend/src/main.tsx` 加 `/cysd` 路由）
   - `engine.ts`：盤面邏輯寫成不碰 DOM 的 reducer，狀態整包不可變（React StrictMode 會呼叫 reducer 兩次）
   - `CysdApp.tsx`：年段切換、關卡列、進度存在 localStorage（`cysd-v1`）；網址 `?band=mid&level=3` 可以直接打開某一關
   - `Game.tsx`、`RevealCard.tsx`：盤面、字盤、線索、答案卡（情境圖、四個字和注音、意思、故事、例句、《成語典》原文、朗讀稿）。沒有情境圖時顯示成語文字和「情境圖製作中」；沒有朗讀音檔時不顯示朗讀按鈕
   - `Zhuyin.tsx`：注音在字的右邊由上往下排，二三四聲在注音右邊、靠近最後一個符號的右上方，輕聲在上。用一般的 flex 欄位，不用 ruby，也不用絕對定位（iOS 會裁掉）。一二年級預設開注音，三到六年級預設關，每個年段各自記住
   - 視覺沿用墨韻硃砂：赭金＝主角成語、青黛＝選取與玩家填的字、竹綠＝答對、硃砂＝錯誤與印章；格子是米字格。沒有用範本的配色與 Noto Sans TC
   - 範本的「設定」「Gemini API key」「瀏覽器內即時產生素材」都拿掉：小朋友用的頁面不該要求輸入金鑰
6. **暫用的情境圖**：108 個成語裡有 19 個在範本已經有情境圖（守株待兔、狐假虎威、畫龍點睛、破釜沉舟等），複製到 `frontend/public/cysd/media/<《成語典》編號>.jpg`，重新壓縮成寬 960px（共 3.4MB）。這些是範本的大學版畫風，`scripts/cysd_media.json` 標了「暫用」，之後產生兒童版素材時再決定沿用或重畫。素材檔名用《成語典》編號而不是關卡位置，之後換關卡順序或換成語，素材不會對錯

### 對其他模組的影響

- **路由**：`main.tsx` 多一個 `cysd` 應用；首頁還沒有加入口。首頁的兩個入口是畫好文字的插畫橫幅，第三張橫幅屬於之後才產生的圖，先用網址 `/cysd` 進入
- **Docker image**：多 19 張情境圖與 levels.json，約 3.5MB
- **後端**：沒有改。`/cysd/levels.json`、`/cysd/media/*` 由既有的靜態檔路由送出（`.json`、`.jpg` 的 Content-Type 本來就對）

### 發現與修正

- **故事型主角在年段清單裡找不到交叉對象**
  - 現象：三四、五六年級先列的候選成語，故事型主角（守株待兔、破釜沉舟等）大多和同年段其他候選沒有共用字，搜尋程式排不出關卡
  - 原因：先挑「適合的成語」再找交叉，候選清單太小；交叉需要共用一個字而且排版合法，條件比想像中嚴
  - 修正：主角從年段清單挑，交叉成語可以從一字千金題庫標為「一般常用」、字在該年段範圍內的主條成語裡找，再人工排除不適合的
  - 教訓：這類遊戲的選題，要先算交叉關係再挑，不能先定清單
- **「對牛彈琴」放不進主角**：沒有任何兩個一二年級成語能同時和它交叉，整個一二年級的搜尋因此無解。改成「九牛一毛」的交叉成語
- **出類拔萃、一絲不苟有國中才教的字**（萃、苟），換成大公無私、自命不凡與不恥下問。杞人憂天、毛遂自薦、完璧歸趙的罕見字是國名、人名或寶玉名，故事是五六年級的經典題材，在 `cysd_selection.json` 用 `rare_chars_ok` 寫明理由後保留
- **單一符號音節的聲調跑到符號上方**
  - 現象：截圖放大後，「ㄧˋ」「ㄓˊ」的聲調畫在符號上面，不在右邊
  - 原因：聲調字形畫在字框上半部，CSS 又把聲調的字框往上抬了 0.4em；兩個以上符號時剛好落在最後一個符號旁邊，只有一個符號時就超出去
  - 修正：改成只抬 0.12em（`cysd.css` 的 `.cz-zy-tone`），一個、兩個、三個符號的聲調都在最後一個符號的右上方
- **主角成語的格子被選取時看不出是金色**：選取的藍色和金色混成灰褐色。改成保持金色、加藍色內框。但同一條 CSS 規則也讓交叉格在主角成語答對後仍顯示金色，沒有變成代表答對的竹綠；在選擇器加上 `:not(.done)` 後，答對的格子會顯示竹綠
- **手機上答案卡的四個字斷成兩行**、**桌機關卡列只放得下 11 關**：手機縮小答案卡字級並禁止換行；寬螢幕 12 關排成一列
- **已解開的關卡按「換一個盤面」不會重新出題**
  - 現象：通關後按「換一個盤面」或「換一個盤面再玩」，盤面還是填好的答案，沒有空格
  - 原因：`CysdApp.tsx` 把「這一關已經解開」傳給 `Game`，`Game` 重新開始時就直接擺出答案。範本的 `loadLevel(index, { replay: true })` 會略過這個判斷，移植成 React 時漏掉了
  - 修正：`CysdApp.tsx` 記住「正在重玩哪一關」，重玩時不擺答案；換關或換年段時清掉。Playwright 驗證：通關後按「換一個盤面再玩」出現 6 個空格；重玩到一半重新整理頁面，會回到已解開的樣子
  - 教訓：移植別人的程式時，要逐一核對每個函式的參數（這次是 `replay`），參數背後通常是一個容易漏掉的情境

### 測試結果

- 建置程式：`python scripts/build_cysd.py` 通過所有檢查（108 個成語不重複、交叉讀音相同、字的年級、主角都有故事、挑戰關干擾字足夠）
- 前端：`tsc -b`＋`vite build` 通過；`src/cysd` 的 lint 無錯誤；新增 `src/cysd/__tests__/engine.test.ts`（9 項：交叉格屬於兩個成語、出題規則、同一種子同一題、照順序填到通關、填錯回報與檢查、填一格換掉錯字並計次、不改舊狀態、切換橫直、已解開的關卡）與 `zhuyin.test.ts`（3 項：聲調拆解）
- 本機 E2E（:8001，Playwright＋Mac Chrome）：三個年段在手機寬 360px、iPad 820px、桌機 1280px 各截「未作答、答對一個、通關」，瀏覽器 console 沒有錯誤
- 既有問題（不是這次造成的）：整包 `vitest run` 有 22 個測試失敗，都在個人化與儲存模組，錯誤是 `localStorage.clear` 讀不到；本機 Node 是 v26，推測是 Node 內建的 `localStorage` 蓋掉了 jsdom 的版本。整包 lint 的 6 個錯誤就是 TODO 裡記的既有 lint 債

---

## Phase 23：成語數獨擴大到 1,612 個成語，新增「全區」，素材改用程式產生

**日期**：2026-12-11
**觸發**：Matt 看完 Phase 22 的 108 個成語，覺得太少，要擴大選題；另外新增「全區」（跨年齡、大人也能玩），只排除仇恨、情色、詆毀的成語。Matt 決定：情境圖先做國小三個年段（規模約 800 張），朗讀把全區的成語一次做完（12/31 前價格較低）；全部成語都寫白話解釋和例句

### 完成項目

1. **分類**（新增 `scripts/cysd_classification.json`）：《成語典》1,642 個四字主條成語扣掉手挑的 108 個，分 8 批交給子代理標三個標籤：小朋友幾年級聽一兩句白話就懂（age 1～7）、常見程度（familiar 1～3）、是否屬於仇恨／情色／詆毀（附理由）。拿不準的標「待確認」，先不排除
2. **年段規則**（`scripts/build_cysd.py` 的 `band_of`）：一二年級 age ≤ 3 且字都在二年級以前教過；三四年級 age ≤ 4；五六年級 age ≤ 6 且很常見；國小年段都要 familiar ≥ 2，其他成語只放全區。門檻是試算幾組後選的，國小三個年段合計約 880 個，最接近規模 B
3. **自動分組關卡**（`partition`）：每個成語只用一次，一關 3 個（排不進的試著當第 4 個），先排交叉對象最少的成語。每個國小年段最前面保留 Phase 22 手挑的 12 關。結果：一二年級 27 關／86 個、三四年級 134 關／413 個、五六年級 102 關／315 個、全區 513 關／1,612 個；排不進關卡的成語列在 `docs/cysd-idioms.md`
4. **白話文字**（新增 `scripts/cysd_texts.json`）：分 10 批交給子代理，依讀者年級寫白話解釋、例句，國小年段另寫情境圖的畫面描述（手挑的 108 個也補了畫面描述）。合併時用程式檢查：欄位齊全、解釋不含成語本身、例句含成語、字數上限、大陸用語，以及解釋和《成語典》義項不能有連續 6 個字相同（避免變成改寫原文）
5. **輸出改成分頁**：`frontend/public/cysd/bands.json`＋`<區>-<頁>.json`，一頁 24 關（每檔不到 100KB，共 2.8MB）。後端沒有壓縮靜態檔，全區整包約 2MB，所以切換頁面時才下載。選題明細改成 `docs/cysd-idioms.csv`（一個成語一列，Excel 可以篩選）
6. **前端**（`frontend/src/cysd/`）：四個區、關卡列分頁、進度改存 `cysd-v2`（關卡編號從 `low-01` 改成 `low-001`）。白話解釋還沒寫的成語（`build_cysd.py --draft`）暫時用《成語典》第一個義項當線索，答案卡自動展開《成語典》原文
7. **素材產生程式**（新增 `scripts/cysd_media.py`）：情境圖用 `gemini-3.1-flash-image` 存成寬 960px 的 WebP，朗讀用 `gemini-3.8-flash-tts` 存成 40kbps MP3。每次呼叫把 API 回傳的 `usageMetadata` 記進 manifest，`estimate` 依實測平均算剩下的費用。金鑰只讀環境變數或 macOS 鑰匙圈，沒加 `--yes` 不呼叫 API。內容 hash 包含模型、聲音、畫風和文字，任何一項改了都會重做

### 對其他模組的影響

- 沒有改後端與其他應用；`frontend/src/main.tsx` 的路由不變
- `frontend/public/cysd/levels.json` 拿掉，改成 37 個分頁檔；舊進度（`cysd-v1`）不沿用

### 發現與修正

- **一二年級原本只有 64 個成語**
  - 現象：照「age ≤ 2」分，一二年級只剩 64 個
  - 原因：子代理幾乎不給 age 1，一二年級聽得懂、字又都在二年級以前的成語本來就少
  - 修正：放寬到 age ≤ 3（字仍限二年級以前，盤面預設標注音），五六年級改成只收很常見的成語，國小合計從約 1,120 個降到約 880 個
- **「難兄難弟」有兩種讀音，拆不出每個字的注音**，整個建置因此失敗。改成略過這種成語，列在選題摘要
- **兩個成語漏寫文字**
  - 現象：鍥而不舍、銳不可當沒有白話解釋
  - 原因：它們排進了國小年段，但在全區排不進關卡；準備撰寫批次時只收了全區的成語
  - 修正：手動補寫。正式建置（不加 `--draft`）會檢查每個排進關卡的成語都有文字，之後漏寫會直接失敗
- **手挑成語的畫面描述會被蓋掉**：解釋在 `cysd_selection.json`、畫面描述在 `cysd_texts.json`，原本整筆覆蓋合併。改成逐欄合併（`merged_texts`）
- **圖片模型的 Batch 價格**：Phase 22 回覆裡以 Batch 半價估圖的下限，但 Gemini API 計價頁沒有列這個模型的 Batch，改以每張 US$0.067 估算

### 測試結果

- `python scripts/build_cysd.py` 通過所有檢查（不加 `--draft`）；`python scripts/cysd_media.py estimate`：情境圖 814 張約 US$54.8（不含重畫），朗讀 1,616 段、82,171 字、約 7 小時約 US$5.7
- 前端：`tsc -b`、`src/cysd` 的 lint、12 個單元測試通過
- 本機 E2E（:8001，Playwright＋Mac Chrome）：全區第 30 關翻到下一頁、一二年級分頁、全區第 200 關通關後的答案卡顯示白話解釋與例句，瀏覽器沒有錯誤

---

## Phase 24：每個成語都放進關卡、難兄難弟指定讀音、產圖改用 Nano Banana 3

**日期**：2026-12-13
**觸發**：Matt 看完 `docs/cysd-idioms.md` 後指示：難兄難弟兩個「難」都念四聲；排不進關卡的檢查太嚴格也沒有道理，全部放進關卡，不再設這個檢查；產圖模型改用 `gemini-nano-banana-3`

### 完成項目

1. **難兄難弟**（`scripts/cysd_selection.json` 新增 `zhuyin_overrides`）：《成語典》列了ㄋㄢˊ與ㄋㄢˋ兩種讀音，程式原本拆不出注音而略過。照 Matt 指定念ㄋㄢˋ　ㄒㄩㄥ　ㄋㄢˋ　ㄉㄧˋ，白話解釋寫成「共同患難的朋友」（《成語典》第三個義項，念ㄋㄢˋ時的意思），分在五六年級
2. **每個成語都放進關卡**（`scripts/build_cysd.py` 的 `partition`、`build_layout`）：拿掉「交叉字兩個成語讀音要相同」與「盤面不超過 6×6」兩個條件。排法依序是：3 個一關（先找 6×6 以內，找不到才接受更大的）→ 加進某一關當第 4、第 5 個 → 和同區一個有共同字的成語湊兩個一關 → 自己一關。結果四區排不進的成語都是 0；新放進來的 16 個成語由主 session 補寫白話文字
3. **交叉格讀音不同時的注音**（`frontend/src/cysd/engine.ts` 的 `zyBy`、`Game.tsx`）：每一格記下每個成語的讀音，盤面依正在填的成語顯示。目前全區 21 格、五六年級 8 格、三四年級 4 格，一二年級沒有
4. **產圖模型改成 `gemini-nano-banana-3`**（`build_cysd.py` 的 `IMAGE_MODEL`、`cysd_media.py` 的價格、`gen_portal_banner.py`）：1K 圖每張約 US$0.0336，是原本 `gemini-3.1-flash-image` 的一半；Batch 再半價（程式目前只用標準呼叫）。素材的內容 hash 包含模型名稱，不會和舊紀錄混用

### 對其他模組的影響

- 關卡數變多：一二年級 40 關／113 個、三四年級 146 關／437 個、五六年級 127 關／364 個、全區 542 關／1,633 個；關卡編號整批重排，本機測試的進度會對不上（還沒上線，沒有玩家受影響）
- 國小年段有 26 個成語在同一區出現兩次（兩個成語一關時借來的成語），12 關只有 1 個成語；26 關盤面是 7 格寬

### 測試結果

- `python scripts/build_cysd.py` 通過；`src/cysd` 單元測試 15 個通過（新增交叉格讀音不同的測試）；`tsc -b`、lint 通過

---

## Phase 25：成語數獨的朗讀與情境圖全部產生、素材改放 bucket、修正靜態檔的 path traversal 漏洞

**日期**：2026-12-14
**觸發**：Matt 選定朗讀聲音 Despina；接著指示「素材放到 Cloud Storage bucket，情境圖改用 Batch 執行，成本再嘗試降低」

### 完成項目

1. **朗讀**（commit `5bf513a`）：全區 1,633 段朗讀用 Gemini TTS 的 Despina 產生，共約 6.7 小時、US$5.6。Gemini TTS 會念錯部分破音字（一暴十寒念成ㄅㄠˋ、捉襟見肘念成ㄐㄧㄢˋ），`cysd_selection.json` 的 `tts_spelling` 給 34 個成語另一種只送給 TTS 的寫法（同音字或拼音），畫面文字不變。`cysd_media.py check` 請 Gemini 在不知道是哪個成語的情況下聽寫前四個音節的注音，再和《成語典》比對
2. **靜態檔的 path traversal 漏洞（網址帶編碼過的 `../` 就能讀到 `STATIC_DIR` 以外的檔案）**（commit `1e55fb3`，`backend/main.py` 的 `serve_frontend`）：正式站 `GET /..%2Fmain.py` 會回傳後端原始碼。原因是程式直接用 `STATIC_DIR / full_path` 組路徑，沒有檢查結果還在 `STATIC_DIR` 裡（`%2F` 解碼後才變成 `../`）。改成先 `resolve()`，再確認路徑在 `STATIC_DIR` 底下，不在的一律回首頁
3. **素材改放 Cloud Storage bucket**（commit `1d44626`）：朗讀與情境圖約 230MB，不進 git 和 Docker image，上傳到 `gs://rightwrite-data-teamfollowme/cysd/media/`。後端新增 `/cysd/media/{name}`，從 Cloud Run 掛載的 `/data/cysd/media` 讀檔，只接受「編號.副檔名」的檔名，回應帶 30 天快取，並支援 iPhone 播音檔需要的 Range（回 206）。`build_cysd.py` 在網址後面加 `?v=<版本>`，重新產生後瀏覽器會抓新檔
4. **情境圖改用 Batch API、thinking 調到 minimal**（`cysd_media.py images --batch`、`batch-fetch`）：每張圖從 US$0.043 降到 US$0.019。thinking 從每張 800～1,850 token 降到約 550，和原本設定並排比較看不出差別。881 張分 6 批送出，全部成功，照官方文件的 Batch 半價估算合計約 US$16.6（實際扣款要等帳單確認）。Batch 把同一批的圖放在同一個結果檔，每張圖約占 3MB，一批 150 張就有 450MB 左右，所以程式先串流存到磁碟，再逐行解析。結果的順序不保證和送出時相同，所以程式用每筆結果裡的 `key` 欄位（送出時填的《成語典》編號）判斷這張圖屬於哪個成語
5. **審圖與重畫**（commit `7bd9300`）：3 個 subagent 逐張檢查後 5 批的 723 張圖（第一批 150 張和 2 張測試圖當時只看過縮圖，之後另外補審），另外寫程式找出上下邊緣被模型加上白條的圖，兩種檢查合計挑出 34 張重畫。問題包括：圖裡有字（門牌 A/B、零食袋英文、木板上像字的筆畫），多一隻手或多一個頭，上下被加上白條，關鍵元素畫錯（「驚弓之鳥」的弓上不該有箭，圖裡卻搭了箭；「一手遮天」的手應該遮住太陽，圖裡卻沒遮住）。有幾段描述要一張圖畫兩個時間點，例如「花言巧語」要弟弟雙手合十，又要另一隻手藏在背後，模型就畫出三隻手。這些描述都改寫成只畫一個時間點。`cysd_media.py images` 平常會略過「manifest 裡的 hash 和目前的畫面描述相符、檔案也在」的圖；審圖後要重畫描述沒改的圖，就加上 `--redo`，再用 `--ids` 指定要重畫的《成語典》編號（逗號分隔）。之後另開一個 subagent，用全尺寸圖補審 192 張：第一批 150 張、2 張測試 Batch 的圖、6 張一開始用標準 API 試畫來量 token 用量的圖，以及 34 張重畫後的新版。這次又挑出 20 張：數量不對（「朝三暮四」的橡實、「才高八斗」的斗）、關鍵元素沒畫出來（「草木皆兵」的山上畫了真的士兵）、圖裡有字（保健室門牌、班長臂章）。改寫描述後重畫（commit `2683763`）。重畫一共三輪：第一輪 34 張、第二輪把第一輪仍有問題的 4 張再畫一次、第三輪是補審挑出的 20 張，合計約 US$1.1
6. **《成語典》用圖片顯示的罕用字**（`build_cysd.py` 的 `MOE_RARE_CHARS`）：「咬文嚼字」的典源原本顯示成「秦&25cd1.jpg;夫」。《成語典》裡這類代碼大多是教育部自己的編號，不是 Unicode，所以只換逐一查證過的字。U+25CD1 依 Unihan 的反切與部首查證，是「簡」的舊寫法。關卡裡再出現沒查證過的代碼時，build 會失敗
7. **素材不在本機時 build 會失敗**：素材已經不進 git，在新 clone 的目錄重跑 `build_cysd.py`，原本會把朗讀和情境圖整批從關卡資料拿掉，而且沒有錯誤訊息。現在改成列出缺少的檔案，並印出從 bucket 抓回來的指令
8. **第四、五輪重畫，以及新增 `--thinking` 選項**（2026-12-14 晚上）：第三輪之後 Gemini API 的預付額度用完，呼叫都回 HTTP 402；Matt 儲值並更新鑰匙圈裡的 `GEMINI_API_KEY` 後，才繼續重畫
   - 第四輪：一個 subagent 用全尺寸圖再審第二、三輪重畫的 24 張，挑出 12 張還有問題的圖。其中 10 張改寫畫面描述，例如零食袋不要有字、遊戲機不要像 Switch、爺爺奶奶各由一個孫子抱住；全部用 Batch 重畫（US$0.23）。審查結果 4 張通過、2 張有小問題，另外 6 張還是錯，例如「退避三舍」又畫成兩軍互相接近、「引狼入室」的電腦又畫出 Apple 標誌、「一手遮天」的手又沒遮住太陽。這 6 張已經重畫兩、三次，只修改畫面描述的字句、不換構圖，沒有用
   - 第五輪：這 6 張換成不同的構圖：
     - 退避三舍：晉軍面向觀眾走過來，楚軍留在後面的地平線上
     - 引狼入室：電腦改成老式厚螢幕
     - 畫龍點睛：牆上的兩條龍閉著眼睛
     - 躍然紙上：在畫面描述裡，把紙上的貓改寫成「著色本上還沒塗色的線稿」
     - 一手遮天：手掌完全蓋住太陽，整個宮廷暗下來
     - 假公濟私：零食袋改成素面包裝，店門口不畫遮雨棚
   - 第五輪改用 thinking high 重畫（US$0.21，每張約 US$0.035）。`cysd_media.py` 新增 `--thinking` 選項，預設仍是 minimal；batch 紀錄和 manifest 會記下每張圖實際用的 thinking 等級
   - 第五輪的審查結果：畫龍點睛通過；退避三舍、一手遮天、假公濟私的意思都對了，只剩小問題（例如晉文公沒有回頭看楚軍）
   - 第五輪有兩張圖被審圖的 subagent 判為不合格，主 session（Claude）看過後決定先照用，等 Matt 確認：「躍然紙上」這張圖裡，畫在紙上的貓有一點排線陰影，但看得出是畫，而且尾巴翹出紙面，正好表達這個成語的意思；「引狼入室」四周有一圈水彩紙邊，畫面內容都對

### 對其他模組的影響

- 2026-12-14 寫這段時，修正還沒部署到正式站。部署之前，任何人都可能用這個漏洞讀到 `/data` 底下的檔案（自訂成語、使用量統計）。`cloudbuild.yaml` 用 `--set-secrets` 把 `GEMINI_API_KEY`、`ADMIN_PASSWORD`、`ADMIN_SESSION_SECRET` 放進容器的環境變數，而環境變數可以從 `/proc/self/environ` 讀到，所以這三把金鑰也可能外洩（沒有在正式站實際試讀，避免把金鑰帶進對話紀錄）。要不要換新的金鑰與密碼，由 Matt 決定
- 從 NTTU 範本複製來的 19 張 jpg 已經重畫成新圖，從 git 移除；bucket 裡還留著舊檔，沒有被任何關卡引用
- 「咬文嚼字」典源裡的「𥳑」（第 6 項換上的 U+25CD1）屬於 Unicode 的 CJK Extension B，答案卡的楷書字型沒有這個字。Mac 的 Chrome 會改用系統字型顯示，字體和前後文不同，但不是方框

### 測試結果

- 後端 69 個測試通過，新增 `test_static_traversal.py`（6 個）與 `test_cysd_media.py`（3 個）
- `src/cysd` 單元測試 15 個通過；`npm run build` 通過
- Batch 測試：2 張測試圖從送出到完成約 3 分鐘，`usageMetadata` 顯示 thinking 約 550 token、輸出 1,120 個圖片 token。半價是照官方文件算的，實際扣款要等帳單確認

---

## Phase 26：首頁三張入口橫幅全部重畫，桌機版、手機版各一套

**日期**：2026-12-14 產生與挑圖，2026-12-19 Matt 確認選圖
**觸發**：Matt 看過首頁後說「首頁圖片，建議你全部重新產生新的，桌機、手機各一套」

### 完成項目

1. **桌機版改成 4:1，手機版另外畫**：原本改錯字神器和一字千金的桌機圖，是 Matt 提供的兩張舊橫幅（約 3.64:1），手機版從桌機圖裁出人物；成語數獨沒有橫幅，首頁也就沒有它的入口。現在三張都改由 `scripts/gen_portal_banner.py` 用 Gemini（`gemini-nano-banana-3`）直接畫：
   - 桌機版 4:1（2K，4096×1024），標題、說明、標籤和「進入」按鈕都畫在圖裡；左右各留畫面寬度約 5% 的空白背景：首頁的入口橫幅有圓角（`portal.css` 的 `border-radius: 22px`），會切掉圖的四個角，所以文字和按鈕不能畫在這裡
   - 手機版 5:4（1K），只畫人物和場景；畫的時候把挑定的桌機圖當參考圖（`--ref`），兩版的人物才會一致
   - `build_portal_banners.py` 的桌機輸出尺寸從 1672×459 改成 1672×418（4:1），`Portal.tsx` 的 `<img height>` 跟著改
2. **候選圖與選圖**：三個工具的桌機版、手機版各畫 2 張候選，共 12 張、US$0.75（每次呼叫的 token 用量與費用記在 `scripts/portal_banner_media.json`）。審圖時請一個沒看過正確文字的 subagent 把圖裡的字逐字抄下來，再和 `gen_portal_banner.py` 的 `APPS[app]["texts"]`（每個工具的標題、說明和標籤，和 `Portal.tsx` 的 `APPS` 相同）逐字比對，找出這些錯誤：
   - 改錯字神器的兩張桌機圖，卷軸上「美麗。」後面都多一個小圈
   - 一字千金的兩張桌機圖，「點」下面都只有三點；提示詞要的圖示是「毛筆旁邊一個小小的紅色印章」，沒有指定印章上的字，但模型自己刻了字：一張像「全」字，另一張是看不懂的假篆字。圖上出現沒有意義的字，小朋友會以為是某個字
   - 成語數獨第 2 張桌機圖多畫了一個 5×5 的格子；第 2 張手機圖在整塊木板上多畫了一片淡紅色格線，看起來像還有別的空格，但盤面應該只有「一心一意」和「心直口快」那幾格
3. **用程式修圖**（`doc/portal-banner-candidates/retouch-20261214.py`）：改錯字神器第 2 張用旁邊的紙紋蓋掉多出的小圈；一字千金第 2 張把「點」的三點改成四點（擦掉中間那一點，再貼上兩個複製的點），印章內部塗成整塊紅色。最後用的六張複製成 `doc/portal-banner-<app>.png`（桌機）與 `doc/portal-banner-<app>-mobile.png`（手機）：
   - 桌機：成語數獨第 1 張（`cysd-desktop-20261214-181501-1.png`，沒修）、改錯字神器第 2 張修圖版（`rightwrite-desktop-20261214-181615-2-fixed.png`）、一字千金第 2 張修圖版（`yzqj-desktop-20261214-181658-2-fixed.png`）
   - 手機：三個工具都用第 1 張（`cysd-mobile-20261214-220749-1.png`、`rightwrite-mobile-20261214-220849-1.png`、`yzqj-mobile-20261214-220931-1.png`），都沒修
4. **候選圖不進 git**：`doc/portal-banner-candidates/` 裡的 PNG 共約 50MB，加進 `.gitignore`；修圖程式留在 git 裡，記錄每一處擦掉、貼上的座標。候選 PNG 只留在 Matt 這台電腦的 `doc/portal-banner-candidates/`，新 clone 的目錄裡沒有，程式找不到原圖就跑不起來；要在別台電腦重修，先把候選圖複製過去

### 對其他模組的影響

- 成語數獨的首頁入口會顯示了。`Portal.tsx` 要等 `frontend/src/portal/banners/` 裡的 `cysd-1672.webp`、`cysd-836.webp`、`cysd-mobile.webp` 三個檔都在，才顯示這個入口。之前 git 裡沒有這三個檔，所以正式站沒有入口；本機預覽時放過寫著「請勿上線」的同檔名示意圖（沒有進 git），現在已經被正式的圖蓋掉

### 測試結果

- `npm run build` 通過；本機用 Playwright 開 Mac 的 Chrome 截圖：視窗寬度 1280px 與 1366px 下，橫幅都顯示為 1002×251（4:1），手機寬度 360px 下插圖 360×288、圖下的文字讀得清楚

---

## Phase 27：成語數獨改成一步一個畫面，像電玩一樣引導

**日期**：2026-12-19
**觸發**：Matt 說「成語數獨的介面很擁擠，把好幾個步驟擠在一起了。每一個步驟就是自己一個頁面，像電玩那樣，引導使用者」。要求：選年級後從第一關開始；「怎麼玩」和提示要等使用者需要時，按有圖示的按鈕才打開；做過的關卡要用不同顏色標示；要有可愛的圖示；盤面要在畫面正中央

### 改版前後

改版前，同一頁由上往下排著：年級選單、24 個關卡按鈕、盤面、字盤、工具按鈕、鍵盤說明、全部成語的線索，右邊還有「怎麼玩」和答案卡。改版後拆成四個畫面：選年級、關卡地圖、遊戲、通關。前三個各有自己的網址，通關畫面和遊戲畫面共用同一個網址：

```
選年級（/cysd） ──點年級──▶ 遊戲（/cysd?band=low&level=3） ◀──點關卡── 關卡地圖（/cysd?band=low）
                                     │
                                     └─ 整關答對 ─▶ 通關畫面（同一個網址）
```

怎麼讀這張圖：每個中文名稱是一個畫面，括號裡是它的網址；箭頭上的字是使用者點了什麼，箭頭指向會換到的畫面。圖上沒有畫回頭的路線：遊戲畫面頂端的「年級」「關卡」兩個按鈕，可以回到另外兩個畫面；瀏覽器或平板的「返回」鍵也會回到上一個畫面。

### 完成項目

1. **選年級**（`Home.tsx`）：四張年級卡片，各有一個盆栽圖示，植物隨年級長大：一二年級是小芽、三四年級是樹苗、五六年級是小樹、全區是開滿硃砂色梅花的梅樹。卡片上有進度條和「開始第 1 關」或「繼續第 N 關」。點卡片就進入那個年級第一個還沒過的關卡；全部過了就從第 1 關再玩。教育部《成語典》的 CC BY-ND 授權說明放在這個畫面的頁尾
2. **遊戲畫面**（`Game.tsx`）：整個畫面剛好一個螢幕高，盤面放在正中間，盡量放大；下面依序是印章娃娃、字盤、四個工具按鈕（提示、檢查、清空、換盤面，每個都是圖示加文字）
   - 印章娃娃是有表情的硃砂印章，平常在對話框裡說「正在填的成語是什麼意思」（就是這一題的題目）。下面這些情況，印章娃娃改說這次的結果，表情也跟著變：填對一個成語時笑著說「答對了！」，並附上「看答案卡」按鈕；一個成語的四格填滿但有錯字，或按「檢查」找到錯字時，張著嘴、冒汗；按「清空」時說「清空了，從頭再來一次」。學生點另一格或換一個成語時，對話框改回說題目
   - 正在填的成語的題目一直顯示在盤面下方：盤面上不會預先填好主角成語的任何一個字，沒有題目，小朋友只能亂猜。這一關所有成語的題目，以及「幫我填一格」按鈕，收在「提示」面板裡
   - 「怎麼玩」「提示」「答案卡」用瀏覽器原生的 `<dialog>`（`Sheet.tsx`）打開，蓋在盤面上：手機從下面滑上來，大螢幕在中間。打開面板時，遊戲畫面的元件沒有被 unmount，所以填到一半的盤面不會不見；按 Esc 或點面板外面就關閉
   - 頂端的小方格是這一關的成語：主角成語是金框，答對變成綠色
   - 螢幕太矮時盤面縮小，但每格至少保留約 2.6rem（約 42px），小朋友才點得到；再擠不下就讓遊戲區捲動
3. **通關畫面**：畫面上有寫著「通關」的硃砂印章，還有梅花評等：這一關沒按過「幫我填一格」得三朵，按 1～2 次得兩朵，按 3 次以上得一朵。梅花評等下面是這一關每個成語的答案卡，學生可以切換要看哪一個成語；剛進入畫面時，先顯示主角成語的答案卡。「下一關」和「換一個盤面再玩」兩個按鈕固定在畫面最下方，捲動答案卡時按鈕不會跟著移動；一個區的最後一關沒有下一關，所以「下一關」按鈕改成「看關卡地圖」。從關卡地圖點已經過關的關卡，也是直接顯示通關畫面
4. **關卡地圖**（`LevelMap.tsx`）：一次顯示一章，一章 24 關，剛好對應一個關卡資料檔（`frontend/public/cysd/<區>-<頁>.json`，例如 `low-00.json`），用左右箭頭換章。關卡沿著一條蛇行的點線小路排列。過了的關卡是綠色，下面有梅花和主角成語；下一關是硃砂色，外面有一圈慢慢擴散的光；後面的關卡是灰色、有鎖頭。點了鎖住的關卡，印章娃娃會說「先過第 N 關，第 M 關才會打開喔！」
5. **關卡照順序打開**（`progress.ts` 的 `isUnlocked()`）：過了的關卡和第一個還沒過的關卡可以玩。舊版介面可以任意選關，所以有人可能跳著過（例如過了 1～3 關和第 6 關）；這種紀錄的第 6 關仍然打開，第 4 關是下一關，第 5 關鎖住。直接打開帶有關卡的網址（例如 `?band=mid&level=3`）時，不檢查這一關有沒有解鎖，這樣老師可以分享某一關給學生。想改成全部開放，只要改 `isUnlocked()`
6. **圖示**（`Icons.tsx`）：全部是內嵌 SVG，顏色用「墨韻硃砂」的 CSS 變數，不用 emoji、不另外下載圖檔。Matt 要求「可愛的圖示」，所以成語數獨可以用印章娃娃、有笑臉的盆栽、梅花；字型、配色和沉穩的動畫仍然照原本的設計系統
7. **重玩保留好成績**：已經過關的關卡再玩一次，`solved` 記錄「填一格」用得比較少的那一次，梅花不會因為重玩變少
8. **橫向、不高的螢幕改成左中右三欄**：這裡和下面「測試結果」提到的尺寸，都是 Playwright 的視窗大小，也就是網頁實際能用的範圍，已經扣掉瀏覽器的網址列與分頁列：螢幕 1366×768 的 Chromebook，網頁只剩約 1366×650；橫拿的 iPad 約 1180×740。在這種螢幕上，5 列以上、而且列數不少於欄數的盤面（例如一二年級第 22 關的 7 列 4 欄、三四年級第 81 關的 6×6）原本每格只剩 42～53px。現在寬度 900px 以上、高度 860px 以下的橫向螢幕，遇到這種盤面時，盤面放中間、用滿整個高度，印章娃娃移到左邊，字盤和工具移到右邊；左右兩欄各保留約 15rem，免得字盤擠成一長條。改完每格 65～86px
9. **網址的 `band` 只接受 low、mid、high、all**（四個年級區）：網址的 band 如果是其他值（例如 `?band=xyz`），畫面會回到選年級，也不會把這個不存在的年級區寫進 localStorage

### 對其他模組的影響

- localStorage 的 `cysd-v2` 格式沒有改，舊的進度照樣讀得到。`current` 現在只用來決定關卡地圖預設翻到哪一章
- 狀態文字「右邊是它的答案卡」「答案卡在下面」，以及配合舊版面的自動捲動，都拿掉了
- `engine.ts` 沒有改

### 測試結果

- `src/cysd` 單元測試 21 個通過（新增 `progress.test.ts` 6 個：關卡編號、第一次玩、跳著過的舊紀錄、別區的紀錄不算、全部過關、梅花朵數）；`tsc -b`、`eslint src/cysd`、`npm run build` 通過
- 用 Playwright 開 Mac 的 Chrome，在手機（390×844）與桌機（1366×900）各跑一次完整流程：選一二年級 → 進入第 1 關 → 填對交叉成語，印章娃娃說「答對了！「心直口快」」→ 打開答案卡、按 Esc 關閉 → 打開提示、怎麼玩 → 填完整關 → 通關畫面、三朵梅花、localStorage 記下 `low-001` → 下一關 → 按「返回」回到選年級，卡片顯示「繼續第 2 關」→ 關卡地圖：第 1 關綠色、第 2 關硃砂色、點第 3 關出現鎖住的提示 → 點第 1 關直接顯示通關畫面。兩次都沒有 JavaScript 錯誤
- 另外在桌機用鍵盤數字鍵把主角成語故意填錯、按「檢查」（填錯的 4 格都出現紅色虛線圈）、提示面板的「幫我填一格」、注音開關、清空，都正常
- 盤面大小：用五種視窗（1366×900、1280×720、390×844、360×640、820×1180）各開 6 個盤面形狀最特別的關卡：一二年級第 22 關（7 列 4 欄、4 個成語、開注音）、一二年級第 17 關與全區第 1 關（4 列 7 欄）、三四年級第 81 關（6×6）、五六年級第 50 關（5 列 7 欄），以及當對照的一二年級第 1 關（4×4）。盤面都水平置中；除了 360×640 的三個大盤面要捲動 38～85px（為了保留每格約 42px），其他都不用捲動
- 橫向、不高的螢幕：把 Playwright 視窗設成 1366×650、1180×740、1024×690、1280×720 四種大小，各開一二年級第 22 關（7 列 4 欄）、第 26 關（7 列 5 欄）、三四年級第 81 關（6×6），這三關都換成三欄版面；另外開一二年級第 17 關（4 列 7 欄，列數比欄數少，不換版面）當對照。全部都不用捲動，每格 65～86px
- 其他流程：按「幫我填一格」1 次後過關，通關畫面兩朵梅花；按「換一個盤面再玩」，不按「幫我填一格」再過一次，localStorage 裡這一關的「填一格」次數變成 0；再玩一次，這次按 3 次「幫我填一格」，記下的次數仍然是 0（保留比較好的那一次）；關卡地圖點下一關再按「返回」，回到關卡地圖；開 `?band=xyz&level=1` 回到選年級
- 用假的進度（三四年級過了第 1～31 關、跳過第 12 關，「填一格」次數 0、1、4 輪流）截圖：選年級卡片顯示「繼續第 12 關」；第 1 章全部打開、第 12 關是硃砂色；打開關卡地圖時，預設翻到上次玩的第 30 關所在的第 2 章：第 25～31 關是綠色、第 32 關以後鎖住。下一關（第 12 關）不在這一章，所以印章娃娃一開始就說「下一關是第 12 關，在第 1 章」；點了鎖住的關卡，才換成第 4 項的「先過第 N 關⋯⋯」

---

## Phase 28：全區 752 個成語補上情境圖，部署到正式站

**日期**：2026-12-19～20
**觸發**：Matt 看過 Phase 27 的新介面後，同意部署，並要求開始用 Batch API 產生全區成語的情境圖。在這之前，只有國小三個年段的 881 個成語有情境圖，只出現在全區的 752 個成語沒有

### 完成項目

1. **部署**：本機累積的 26 個 commit（Phase 22～27）push 到 `main`，Cloud Build 自動部署成 Cloud Run 的 `rightwrite-00075-wjj` 版本。部署後在正式站確認：
   - `/cysd/media/39.webp` 的 content-type 是 `image/webp`，檔案內容和本機相同；`/cysd/media/39.mp3` 帶 `Range` 標頭時回 206
   - 用瀏覽器從選年級玩到下一關，沒有 JavaScript 錯誤
   - path traversal 漏洞（Phase 25 找到，修正是 commit `1e55fb3`）已經修好。部署前先在正式站的舊版試過：開 `/..%2Fmain.py` 會拿到後端程式碼，開 `/..%2f..%2fetc%2fpasswd` 會拿到系統檔，所以這個漏洞在正式站確實可以利用。部署後，同樣的網址只回首頁的 HTML
2. **每個成語都產生情境圖**：`cysd_media.py` 原本只畫國小年段的成語，改成每個排進關卡的成語都畫；`build_cysd.py` 產生的選題摘要（`docs/cysd-idioms.md`）也一起修改：「情境圖」那一項原本只計算國小年段的成語，並註明只出現在全區的成語先不畫，現在計算遊戲裡全部 1,633 個成語
3. **畫面描述**：752 個成語原本沒有畫面描述（`scripts/cysd_texts.json` 的 `scene` 欄），由 6 個 subagent 各寫約 126 個。寫作說明整理自前一批 881 張圖的經驗：只畫一個瞬間、主要人物不超過 3 個、避開會出現文字的物品、描述裡不要求畫出精確的數量、用肯定句描述看得到的東西。另外規定不畫血、屍體、處刑，也不取笑身材、長相、性別或身心障礙
4. **產生圖片**：先試畫 30 張最容易畫錯或內容敏感的成語，確認品質之後才送其餘 722 張，全部用 Batch API，752 張都成功產出圖片（內容合不合格，見第 5 項的審圖結果）
5. **審圖與重畫**：6 個 subagent 用接近原尺寸的圖逐張對照描述，752 張裡有 79 張不合格。最常見的問題是圖裡冒出假字或商標（例如零食袋、招牌、書架），其次是意思畫反或關鍵元素沒畫出來（例如「殃及池魚」的人在往池塘倒水），也有三隻手的人。主 session（Claude）另外挑出 10 張，共重畫 89 張（先換掉描述裡會出現文字的物品，或改變構圖）。重畫後由主 session 逐張看過，又有 5 張換構圖再畫一次，其中「白雲蒼狗」一直畫成真的狗飛在天上，第四次改畫老爺爺拿著舊照片看新的街景才合格
   - 改變構圖比修改字句有效，和 Phase 25 的經驗相同。「倒屣相迎」要畫出鞋子穿反、「方枘圓鑿」要畫出方木塞不進圓洞，這兩張都是改構圖並搭配 `--thinking high` 才畫對
6. **費用**：照官方價格估算約 US$16.26，包含所有重畫（實際扣款以帳單為準）。每批的張數和費用記在 `scripts/cysd_batches.json`

### 對其他模組的影響

- 只出現在全區的 752 個成語，答案卡原本只有文字和朗讀，現在也有情境圖。`RevealCard.tsx` 不用改：關卡資料有圖片網址就顯示
- bucket 的素材從約 230MB 增加到約 330MB，仍然不進 git 和 Docker image
- 本機用 Node 26 跑前端全部測試時，有 22 個測試因為 `localStorage` 是 undefined 而失敗：Node 26 內建的 localStorage 蓋掉了測試環境（jsdom）提供的版本。執行 `NODE_OPTIONS=--no-experimental-webstorage npx vitest run`，101 個測試全部通過。Docker 用 Node 20 build，不受影響

---

## TODO

- [ ] Phase 25 follow-up — `cysd_media.py check` 無法判斷下面 6 段朗讀的聲調對不對，請 Matt 親自聽，確認念的和《成語典》的注音一致：枕戈待旦、揠苗助長、聽天由命、虛與委蛇、摩頂放踵、簞食瓢飲（檔名見 `docs/cysd-reading-check.json`）。念錯的，在 `cysd_selection.json` 的 `tts_spelling` 換一種只送給 TTS 的寫法，再重新產生朗讀
- [x] Phase 25 follow-up — （Phase 28 確認完成）部署後在正式站確認：`/..%2Fmain.py` 回首頁的 HTML；`/cysd/media/39.mp3` 帶 `Range` 回 206；`/cysd/media/39.webp` 的 content-type 是 `image/webp`
- [ ] Phase 25 follow-up — 用 Cloud Run 請求紀錄查有沒有人用過含 `%2F`、`..` 的網址，再決定要不要換新的 `GEMINI_API_KEY`、`ADMIN_PASSWORD`、`ADMIN_SESSION_SECRET`（deployer 帳號沒有讀 log 的權限，要用 owner）


- [ ] Phase 23 follow-up — 請 Matt 決定 `docs/cysd-idioms.md`「待確認」的 26 個成語要不要排除，並抽查 `docs/cysd-idioms.csv` 的白話解釋
- [x] Phase 23 follow-up — 素材放哪裡：情境圖約 100MB、朗讀約 125MB，放進 git 會讓 repo 和 Docker image 變大；另一個選項是 Cloud Storage bucket（Phase 25 改放 bucket）
- [x] Phase 23 follow-up — Matt 把新金鑰存進鑰匙圈後：`cysd_media.py key` 確認末四碼、`voices` 試聽選聲音、`images --limit 6` 試畫並量實際 token，再整批產生（Phase 25 完成）
- [ ] Phase 22 follow-up — 請 Matt 審 `docs/cysd-idioms.md` 的選題與兒童版文字，以及 `/cysd` 的畫面；確認後才產生素材
- [ ] Phase 22 follow-up — 素材：情境圖還缺 89 張（另有 19 張是範本的大學版畫風，決定沿用或重畫）、朗讀音檔 108 段。依全域規則用 Gemini TTS，先配幾句給 Matt 試聽選聲音；排山倒海、少見多怪、車水馬龍、塞翁失馬的讀音要特別聽（審閱表標「讀音要確認」）
- [ ] Phase 22 follow-up — 首頁第三張入口橫幅（插畫，和前兩張同風格）
- [ ] Phase 22 follow-up — 本機 Node v26 下 22 個既有前端測試因 `localStorage.clear` undefined 失敗（個人化、儲存模組）；可在 `vitest.setup.ts` 改用 jsdom 的 localStorage，或 CI 固定 Node 版本

- [ ] Phase 21 follow-up — 請 Matt 看「一般常用」裡的難字清單，決定要不要改成進階（管理介面成語題庫直接改）：答案字沒出現在國小課本的 25 個（例如功虧一簣、揠苗助長）、錯字與正確字只差一筆的 19 個（未／末、己／已、穎／潁等）、錯字本身學生可能不認得的 12 個
- [ ] Phase 21 follow-up — 一般常用占 62%，比原本預期的四成寬；若 Matt 覺得太寬，再做一輪較嚴格的校正（例如「五年級學生多數知道意思」才算一般常用）
- [ ] Phase 21 follow-up — 觀察手寫辨識在「只差一筆」的題目（未／末、己／已）是否常誤判；若常誤判，把這些題目換一組錯字或改成進階
- [ ] Phase 21 follow-up — 一般常用字型檔 1.1MB，若學校網路慢、學生看到楷書很晚才出現，考慮再依使用頻率切更細
- [ ] Phase 21 follow-up — 老師新增的自訂成語若用到字型裡沒有的字，會改用霞鶩文楷顯示；要重跑 `scripts/build_calligraphy_font.py` 再部署
- [ ] Phase 21 follow-up — `build_calligraphy_font.py` 的 `tarfile.extractall` 在 Python 3.14 會改預設行為（目前出現 DeprecationWarning），加上 `filter="data"`
- [ ] Phase 21 note — 線上成績後台有一場驗證用的測試賽局（代碼 NFW，學生「測試小明」），可忽略
- [ ] Phase 20 follow-up — 1280×800 的筆電上第二張橫幅的下半部要捲動才看得到；若想兩張都在第一個畫面，縮小或拿掉首頁標題區的書本圖示

- [ ] Phase 19 note — 114.32.41.156 是公司網路的固定 IP，Matt 用 VPN 連進公司再存取管理介面；公司 IP 若變更，改 `cloudbuild.yaml` 的 `ADMIN_ALLOWED_IPS` 再部署，`GET /api/ip` 可確認目前的 IP

- [ ] Phase 18 follow-up — 密碼只有一組且不會過期；要換就到 Secret Manager 加新版本再重新部署。若要「寄 OTP 到信箱」的動態密碼，需要接一個寄信服務
- [ ] Phase 18 follow-up — bot 攔截只看 UA 與 session 數，偽裝成瀏覽器的腳本仍可達到每 IP 100 session × 60 次；若看到儀錶板異常，下一步是加 Cloudflare Turnstile 或 reCAPTCHA
- [ ] Phase 18 follow-up — 一字千金的額度算在瀏覽器 session 上，同一台 iPad 換學生會共用額度；班級用量大時把 YZ_DAILY_LIMIT 調高即可

- [ ] Phase 17 follow-up — 請在 iPad Safari 上確認「送出」一次就成功；若還是要按兩次，把送出改成 `onPointerUp` 觸發並記錄 pointer 事件序列
- [ ] Phase 17 follow-up — 「嗚」會被讀成「鳴」（烏／鳥一橫之差）：可針對候選字差異部件做第二次確認呼叫，但要在 8 秒內；先蒐集真實學生的誤判案例再決定
- [ ] Phase 17 follow-up — 出題紀錄 `question_log` 在 SQLite，Cloud Run 實例重啟會歸零（跨重啟就可能撞到前幾輪的題）；若在意，改存到 `/data` 的 JSON

- [x] ~~Phase 16 follow-up — `GET /{path}` 對 `.woff2` 回 `text/plain`~~ — Phase 20 在 `backend/main.py` 註冊 `.woff2` 與 `.webp`
- [ ] Phase 16 follow-up — `new-design` branch 已合併，確認無人再用後刪除本機與遠端 branch；`ccr-c7a638b9-5wbdl0` 已進 `main`，可一併刪

- [ ] Phase 15 follow-up — 輪替紀錄存在 localStorage，換裝置／清瀏覽器會歸零（回到「可能跟上次撞題」）；若要跨裝置，需併入 Phase C 同步
- [ ] Phase 15 follow-up — `similar_wrong` 資料本身有雜訊（憑→媽、蓓→部 既不同音也不相似）；同音分級目前把它們濾掉了，但根治要回頭清 `scripts/` 產資料那一段
- [ ] Phase 14 follow-up — 兌換後自動建議下一張集點卡（目前兌換後需家長重新填寫獎品；可加「再來一張」快速鍵帶入上次設定）
- [ ] Phase 14 follow-up — 集章資料 local-first：換裝置／清瀏覽器會歸零；若家長反映，屆時併入跨裝置同步（Phase C，需後端）
- [ ] Phase 14 follow-up — 滿分章（Phase 15 前叫「滿分印」）目前每次滿分都蓋（scope=sessionId），觀察是否被「刷短範圍」灌水；必要時改每日上限
- [ ] Phase 13 follow-up — 上線後以 Cloud Run log 監控「Gemini(escalated)」出現率（＝升級率），一週後回算實際月成本；若升級率異常高，檢查是否 low 模型行為飄移
- [ ] Phase 13 follow-up — `_recognize_with_gemini` 兩段呼叫目前串行，寫錯情境延遲 9–16s；若體感太慢可考慮 streaming 提示或前端進度動畫
- [x] ~~Open PR for the `new-design` branch (Phases 7–12)~~ — Phase 16 直接 merge 進 `main`（commit `aa53458`）
- [ ] Update CLAUDE.md "Frontend Aesthetics" section to match the 學院風 redesign — it still mandates ZCOOL KuaiLe, cute shapes, confetti, and bouncy motion, all reversed in Phase 7 (do this if `new-design` is adopted)
- [ ] Real-handwriting validation of Phase 8: have a child use the live site; collect screenshots of any mis-recognitions to tune against actual failure cases (synthetic distorted glyphs only prove direction, not magnitude)
- [x] ~~Investigate `gemini-3-flash-preview` recognition quality for children's handwriting~~ — addressed in Phase 8 (Gemini now primary, 繁體-constrained prompt, tolerant parsing)
- [x] ~~Enable Cloud Vision API on GCP project~~ — already enabled (`vision.googleapis.com`); the prior note was stale. Vision is now the fallback engine
- [ ] Manual end-to-end check of personalization on the live site: create profile → practice → 📊 dashboard SVG trend chart
- [ ] Pre-existing lint debt（2026-10-14 共 6 個錯誤：`ResultView.tsx` ×2、`LessonSelector.tsx` ×1、`ArticlePractice.tsx` ×1 unused `_drawnChar`、`admin/UsageView.tsx` ×1、`admin/VocabView.tsx` ×1，多為 setState in effect）— not gating, clean up when convenient
- [ ] Phase 12 follow-up — 無課次特殊單元不在練習範圍：一上南一「魔法文字」18 字、一上康軒 10 字、六下翰林 35 字（實驗室表課次為空、`build_vocab_json.py` 以 `第N課` 篩檔）。若要納入，需在 build 給它們一個虛擬課次並在 UI 標示
- [ ] Phase 12 follow-up — 115上 共 3,300 餘新字的 `similar_wrong` 全由「同音旁字 ≥3 → 同音字」自動產生（`curated_similar_wrong.json` 只有 400 字、偏四下康軒），建議抽查幾課確認錯字候選合理，必要時擴充 curated
- [ ] Phase 12 follow-up — 偏好刻意未記「課次範圍」（每週變動）；若老師反映想記，`Preferences` 加 `startLesson/endLesson` 並依 `total_lessons` clamp 即可
- [ ] 下學期（115下）資料到時：`python scripts/download_vocab_excel.py --year 115_2` → `build_vocab_json.py` 的 `TERMS` 對照表加一筆（注意 114下 仍要保留 legacy id）→ 重跑 build；前端 radio 會自動多一個選項，`DEFAULT_TERM` 視需要改
- [ ] Optional follow-up: make `recordSession` atomic for session + charStats (single IDB transaction; images stay best-effort due to async quota check)
- [ ] Delete merged remote branches `feat/personalization` and `fix/recharts-prod-crash`
- [x] ~~Parse downloaded Excel files to extend `vocab_data.py` for other grades/publishers~~
- [x] ~~Clean up duplicate files in `resource/四下-康軒版/`~~
