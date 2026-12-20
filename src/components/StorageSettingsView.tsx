import React, { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  CheckCircle2,
  Cloud,
  HardDrive,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type {
  ActivityLog,
  GitHubStorageConfig,
  NasNode,
  Workspace,
  WorkspaceRole,
} from '../types/nas';
import {
  DEFAULT_ONEDRIVE_ROOT_FOLDER,
  DEFAULT_ONEDRIVE_WORKER_URL,
  fetchOneDriveStatus,
  isOneDriveNode,
  oneDriveQuotaState,
  oneDriveUsageBytes,
  type OneDriveStatus,
} from '../lib/onedriveStorage';
import { formatBytes, formatTimestamp } from '../lib/validation';
import {
  BAM_ALLOWED_EMAIL,
  BAM_ONEDRIVE_ROOT_FOLDER,
  BAM_STORAGE_LIMIT_BYTES,
} from '../lib/bamConfig';

interface StorageSettingsViewProps {
  workspace: Workspace;
  user: User;
  currentRole: WorkspaceRole | null;
  githubConfig: GitHubStorageConfig | null;
  nodes: NasNode[];
  activities: ActivityLog[];
  onToast: (msg: string, tone?: 'default' | 'error') => void;
}

const LIMIT_GB = Math.round(BAM_STORAGE_LIMIT_BYTES / (1024 * 1024 * 1024));

/**
 * 밤 — 저장소 상태 화면 (도범님 개인 전용)
 * Microsoft OneDrive 루트의 `Bam-NAS` 폴더 한 곳만 사용합니다. 저장 상한은 400GB 입니다.
 * (기존 경남회관 NAS 의 TeamVault-NAS 폴더 · R2 · GitHub 저장소와는 완전히 분리)
 */
export function StorageSettingsView({
  githubConfig,
  nodes,
  activities,
  onToast,
}: StorageSettingsViewProps) {
  const workerUrl = (githubConfig?.accessToken || DEFAULT_ONEDRIVE_WORKER_URL).trim();
  const rootFolder = githubConfig?.repo || DEFAULT_ONEDRIVE_ROOT_FOLDER || BAM_ONEDRIVE_ROOT_FOLDER;

  const [status, setStatus] = useState<OneDriveStatus | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  const loadStatus = async (announce = false) => {
    const res = await fetchOneDriveStatus(workerUrl);
    setStatus(res);
    if (announce) {
      if (res.ok && res.connected) {
        setTestResult({
          ok: true,
          message: `Microsoft OneDrive 연결 확인 · ${res.ownerName || res.ownerEmail || 'Microsoft 계정'} · 실제 남은 용량 ${formatBytes(
            res.quota?.remaining || 0
          )} / ${formatBytes(res.quota?.total || 0)} · 저장 폴더 ${res.rootFolder || rootFolder}`,
        });
        onToast('Microsoft OneDrive 연결이 정상입니다.');
      } else {
        setTestResult({
          ok: false,
          message: res.error || 'OneDrive 연결 상태를 확인하지 못했습니다.',
        });
        onToast('OneDrive 연결 상태를 확인해 주세요.', 'error');
      }
    }
  };

  useEffect(() => {
    let cancelled = false;
    fetchOneDriveStatus(workerUrl).then((res) => {
      if (!cancelled) setStatus(res);
    });
    return () => {
      cancelled = true;
    };
    // workerUrl 이 바뀔 때만 다시 확인합니다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workerUrl]);

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      await loadStatus(true);
    } finally {
      setTesting(false);
    }
  };

  const activeFiles = nodes.filter((n) => n.type === 'file' && !n.isTrashed);
  const odUsage = oneDriveQuotaState(oneDriveUsageBytes(nodes), 0);
  const odFileCount = activeFiles.filter((n) => isOneDriveNode(n)).length;
  const odDriveQuota = status?.connected ? status.quota : null;
  const workspaceFileBytes = activeFiles.reduce((sum, n) => sum + Math.max(0, n.size || 0), 0);

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="px-6 py-5 bg-white border-b border-violet-100">
        <h1 className="text-lg font-semibold text-violet-950 flex items-center gap-2">
          <Cloud className="w-5 h-5 text-violet-500" />
          저장소 상태 · Microsoft OneDrive
        </h1>
        <p className="text-xs text-slate-500 mt-1">
          밤의 파일은 도범님 개인 OneDrive의{' '}
          <strong className="text-violet-700 font-mono">{BAM_ONEDRIVE_ROOT_FOLDER}</strong> 폴더에만
          저장됩니다. 저장 상한은 <strong className="text-violet-700">{LIMIT_GB}GB</strong>이며, 넘는 업로드는
          자동으로 차단됩니다.
        </p>
      </div>

      <div className="p-6 max-w-5xl space-y-6">
        {/* Flat KPI Row */}
        <div className="bg-white border border-violet-100 rounded-xl grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-violet-100">
          <div className="p-5">
            <p className="text-xs text-slate-500 mb-1">현재 파일 저장 엔진</p>
            <p className="text-base font-semibold text-violet-950 flex items-center gap-2">
              <Cloud className="w-4 h-4 text-violet-600 shrink-0" />
              <span className="truncate">Microsoft OneDrive</span>
            </p>
            <p className="text-xs text-slate-500 mt-1">
              저장 폴더 <span className="font-mono text-violet-700">{rootFolder}</span> · 저장 상한 {LIMIT_GB}GB
            </p>
          </div>

          <div className="p-5">
            <p className="text-xs text-slate-500 mb-1">밤 누적 파일</p>
            <p className="text-xl font-bold font-mono tabular-nums text-violet-950">
              {activeFiles.length}개 · {formatBytes(Math.max(0, workspaceFileBytes))}
            </p>
            <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
              OneDrive {odFileCount}개 (휴지통 제외)
            </p>
          </div>

          <div className="p-5">
            <p className="text-xs text-slate-500 mb-1">밤 저장 상한</p>
            <p className="text-xl font-bold font-mono tabular-nums text-violet-950">
              {formatBytes(odUsage.usedBytes)} / {LIMIT_GB} GB
            </p>
            <div className="mt-2 h-1.5 w-full rounded-full bg-violet-100 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${
                  odUsage.percent >= 100
                    ? 'bg-red-500'
                    : odUsage.percent >= 80
                      ? 'bg-amber-500'
                      : 'bg-violet-500'
                }`}
                style={{ width: `${Math.max(2, odUsage.percent)}%` }}
              />
            </div>
            <p className="text-xs text-slate-500 mt-1.5">
              남은 여유 {formatBytes(odUsage.remainingBytes)} · {LIMIT_GB}GB에서 업로드 차단
            </p>
          </div>
        </div>

        {/* OneDrive connection status */}
        <div className="bg-white border border-violet-100 rounded-xl p-6">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
            <div>
              <h2 className="text-sm font-semibold text-violet-950 flex items-center gap-2">
                <Cloud className="w-4 h-4 text-violet-600" />
                Microsoft OneDrive 연결 상태
                {status?.connected ? (
                  <span className="px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded">
                    연결됨
                  </span>
                ) : (
                  <span className="px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 bg-slate-100 border border-slate-200 rounded">
                    확인 중
                  </span>
                )}
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                밤 전용 Worker(<span className="font-mono">{workerUrl}</span>)가 Firebase 로그인 토큰을 확인한 뒤
                Microsoft Graph 업로드 세션·다운로드 URL만 발급합니다. Microsoft OAuth 토큰은 Worker에만 있습니다.
              </p>
            </div>
          </div>

          <div className="mb-4">
            {status?.connected ? (
              <div className="p-3 rounded-lg text-xs flex items-start gap-2 border bg-emerald-50 border-emerald-200 text-emerald-900">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <span>
                  Microsoft OneDrive 연결됨 · {status.ownerName || status.ownerEmail || 'Microsoft 계정'}
                  {status.ownerEmail && status.ownerName ? ` (${status.ownerEmail})` : ''} · 실제 드라이브{' '}
                  {formatBytes(status.quota?.used || 0)} / {formatBytes(status.quota?.total || 0)} 사용 · 남은{' '}
                  {formatBytes(status.quota?.remaining || 0)}
                </span>
              </div>
            ) : status ? (
              <div className="p-3 rounded-lg text-xs flex items-start gap-2 border bg-amber-50 border-amber-200 text-amber-900">
                <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  OneDrive 연결을 확인하지 못했습니다. {status.error ? `(${status.error})` : ''} 잠시 후 다시
                  [연결 테스트]를 눌러 주세요.
                </span>
              </div>
            ) : (
              <div className="p-3 rounded-lg text-xs flex items-start gap-2 border bg-slate-50 border-slate-200 text-slate-600">
                <RefreshCw className="w-4 h-4 text-violet-400 shrink-0 mt-0.5 animate-spin" />
                <span>OneDrive 연결 상태를 확인하는 중입니다...</span>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
            <div className="p-3.5 rounded-lg bg-violet-50/50 border border-violet-100">
              <p className="text-[11px] text-slate-500 mb-1">허용 계정</p>
              <p className="text-xs font-semibold text-violet-900 break-all">{BAM_ALLOWED_EMAIL}</p>
            </div>
            <div className="p-3.5 rounded-lg bg-violet-50/50 border border-violet-100">
              <p className="text-[11px] text-slate-500 mb-1">저장 폴더 (OneDrive 루트 아래)</p>
              <p className="text-xs font-semibold text-violet-900 font-mono">{rootFolder}</p>
            </div>
            <div className="p-3.5 rounded-lg bg-violet-50/50 border border-violet-100">
              <p className="text-[11px] text-slate-500 mb-1">저장 상한</p>
              <p className="text-xs font-semibold text-violet-900">{LIMIT_GB} GB</p>
            </div>
            <div className="p-3.5 rounded-lg bg-violet-50/50 border border-violet-100">
              <p className="text-[11px] text-slate-500 mb-1">실제 OneDrive 남은 용량 (참고)</p>
              <p className="text-xs font-semibold text-violet-900 font-mono">
                {odDriveQuota ? formatBytes(odDriveQuota.remaining) : '—'}
              </p>
            </div>
          </div>

          {testResult && (
            <div
              className={`p-3 mb-4 rounded-lg text-xs flex items-start gap-2 border ${
                testResult.ok
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-red-50 border-red-200 text-red-800'
              }`}
            >
              {testResult.ok ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <ShieldAlert className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              )}
              <span>{testResult.message}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => void handleTest()}
              disabled={testing}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-violet-800 bg-white border border-violet-300 hover:bg-violet-50 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${testing ? 'animate-spin' : ''}`} />
              {testing ? '확인 중...' : '연결 테스트'}
            </button>
            <span className="text-[11px] text-slate-400">
              <ShieldCheck className="w-3.5 h-3.5 inline mr-1 -mt-0.5" />
              밤 전용 Worker · {BAM_ALLOWED_EMAIL} 토큰만 허용
            </span>
          </div>
        </div>

        {/* Storage usage bar */}
        <div className="bg-white border border-violet-100 rounded-xl p-6">
          <h2 className="text-sm font-semibold text-violet-950 flex items-center gap-2 mb-4">
            <HardDrive className="w-4 h-4 text-violet-600" />
            밤 저장 공간 ({LIMIT_GB}GB 기준)
          </h2>
          <div className="h-2 w-full rounded-full bg-violet-100 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all ${
                odUsage.percent >= 100
                  ? 'bg-red-500'
                  : odUsage.percent >= 80
                    ? 'bg-amber-500'
                    : 'bg-violet-500'
              }`}
              style={{ width: `${Math.max(2, odUsage.percent)}%` }}
            />
          </div>
          <p className="text-[11px] text-slate-500 mt-2">
            {formatBytes(odUsage.usedBytes)} / {LIMIT_GB} GB 사용 중 · 남은 여유{' '}
            {formatBytes(odUsage.remainingBytes)} · 이 상한을 넘는 업로드는 자동으로 차단됩니다. (80% 이상이면
            메인 화면 상단에 용량 배너가 표시됩니다)
          </p>
        </div>

        {/* Activity Log */}
        <div className="bg-white border border-violet-100 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-violet-100 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-violet-950">최근 밤 활동 로그</h2>
            <span className="text-xs font-mono tabular-nums text-slate-500">최근 {activities.length}건</span>
          </div>
          {activities.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">아직 기록된 활동이 없습니다.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-violet-50/60 border-b border-violet-100 text-slate-500 font-medium">
                    <th className="py-2.5 px-4">일시</th>
                    <th className="py-2.5 px-4">대상</th>
                    <th className="py-2.5 px-4">내용</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-violet-50">
                  {activities.slice(0, 20).map((act) => (
                    <tr key={act.id} className="hover:bg-violet-50/40">
                      <td className="py-2.5 px-4 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                        {formatTimestamp(act.createdAt)}
                      </td>
                      <td className="py-2.5 px-4 text-slate-800 max-w-[220px] truncate">
                        {act.targetName}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600">{act.details}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
