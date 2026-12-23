/**
 * 小朋友選的那一冊課本（學期＋版本＋年級）和它的課程資料。
 * 選擇本身存在偏好設定（PreferencesContext：這台裝置一份，開了個人化時每位小朋友各一份）。
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { fetchGrades, fetchLessons } from "../api";
import { usePreferences } from "../personalization/PreferencesContext";
import { loadDevicePrefs } from "../storage/prefsStore";
import type { GradeOption, LessonsResponse } from "../types";

export const PUBLISHERS = ["康軒版", "南一版", "翰林版"] as const;
export const GRADE_LABELS = ["一年級", "二年級", "三年級", "四年級", "五年級", "六年級"] as const;

const PICKED_KEY = "rw:book-picked";

/** 這台裝置選過課本了嗎？改版前就存過年級的也算選過，不再問一次 */
export function hasPickedBook(): boolean {
  try {
    return localStorage.getItem(PICKED_KEY) === "1" || loadDevicePrefs().gradeNum !== undefined;
  } catch {
    return false;
  }
}

export function markBookPicked(): void {
  try {
    localStorage.setItem(PICKED_KEY, "1");
  } catch {
    /* 存不了就每次都問，不影響使用 */
  }
}

export interface Term {
  term: string;
  label: string;
}

export interface BookHandle {
  grades: GradeOption[];
  /** 可以選的學期，最新的排最前面 */
  terms: Term[];
  term: string;
  publisher: string;
  gradeNum: number;
  /** 後端的課本代號，例如 115_1_4_kangxuan；課本清單還沒載入時是空字串 */
  gradeId: string;
  /** 「四上-康軒版」 */
  gradeLabel: string;
  /** 「康軒 四上」：給畫面上的課本按鈕用 */
  shortLabel: string;
  /** 這一冊的課程資料；還沒載入或換課本中是 null */
  lessons: LessonsResponse | null;
  /** 課本清單或課程資料沒有載入成功 */
  error: boolean;
  /** 清單載入了，但沒有記住的那個「學期＋版本＋年級」組合：要請小朋友重新選課本 */
  missing: boolean;
  retry: () => void;
  /** 有沒有這個組合的課本（例如某個版本沒有收錄某個學期） */
  exists: (term: string, publisher: string, gradeNum: number) => boolean;
}

export function useBook(): BookHandle {
  const { prefs } = usePreferences();
  const [grades, setGrades] = useState<GradeOption[]>([]);
  const [loaded, setLoaded] = useState<{ gradeId: string; data: LessonsResponse } | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    fetchGrades()
      .then((res) => {
        if (alive) setGrades(res.grades);
      })
      .catch(() => {
        if (alive) setError(true);
      });
    return () => {
      alive = false;
    };
  }, [attempt]);

  const terms = useMemo(
    () =>
      Array.from(new Map(grades.map((g) => [g.term, g.term_label] as const)).entries())
        .map(([term, label]) => ({ term, label }))
        .sort((a, b) => (a.term < b.term ? 1 : a.term > b.term ? -1 : 0)),
    [grades],
  );
  // 記住的學期如果已經不在清單裡（例如換了學年），用最新的
  const term = terms.some((t) => t.term === prefs.term) ? prefs.term : terms[0]?.term ?? prefs.term;

  const find = useCallback(
    (t: string, publisher: string, gradeNum: number) =>
      grades.find((g) => g.term === t && g.publisher === publisher && g.grade === GRADE_LABELS[gradeNum - 1]),
    [grades],
  );
  const book = find(term, prefs.publisher, prefs.gradeNum);
  const gradeId = book?.id ?? "";

  useEffect(() => {
    if (!gradeId) return;
    let alive = true;
    fetchLessons(gradeId)
      .then((data) => {
        if (!alive) return;
        data.lessons.sort((a, b) => a.lesson_number - b.lesson_number);
        setLoaded({ gradeId, data });
        setError(false);
      })
      .catch(() => {
        if (alive) setError(true);
      });
    return () => {
      alive = false;
    };
  }, [gradeId, attempt]);

  // 「四上-康軒版」→「康軒 四上」
  const [gradeTerm, publisherName] = (book?.label ?? "").split("-");
  const shortLabel = book ? `${(publisherName ?? "").replace("版", "")} ${gradeTerm}` : "";

  return {
    grades,
    terms,
    term,
    publisher: prefs.publisher,
    gradeNum: prefs.gradeNum,
    gradeId,
    gradeLabel: book?.label ?? "",
    shortLabel,
    lessons: loaded && loaded.gradeId === gradeId ? loaded.data : null,
    error,
    missing: grades.length > 0 && !book,
    retry: () => {
      setError(false);
      setAttempt((n) => n + 1);
    },
    exists: (t, publisher, gradeNum) => !!find(t, publisher, gradeNum),
  };
}
