import { Loader2 } from 'lucide-react';
import type { LocalHealthState, StorageMode } from '../lib/localServerApi';

interface StorageModeSwitchProps {
  mode: StorageMode;
  onChange: (mode: StorageMode) => void;
  /** 내 PC 서버 연결 상태 (GET /api/health 결과) */
  health?: LocalHealthState;
  /** 모바일 상단 헤더용 한 줄 배치 */
  compact?: boolean;
  className?: string;
}

/** 연보라 톤 온라인/오프라인 배지 (내 PC 모드에서만 표시) */
export function LocalHealthBadge({
  health,
  compact = false,
}: {
  health: LocalHealthState;
  compact?: boolean;
}) {
  const base = `inline-flex items-center gap-1 font-semibold rounded-full border whitespace-nowrap ${
    compact ? 'text-[10px] px-1.5 py-0.5' : 'text-[10px] px-2 py-0.5'
  }`;
  if (health === 'online') {
    return (
      <span className={`${base} text-emerald-700 bg-emerald-50 border-emerald-200`} role="status">
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
        온라인
      </span>
    );
  }
  if (health === 'offline') {
    return (
      <span className={`${base} text-rose-700 bg-rose-50 border-rose-200`} role="status">
        <span className="w-1.5 h-1.5 rounded-full bg-rose-500" aria-hidden="true" />
        오프라인
      </span>
    );
  }
  if (health === 'checking') {
    return (
      <span className={`${base} text-violet-700 bg-violet-50 border-violet-200`} role="status">
        <Loader2 className="w-2.5 h-2.5 animate-spin" />
        확인 중
      </span>
    );
  }
  return (
    <span className={`${base} text-slate-600 bg-slate-50 border-slate-200`} role="status">
      <span className="w-1.5 h-1.5 rounded-full bg-slate-400" aria-hidden="true" />
      확인 전
    </span>
  );
}

/**
 * 저장소 모드 전환 탭 — ☁️ OneDrive (200GB) | 💻 내 PC (D:)
 * 사이드바(세로 배치)와 모바일 상단 헤더(compact 한 줄)에서 함께 씁니다.
 */
export function StorageModeSwitch({
  mode,
  onChange,
  health = 'unknown',
  compact = false,
  className = '',
}: StorageModeSwitchProps) {
  const localActive = mode === 'local';

  const tabBase =
    'inline-flex items-center justify-center gap-1 rounded-lg font-semibold transition-colors whitespace-nowrap min-w-0';
  const activeTab = 'bg-white text-violet-900 shadow-sm ring-1 ring-violet-200';
  const idleTab = 'text-violet-600/80 hover:bg-white/60 hover:text-violet-900';

  return (
    <div
      className={
        compact
          ? `flex items-center gap-2 min-w-0 ${className}`
          : `flex flex-col gap-1.5 ${className}`
      }
    >
      <div
        role="tablist"
        aria-label="저장소 모드 선택"
        className={`flex items-center gap-1 p-1 bg-violet-100/70 border border-violet-200/70 rounded-xl ${
          compact ? 'flex-1 min-w-0' : 'w-full'
        }`}
      >
        <button
          type="button"
          role="tab"
          aria-selected={!localActive}
          aria-label="OneDrive (Bam-NAS · 200GB) 모드"
          onClick={() => onChange('onedrive')}
          title="☁️ OneDrive (Bam-NAS · 200GB) — 밖에서도 언제나 사용"
          className={`${tabBase} flex-[1.5] text-[11px] px-2 py-1.5 ${!localActive ? activeTab : idleTab}`}
        >
          <span aria-hidden="true">☁️</span>
          <span className="truncate">OneDrive (200GB)</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={localActive}
          aria-label="내 PC (D:\\BamNAS) 모드"
          onClick={() => onChange('local')}
          title="💻 내 PC (D:\\BamNAS) — 집 PC가 켜져 있을 때 로컬 서버로 연결"
          className={`${tabBase} flex-1 text-[11px] px-2 py-1.5 ${localActive ? activeTab : idleTab}`}
        >
          <span aria-hidden="true">💻</span>
          <span className="truncate">내 PC (D:)</span>
        </button>
      </div>

      {localActive && !compact && (
        <div className="flex items-center justify-between gap-1.5 px-0.5">
          <LocalHealthBadge health={health} />
          <span className="text-[10px] text-violet-500/80 truncate">D:\BamNAS</span>
        </div>
      )}
      {localActive && compact && <LocalHealthBadge health={health} compact />}
    </div>
  );
}
