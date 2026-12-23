/**
 * 目前這一冊課本的闖關進度，以及「記下一次闖關」的函式。
 * 進度從哪裡來（個人化紀錄或 localStorage）的說明在 progress.ts。
 */
import { useCallback, useEffect, useState } from "react";
import { usePersonalization } from "../personalization/PersonalizationContext";
import { listByProfile } from "../storage/sessionStore";
import {
  applyAttempt,
  EMPTY_JOURNEY,
  journeyFromSessions,
  loadSharedJourney,
  saveSharedJourney,
  type Attempt,
  type Journey,
} from "./progress";

export interface JourneyHandle {
  journey: Journey;
  /** 還在讀個人化紀錄 */
  loading: boolean;
  /** 記下一次闖關，回傳記完之後的進度（成績畫面要拿它和之前的進度比較） */
  record: (attempt: Attempt) => Journey;
}

export function useJourney(gradeId: string): JourneyHandle {
  const { enabled, activeProfile } = usePersonalization();
  const profileId = enabled ? activeProfile?.id ?? null : null;
  // 開了個人化但還沒選小朋友：不能闖關，也不顯示別人的進度
  const waitingForProfile = enabled && !profileId;

  const [state, setState] = useState<{ source: string; journey: Journey } | null>(null);
  const source = `${profileId ?? (waitingForProfile ? "none" : "shared")}|${gradeId}`;

  useEffect(() => {
    if (!gradeId) return;
    if (waitingForProfile) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setState({ source, journey: EMPTY_JOURNEY });
      return;
    }
    if (!profileId) {
      setState({ source, journey: loadSharedJourney(gradeId) });
      return;
    }
    let alive = true;
    listByProfile(profileId)
      .then((sessions) => {
        if (alive) setState({ source, journey: journeyFromSessions(sessions, gradeId) });
      })
      .catch((err) => {
        console.warn("讀不到練習紀錄，地圖先當成還沒玩過", err);
        if (alive) setState({ source, journey: EMPTY_JOURNEY });
      });
    return () => {
      alive = false;
    };
  }, [gradeId, profileId, waitingForProfile, source]);

  const current = state?.source === source ? state.journey : null;

  const record = useCallback(
    (attempt: Attempt): Journey => {
      const next = applyAttempt(current ?? EMPTY_JOURNEY, attempt);
      // 選了小朋友時，這一次練習已經由 recordSession 寫進 IndexedDB，下次打開會算出同樣的結果；
      // 這裡只更新畫面上的進度。沒開個人化才寫 localStorage。
      if (!profileId && !waitingForProfile) saveSharedJourney(gradeId, next);
      setState({ source, journey: next });
      return next;
    },
    [current, gradeId, profileId, waitingForProfile, source],
  );

  return { journey: current ?? EMPTY_JOURNEY, loading: current === null, record };
}
