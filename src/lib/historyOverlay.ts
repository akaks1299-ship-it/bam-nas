import { useEffect, useRef } from 'react';
import {
  isBamHistoryState,
  isTraversalPending,
  markTraversalPending,
  readBamHistoryState,
  type BamHistoryState,
} from './appHistory';

/**
 * 모달·시트·드로어 같은 오버레이를 브라우저 뒤로 가기와 연결합니다.
 *
 *  · open 이 false → true : 현재 화면 기록 위에 오버레이 기록을 하나 쌓습니다(overlay 키).
 *  · UI(X·취소·바깥 클릭)로 open 이 true → false : 쌓아 둔 오버레이 기록을 history.back() 으로 벗겨 냅니다.
 *    (replaceState 로 덮으면 같은 화면이 두 번 남아 "유령 뒤로 가기"가 생깁니다.)
 *  · 브라우저/폰 뒤로 가기로 popstate 가 오면 오버레이만 닫습니다. (이때는 다시 back() 하지 않음)
 *
 * 이미 열린 오버레이(예: 상세 패널) 위에 또 오버레이를 열면 키만 바뀐 항목이 하나 더 쌓이고,
 * 뒤로 가기를 한 번 누르면 그 오버레이만 닫혀 아래 화면이 유지됩니다.
 */
export function useHistoryOverlay(
  key: string,
  open: boolean,
  onBackClose: () => void,
  options?: {
    active?: boolean;
    patch?: () => Partial<BamHistoryState> | null;
  }
): void {
  const active = options?.active ?? true;
  const openRef = useRef(open);
  openRef.current = open;
  const closeRef = useRef(onBackClose);
  closeRef.current = onBackClose;
  const patchRef = useRef(options?.patch);
  patchRef.current = options?.patch;

  const wasOpenRef = useRef(open);
  const pushedRef = useRef(false);
  const skipBackRef = useRef(false);

  // open 상태 변화 → 기록 쌓기 / UI 닫기 시 기록 벗기기
  useEffect(() => {
    if (!active) {
      wasOpenRef.current = open;
      if (!open) pushedRef.current = false;
      return;
    }
    if (open && !wasOpenRef.current) {
      const cur = readBamHistoryState();
      if (cur && cur.overlay !== key) {
        const next: BamHistoryState = {
          ...cur,
          ...(patchRef.current?.() ?? {}),
          overlay: key,
          step: cur.step + 1,
        };
        window.history.pushState(next, '');
        pushedRef.current = true;
      } else if (cur) {
        pushedRef.current = cur.overlay === key;
      }
    } else if (!open && wasOpenRef.current) {
      if (skipBackRef.current) {
        skipBackRef.current = false;
      } else if (
        pushedRef.current &&
        !isTraversalPending() &&
        readBamHistoryState()?.overlay === key
      ) {
        // UI 로 닫았습니다 → 이 오버레이 항목을 벗겨 내고 아래 화면 기록으로 되돌립니다.
        markTraversalPending();
        window.history.back();
      }
      pushedRef.current = false;
    }
    wasOpenRef.current = open;
  }, [open, active, key]);

  // 뒤로 가기(popstate)로 오버레이 항목을 벗어나면 오버레이만 닫습니다.
  useEffect(() => {
    if (!active) return;
    const handlePop = (event: PopStateEvent) => {
      if (!openRef.current) return;
      const st = event.state;
      if (!isBamHistoryState(st) || st.overlay !== key) {
        skipBackRef.current = true;
        pushedRef.current = false;
        closeRef.current();
      }
    };
    window.addEventListener('popstate', handlePop);
    return () => window.removeEventListener('popstate', handlePop);
  }, [active, key]);
}
