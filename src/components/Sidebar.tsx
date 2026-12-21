import type { User } from 'firebase/auth';
import {
  Clock,
  FolderOpen,
  HardDrive,
  Link2,
  LogOut,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import type { NavSection, StorageEngine, Workspace } from '../types/nas';
import type { OneDriveQuota } from '../lib/onedriveStorage';
import type { LocalHealthState, LocalStatus, StorageMode } from '../lib/localServerApi';
import { formatBytes } from '../lib/validation';
import { BAM_ONEDRIVE_ROOT_FOLDER, BAM_STORAGE_LIMIT_BYTES } from '../lib/bamConfig';
import { InstallAppButton } from './InstallAppButton';
import { StorageModeSwitch } from './StorageModeSwitch';
import { APP_VERSION } from '../lib/version';

interface SidebarProps {
  user: User;
  activeWorkspace: Workspace | null;
  activeNav: NavSection;
  onSelectNav: (nav: NavSection) => void;
  onSignOut: () => void;
  storageEngine?: StorageEngine;
  storageUsage?: {
    usedBytes: number;
    limitBytes: number;
    percent: number;
    remainingBytes?: number;
    oneDriveDriveQuota?: OneDriveQuota | null;
  };
  counts: {
    allFiles: number;
    starred: number;
    trash: number;
    shares: number;
  };
  mobileOpen: boolean;
  onCloseMobile: () => void;
  /** 저장소 모드: OneDrive(기본) | 내 PC(D:\BamNAS) */
  storageMode?: StorageMode;
  onChangeStorageMode?: (mode: StorageMode) => void;
  /** 내 PC 서버 연결 상태 (배지) */
  localHealth?: LocalHealthState;
  /** 내 PC 서버 상태 요약 (사이드바 용량 표시용) */
  localStatus?: LocalStatus | null;
}

// 앱 아이콘(public/icon-192.png) — 안드로이드 앱 아이콘·브라우저 탭 파비콘과 같은 이미지
const BAM_LOGO_URL = `${import.meta.env.BASE_URL}icon-192.png`;

const LIMIT_GB = Math.round(BAM_STORAGE_LIMIT_BYTES / (1024 * 1024 * 1024));

export function Sidebar({
  user,
  activeWorkspace,
  activeNav,
  onSelectNav,
  onSignOut,
  storageEngine = 'firebase_inline',
  storageUsage,
  counts,
  mobileOpen,
  onCloseMobile,
  storageMode = 'onedrive',
  onChangeStorageMode,
  localHealth = 'unknown',
  localStatus = null,
}: SidebarProps) {
  const isLocalMode = storageMode === 'local';
  const engineLabel = isLocalMode
    ? '💻 내 PC · D:\\BamNAS'
    : storageEngine === 'onedrive'
      ? `Microsoft OneDrive · ${BAM_ONEDRIVE_ROOT_FOLDER}`
      : storageEngine === 'r2'
        ? 'Cloudflare R2'
        : storageEngine === 'github'
          ? 'GitHub 연동됨'
          : '빠른 저장 모드';

  const displayCounts = isLocalMode
    ? {
        allFiles: localStatus?.counts.files ?? 0,
        starred: 0,
        trash: localStatus?.counts.trashed ?? 0,
        shares: 0,
      }
    : counts;

  const driveItems: { id: NavSection; label: string; icon: typeof FolderOpen; count?: number }[] =
    isLocalMode
      ? [
          { id: 'drive', label: '전체 파일', icon: FolderOpen, count: displayCounts.allFiles },
          { id: 'trash', label: '휴지통', icon: Trash2, count: displayCounts.trash },
        ]
      : [
          { id: 'drive', label: '전체 파일', icon: FolderOpen, count: displayCounts.allFiles },
          { id: 'recent', label: '최근 파일', icon: Clock },
          { id: 'starred', label: '중요 파일', icon: Star, count: displayCounts.starred },
          { id: 'shares', label: '공유 링크', icon: Link2, count: displayCounts.shares },
          { id: 'trash', label: '휴지통', icon: Trash2, count: displayCounts.trash },
        ];

  const adminItems: { id: NavSection; label: string; icon: typeof HardDrive }[] = isLocalMode
    ? []
    : [{ id: 'storage', label: '저장소 상태', icon: HardDrive }];

  // 내 PC 모드 용량 요약 — 실제 드라이브(localStatus.disk) 기준,
  // disk 가 없으면(구버전 서버) D:\BamNAS 사용량/상한으로 폴백합니다.
  const localUsedBytes = localStatus?.usage.used_bytes ?? 0;
  const localLimitBytes = localStatus?.usage.limit_bytes ?? BAM_STORAGE_LIMIT_BYTES;
  const localLimitGb = localStatus?.usage.limit_gb ?? Math.round(localLimitBytes / (1024 * 1024 * 1024));
  const localRemainingBytes =
    localStatus?.usage.remaining_bytes ?? Math.max(0, localLimitBytes - localUsedBytes);
  const localDisk = localStatus?.disk ?? null;
  const hasLocalDisk = Boolean(localDisk && localDisk.total_bytes > 0);
  const localDriveLabel = localStatus?.drive || 'D:';
  const localDiskTotalBytes = hasLocalDisk && localDisk ? localDisk.total_bytes : 0;
  const localDiskFreeBytes = hasLocalDisk && localDisk ? localDisk.free_bytes : 0;
  const localDiskUsedBytes = hasLocalDisk ? Math.max(0, localDiskTotalBytes - localDiskFreeBytes) : 0;
  const localPercent = hasLocalDisk
    ? Math.min(100, (localDiskUsedBytes / localDiskTotalBytes) * 100)
    : localStatus?.usage.percent ??
      (localLimitBytes > 0 ? Math.min(100, (localUsedBytes / localLimitBytes) * 100) : 0);

  const content = (
    <aside className="w-[280px] h-full bg-white border-r border-violet-100 flex flex-col select-none">
      {/* Brand Header */}
      <div className="h-14 px-4 border-b border-violet-100 flex items-center justify-between gap-2 shrink-0 bg-gradient-to-r from-violet-50 to-white">
        <span className="flex items-center gap-2 min-w-0">
          <img
            src={BAM_LOGO_URL}
            alt=""
            aria-hidden="true"
            className="w-7 h-7 rounded-lg shrink-0 shadow-sm shadow-violet-200"
          />
          <span className="flex items-baseline gap-1.5 min-w-0">
            <span className="text-lg font-extrabold tracking-tight text-violet-950 truncate">밤</span>
            <span className="text-[10px] font-semibold text-violet-500 whitespace-nowrap">개인 저장소</span>
          </span>
        </span>
        <div className="flex items-center gap-1 shrink-0">
          <InstallAppButton variant="sidebar" />
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="메뉴 닫기"
            className="lg:hidden p-1.5 text-slate-500 hover:text-violet-900 rounded-md"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Personal Workspace (fixed) + 저장소 모드 전환 */}
      <div className="p-3 border-b border-violet-100 space-y-2">
        <div className="w-full px-3 py-2 text-left rounded-xl border border-violet-200 bg-violet-50/70">
          <p className="text-sm font-semibold text-violet-950 truncate">
            {activeWorkspace?.name || '밤'}
          </p>
          <p className="text-xs text-violet-600/80 truncate mt-0.5">
            도범님 전용
            {isLocalMode
              ? ` · ${engineLabel}`
              : activeWorkspace
                ? ` · ${activeWorkspace.githubConnected ? engineLabel : '빠른 저장 모드'}`
                : ''}
          </p>
        </div>
        {onChangeStorageMode && (
          <StorageModeSwitch
            mode={storageMode}
            onChange={onChangeStorageMode}
            health={localHealth}
          />
        )}
      </div>

      {/* Primary Navigation */}
      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        <div className="space-y-0.5">
          {driveItems.map((item) => {
            const Icon = item.icon;
            const active = activeNav === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectNav(item.id);
                  onCloseMobile();
                }}
                className={`w-full px-3 py-2 rounded-lg text-sm flex items-center justify-between transition-colors ${
                  active
                    ? 'bg-violet-600 text-white font-medium shadow-sm shadow-violet-200'
                    : 'text-slate-700 hover:bg-violet-50'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-white' : 'text-violet-400'}`} />
                  <span className="truncate">{item.label}</span>
                </span>
                {typeof item.count === 'number' && item.count > 0 && (
                  <span
                    className={`text-xs font-mono tabular-nums ${
                      active ? 'text-violet-100' : 'text-slate-400'
                    }`}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {adminItems.length > 0 && (
        <div className="pt-4 border-t border-violet-100 space-y-0.5">
          <div className="px-3 pb-1.5 text-xs font-medium text-violet-400">저장소</div>
          {adminItems.map((item) => {
            const Icon = item.icon;
            const active = activeNav === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectNav(item.id);
                  onCloseMobile();
                }}
                className={`w-full px-3 py-2 rounded-lg text-sm flex items-center justify-between transition-colors ${
                  active
                    ? 'bg-violet-600 text-white font-medium shadow-sm shadow-violet-200'
                    : 'text-slate-700 hover:bg-violet-50'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-white' : 'text-violet-400'}`} />
                  <span className="truncate">{item.label}</span>
                </span>
              </button>
            );
          })}
        </div>
        )}
      </nav>

      {/* Real Storage Summary */}
      {activeWorkspace && isLocalMode && (
        <div className="px-4 py-3.5 border-t border-violet-100 bg-violet-50/50">
          <div className="flex items-center justify-between text-xs mb-1.5 gap-2">
            <span className="font-medium text-violet-900 flex items-center gap-1.5 shrink-0">
              <HardDrive className="w-3.5 h-3.5 text-violet-500" />
              {localStatus && hasLocalDisk ? `${localDriveLabel} 드라이브` : '내 PC 저장소'}
            </span>
            <span className="font-mono tabular-nums text-violet-800 whitespace-nowrap">
              {localStatus
                ? hasLocalDisk
                  ? `${formatBytes(localDiskUsedBytes)} / ${formatBytes(localDiskTotalBytes)}`
                  : `${formatBytes(localUsedBytes)} / ${localLimitGb} GB`
                : localHealth === 'offline'
                  ? '연결 안 됨'
                  : '확인 중...'}
            </span>
          </div>
          {localStatus && (
            <div className="h-1.5 w-full rounded-full bg-violet-100 overflow-hidden mb-1.5">
              <div
                className={`h-full rounded-full transition-all ${
                  localPercent >= 100
                    ? 'bg-red-500'
                    : localPercent >= 80
                      ? 'bg-amber-500'
                      : 'bg-violet-500'
                }`}
                style={{ width: `${Math.max(2, Math.min(100, localPercent))}%` }}
              />
            </div>
          )}
          <p className="text-[11px] text-violet-700/70 truncate">
            {localStatus
              ? hasLocalDisk
                ? `D:\\BamNAS 사용 ${formatBytes(localUsedBytes)} · ${localDriveLabel} 남은 여유 ${formatBytes(localDiskFreeBytes)}`
                : `D:\\BamNAS · 남은 여유 ${formatBytes(localRemainingBytes)}`
              : localHealth === 'offline'
                ? '실행.bat을 실행한 뒤 다시 확인해 주세요'
                : 'D:\\BamNAS 연결을 확인하고 있어요'}
          </p>
          {localStatus?.disk && !hasLocalDisk && (
            <p className="text-[11px] text-violet-400 truncate mt-0.5">
              {localDriveLabel} 여유 공간 {formatBytes(localStatus.disk.free_bytes)} /{' '}
              {formatBytes(localStatus.disk.total_bytes)}
            </p>
          )}
        </div>
      )}
      {activeWorkspace && !isLocalMode && (
        <div className="px-4 py-3.5 border-t border-violet-100 bg-violet-50/50">
          <div className="flex items-center justify-between text-xs mb-1.5">
            <span className="font-medium text-violet-900 flex items-center gap-1.5">
              <HardDrive className="w-3.5 h-3.5 text-violet-500" />
              저장소 현황
            </span>
            <span className="font-mono tabular-nums text-violet-800">
              {storageEngine === 'onedrive' && storageUsage
                ? `${formatBytes(storageUsage.usedBytes)} / ${LIMIT_GB} GB`
                : storageEngine === 'r2' && storageUsage
                  ? `${formatBytes(storageUsage.usedBytes)} / 9 GB`
                  : formatBytes(Math.max(0, activeWorkspace.totalBytes))}
            </span>
          </div>
          {(storageEngine === 'r2' || storageEngine === 'onedrive') && storageUsage && (
            <div className="h-1.5 w-full rounded-full bg-violet-100 overflow-hidden mb-1.5">
              <div
                className={`h-full rounded-full transition-all ${
                  storageUsage.percent >= 100
                    ? 'bg-red-500'
                    : storageUsage.percent >= 80
                      ? 'bg-amber-500'
                      : 'bg-violet-500'
                }`}
                style={{ width: `${Math.max(2, storageUsage.percent)}%` }}
              />
            </div>
          )}
          <p className="text-[11px] text-violet-700/70 truncate">
            {storageEngine === 'onedrive'
              ? `OneDrive ${BAM_ONEDRIVE_ROOT_FOLDER} · 남은 여유 ${formatBytes(
                  storageUsage?.remainingBytes ??
                    Math.max(0, BAM_STORAGE_LIMIT_BYTES - (storageUsage?.usedBytes ?? 0))
                )}`
              : storageEngine === 'r2'
                ? `R2 무료 상한 9GB · ${activeWorkspace.githubRepoLabel || 'teamvault-nas'}`
                : activeWorkspace.githubConnected
                  ? `GitHub · ${activeWorkspace.githubRepoLabel}`
                  : 'Firebase 빠른 저장소 · 파일당 500KB'}
          </p>
          {storageEngine === 'onedrive' && storageUsage?.oneDriveDriveQuota && (
            <p className="text-[11px] text-violet-400 truncate mt-0.5">
              OneDrive 전체 남은 용량 {formatBytes(storageUsage.oneDriveDriveQuota.remaining)} /{' '}
              {formatBytes(storageUsage.oneDriveDriveQuota.total)}
            </p>
          )}
          {!activeWorkspace.githubConnected && (
            <button
              type="button"
              onClick={() => {
                onSelectNav('storage');
                onCloseMobile();
              }}
              className="mt-2 text-xs font-medium text-violet-600 hover:text-violet-700 transition-colors"
            >
              저장소 상태 보기 →
            </button>
          )}
        </div>
      )}

      {/* User Account Footer */}
      <div className="p-3 border-t border-violet-100 flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-2.5 min-w-0">
          {user.photoURL ? (
            <img
              src={user.photoURL}
              alt={user.displayName || '사용자'}
              referrerPolicy="no-referrer"
              className="w-8 h-8 rounded-full object-cover border border-violet-200 shrink-0"
            />
          ) : (
            <div className="w-8 h-8 rounded-full bg-violet-100 text-violet-700 text-xs font-semibold flex items-center justify-center shrink-0">
              {(user.displayName || user.email || 'B').charAt(0).toUpperCase()}
            </div>
          )}
          <div className="min-w-0">
            <p className="text-xs font-semibold text-violet-950 truncate">
              {user.displayName || '도범님'}
            </p>
            <p className="text-[11px] text-slate-500 truncate">{user.email}</p>
          </div>
        </div>
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onSignOut}
            title="로그아웃"
            aria-label="로그아웃"
            className="p-2 text-slate-500 hover:text-violet-800 hover:bg-violet-50 rounded-lg transition-colors shrink-0"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* 버전 표시 — 사이드바 맨 아래에만 (모바일 상단 헤더·브랜드 옆 금지) */}
      <div className="px-4 pb-2 text-[11px] text-slate-400 text-right select-none">
        버전 {APP_VERSION}
      </div>
    </aside>
  );

  return (
    <>
      <div className="hidden lg:block h-screen sticky top-0 shrink-0">{content}</div>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div className="fixed inset-0 bg-violet-950/40" onClick={onCloseMobile} />
          <div className="relative z-10 h-full">{content}</div>
        </div>
      )}
    </>
  );
}
