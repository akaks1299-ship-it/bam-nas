import type { NavSection } from '../types/nas';
import type { StorageMode } from './localServerApi';

/**
 * 밤(Bam-NAS) 화면 히스토리 상태 — 브라우저/안드로이드 뒤로 가기(popstate) 연동용.
 *
 * window.history.state 에 "지금 어떤 화면인지"를 통째로 담아 두고,
 *  · 폴더 진입·화면 이동·미리보기 열기 → pushState (새 기록)
 *  · X·뒤로 가기 버튼으로 닫기 → history.back() (쌓은 기록을 벗겨 냄)
 *  · popstate → state 대로 화면을 복원 (복원 중에는 절대 다시 push 하지 않음)
 * 규칙으로 동작합니다.
 *
 * step 은 history 항목이 쌓인 상대 위치입니다. push 할 때마다 1 증가하고
 * replace 할 때는 유지되므로, `target.step - cur.step` 이 곧 뒤로 가야 할 칸 수가 됩니다.
 * (앞으로 가기 기록이 잘려도 상대 거리는 그대로라 조상 폴더로 정확히 go() 할 수 있습니다.)
 */
export interface BamHistoryTrailEntry {
  /** 내 PC 폴더 절대 경로 ('' = 루트) */
  path: string;
  step: number;
}

export interface BamHistoryViewEntry {
  /** App 소유 화면 키 (mode|nav|folderId|nodeId) */
  key: string;
  step: number;
}

export interface BamHistoryState {
  __bam: true;
  mode: StorageMode;
  nav: NavSection;
  workspaceId: string | null;
  /** OneDrive: 현재 폴더 id */
  folderId: string;
  /** OneDrive: 상세/미리보기 패널에 열린 노드 id (없으면 null) */
  nodeId: string | null;
  /** 내 PC: 현재 폴더 경로 ('' = D:\\BamNAS 루트) */
  localPath: string;
  /** 내 PC: 미리보기로 열린 항목 경로 (정보용) */
  localPreviewPath: string | null;
  /** 내 PC: 이 기록 줄기에서 지나온 폴더 경로 목록 (뒤로 가기 버튼·빵부스러기용) */
  localTrail: BamHistoryTrailEntry[];
  /** App: 지나온 화면 키 목록 (폴더로 돌아가는 뒤로 가기·빵부스러기용) */
  viewTrail: BamHistoryViewEntry[];
  /** 이 항목 위에 열려 있는 오버레이(모달·드로어·미리보기) 키. 없으면 null */
  overlay: string | null;
  /** history 상대 위치 (push 마다 +1) */
  step: number;
}

export function isBamHistoryState(value: unknown): value is BamHistoryState {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<BamHistoryState>;
  return (
    v.__bam === true &&
    (v.mode === 'onedrive' || v.mode === 'local') &&
    typeof v.nav === 'string' &&
    typeof v.step === 'number' &&
    Number.isFinite(v.step) &&
    typeof v.localPath === 'string'
  );
}

export function readBamHistoryState(): BamHistoryState | null {
  if (typeof window === 'undefined') return null;
  return isBamHistoryState(window.history.state) ? window.history.state : null;
}

/** 현재 항목을 교체(replace)하거나 새 항목으로 쌓습니다(push). URL 쿼리(?v=7 등)는 그대로 유지됩니다. */
export function writeBamHistory(state: BamHistoryState, how: 'push' | 'replace'): void {
  if (typeof window === 'undefined') return;
  if (how === 'replace') window.history.replaceState(state, '');
  else window.history.pushState(state, '');
}

export function viewKeyOf(mode: StorageMode, nav: NavSection, folderId: string, nodeId: string | null): string {
  return mode === 'onedrive'
    ? `onedrive|${nav}|${folderId}|${nodeId ?? ''}`
    : `local|${nav}`;
}

/* ── history.go / history.back() 예약 추적 ─────────────────────────────
 * 오버레이를 UI 로 닫으면서 화면도 함께 바뀌는 경우(예: 상세 패널의 이동 모달에서 이동 완료),
 * 부모(App)의 화면 동기화와 오버레이 훅이 같은 커밋에서 각각 history.back()/go() 를 불러
 * 두 번 되돌아가는 일을 막기 위한 공용 카운터입니다. popstate 가 오면 하나씩 풀립니다. */
let traversalPending = 0;
let popWatcherInstalled = false;

function ensurePopWatcher(): void {
  if (popWatcherInstalled || typeof window === 'undefined') return;
  popWatcherInstalled = true;
  window.addEventListener('popstate', () => {
    if (traversalPending > 0) traversalPending -= 1;
  });
}

export function markTraversalPending(): void {
  ensurePopWatcher();
  traversalPending += 1;
}

export function isTraversalPending(): boolean {
  return traversalPending > 0;
}

export function resetTraversalPending(): void {
  traversalPending = 0;
}
