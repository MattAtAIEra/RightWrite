/**
 * 設定面板（地圖右上角的齒輪）和「自己選範圍練習」面板。
 * 這些是爸爸媽媽或老師偶爾才會動的東西，所以從主要畫面移到面板裡。
 */
import { useState } from "react";
import { usePersonalization } from "../personalization/PersonalizationContext";
import { usePreferences } from "../personalization/PreferencesContext";
import { purgeOlderThanFourMonths } from "../storage/imageStore";
import { isSkippingImages, setSkippingImages } from "../storage/skipImagesFlag";
import type { LessonsResponse } from "../types";
import Sheet from "./Sheet";

export function SettingsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const personalization = usePersonalization();
  const { prefs, setPrefs } = usePreferences();
  const [skipImages, setSkipImages] = useState(() => isSkippingImages());
  const [status, setStatus] = useState<string | null>(null);

  return (
    <Sheet open={open} title="設定" onClose={onClose}>
      <fieldset className="rw-field">
        <legend>題目的樣子</legend>
        <div className="rw-choices modes">
          {(
            [
              ["sentence", "一句一句", "每一句前面有編號，找出 5～7 個錯字"],
              ["article", "一篇短文", "句子接成一篇，找出 5～8 個錯字"],
            ] as const
          ).map(([mode, name, note]) => (
            <label key={mode} className={`rw-choice wide${prefs.practiceMode === mode ? " on" : ""}`}>
              <input
                type="radio"
                name="mode"
                checked={prefs.practiceMode === mode}
                onChange={() => setPrefs({ practiceMode: mode })}
              />
              <span className="rw-choice-mid">{name}</span>
              <span className="rw-choice-note">{note}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="rw-field">
        <legend>給爸爸媽媽</legend>
        <label className="rw-switch">
          <input
            type="checkbox"
            checked={personalization.enabled}
            onChange={(e) => personalization.setEnabled(e.target.checked)}
          />
          <span>
            <b>分別記錄每一位小朋友</b>
            <small>
              開啟後可以新增小朋友，每個人有自己的闖關進度、學習紀錄和印章收集簿，題目也會多考他常寫錯的字。沒開啟時，這台裝置上的進度是大家共用的一份。資料都只存在這台裝置的瀏覽器裡。
            </small>
          </span>
        </label>
        {personalization.enabled && (
          <div className="rw-setting-actions">
            <button
              type="button"
              className="rw-btn"
              onClick={async () => {
                const deleted = await purgeOlderThanFourMonths();
                setStatus(`刪掉了 ${deleted} 張 4 個月以前的手寫圖。`);
              }}
            >
              刪掉 4 個月以前的手寫圖
            </button>
            <button
              type="button"
              className="rw-btn"
              onClick={() => {
                const next = !skipImages;
                setSkippingImages(next);
                setSkipImages(next);
                setStatus(next ? "之後不再儲存新的手寫圖，已經存的會留著。" : "之後會繼續儲存手寫圖。");
              }}
            >
              {skipImages ? "重新開始儲存手寫圖" : "不再儲存新的手寫圖"}
            </button>
            {status && (
              <p className="rw-field-hint" role="status">
                {status}
              </p>
            )}
          </div>
        )}
      </fieldset>
    </Sheet>
  );
}

interface CustomProps {
  open: boolean;
  lessons: LessonsResponse | null;
  onClose: () => void;
  onStart: (start: number, end: number) => void;
}

export function CustomRangeSheet({ open, lessons, onClose, onStart }: CustomProps) {
  const list = lessons?.lessons ?? [];
  const first = list[0]?.lesson_number ?? 1;
  const last = list[list.length - 1]?.lesson_number ?? 1;
  const [start, setStart] = useState(first);
  const [end, setEnd] = useState(last);
  // 換課本之後，記住的範圍可能超出新課本的課數
  const from = Math.min(Math.max(start, first), last);
  const to = Math.min(Math.max(end, from), last);
  const count = list.filter((l) => l.lesson_number >= from && l.lesson_number <= to).reduce((n, l) => n + l.character_count, 0);

  return (
    <Sheet
      open={open}
      title="自己選範圍練習"
      onClose={onClose}
      footer={
        <button type="button" className="rw-btn primary big" disabled={list.length === 0} onClick={() => onStart(from, to)}>
          開始練習第 {from === to ? from : `${from}～${to}`} 課
        </button>
      }
    >
      <p className="rw-sheet-lead">
        老師要考的範圍和地圖上的關卡不一樣時用這裡。改對的字一樣會記下來，但是不算過了哪一關。
      </p>
      <div className="rw-range">
        <label>
          從
          <select value={from} onChange={(e) => setStart(Number(e.target.value))}>
            {list.map((l) => (
              <option key={l.lesson_number} value={l.lesson_number}>
                第 {l.lesson_number} 課 {l.title}
              </option>
            ))}
          </select>
        </label>
        <label>
          到
          <select value={to} onChange={(e) => setEnd(Number(e.target.value))}>
            {list
              .filter((l) => l.lesson_number >= from)
              .map((l) => (
                <option key={l.lesson_number} value={l.lesson_number}>
                  第 {l.lesson_number} 課 {l.title}
                </option>
              ))}
          </select>
        </label>
      </div>
      <p className="rw-field-hint">這個範圍一共有 {count} 個生字。</p>
    </Sheet>
  );
}
