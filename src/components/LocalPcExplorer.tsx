import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  CheckCircle2,
  CheckSquare,
  ChevronRight,
  Cloud,
  Download,
  Eye,
  FileArchive,
  FileCode,
  FileImage,
  FileText,
  Film,
  Folder,
  FolderInput,
  FolderPlus,
  GripVertical,
  HardDrive,
  Laptop,
  LayoutGrid,
  List,
  Loader2,
  Pencil,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  Wifi,
  X,
  XCircle,
} from 'lucide-react';
import { BAM_STORAGE_LIMIT_BYTES } from '../lib/bamConfig';
import {
  buildStreamUrl,
  checkLocalHealth,
  createLocalFolder,
  createStreamToken,
  deleteLocalTrash,
  downloadLocalFile,
  fetchLocalStatus,
  isLocalNetworkError,
  listLocal,
  listLocalTrash,
  LocalApiError,
  localErrorMessage,
  moveLocal,
  renameLocal,
  rescanLocal,
  restoreLocal,
  searchLocal,
  trashLocal,
  uploadLocalFile,
  validateLocalServerUrl,
  type LocalApiContext,
  type LocalHealthState,
  type LocalItem,
  type LocalSortField,
  type LocalSortOrder,
  type LocalStatus,
  type LocalTrashItem,
} from '../lib/localServerApi';
import type { FileCategory } from '../types/nas';
import {
  formatBytes,
  getFileCategory,
  isImagePreviewable,
  isPdfPreviewable,
  isTextPreviewable,
  isVideoFile,
  SCHEMA_LIMITS,
} from '../lib/validation';
import type { ToastOptions } from './ToastNotification';
import { isAbortError } from '../lib/downloadTransfer';
import {
  isBamHistoryState,
  readBamHistoryState,
  viewKeyOf,
  type BamHistoryState,
} from '../lib/appHistory';
import { useHistoryOverlay } from '../lib/historyOverlay';

// ---------------------------------------------------------------------------
// 공통 작은 도우미
// ---------------------------------------------------------------------------

const TEXT_FILE_EXTENSION_RE = /\.[A-Za-z0-9]{1,10}$/;
const INVALID_FILENAME_CHARS_RE = /[\\/:*?"<>|\u0000-\u001f]/;
const PLACEHOLDER_ROOT_LABEL = 'D:\\BamNAS';

function formatLocalDateTime(epochSeconds: number | null | undefined): string {
  if (!epochSeconds || !Number.isFinite(epochSeconds)) return '—';
  const d = new Date(epochSeconds * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}.${m}.${day} ${hh}:${mm}`;
}

function formatLocalShortDate(epochSeconds: number | null | undefined): string {
  if (!epochSeconds || !Number.isFinite(epochSeconds)) return '';
  const d = new Date(epochSeconds * 1000);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${m}.${day}`;
}

function formatScanTime(epochSeconds: number | null | undefined): string {
  if (!epochSeconds || !Number.isFinite(epochSeconds)) return '아직 없음';
  const d = new Date(epochSeconds * 1000);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (sameDay) return `오늘 ${hh}:${mm}`;
  return `${d.getMonth() + 1}.${d.getDate()} ${hh}:${mm}`;
}

function folderLabelOfPath(path: string): string {
  if (!path) return PLACEHOLDER_ROOT_LABEL;
  const parts = path.split('/').filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : PLACEHOLDER_ROOT_LABEL;
}

/**
 * 폴더 항목의 용량 표기 (모바일 보조 줄·격자용).
 * · 새 서버: size = 하위 전체 파일 용량 합계, child_count = 바로 아래 항목 수 → "1.2 GB · 3개"
 * · 구버전 서버: 폴더 size === 0, child_count > 0 → 기존처럼 "3개 항목"으로 폴백
 * · 빈 폴더: "0 B"
 */
function localFolderSizeCompact(item: LocalItem): string {
  const count = typeof item.child_count === 'number' ? item.child_count : null;
  if (item.size > 0) {
    return count !== null ? `${formatBytes(item.size)} · ${count}개` : formatBytes(item.size);
  }
  if (count !== null && count > 0) return `${count}개 항목`;
  if (count === 0) return '0 B';
  return '폴더';
}

/** 폴더 항목의 용량 표기 (데스크톱 크기 열용) — 구버전 서버 폴백 포함 */
function localFolderSizeCell(item: LocalItem): string {
  const count = typeof item.child_count === 'number' ? item.child_count : null;
  if (item.size > 0) return formatBytes(item.size);
  if (count !== null && count > 0) return `${count}개 항목`;
  if (count === 0) return '0 B';
  return '폴더';
}

type PreviewKind = 'image' | 'text' | 'pdf' | 'video';

// 영상 미리보기: 브라우저가 바로 재생할 수 있는 확장자 (서버 Range 206 스트리밍)
const VIDEO_PREVIEW_EXTENSIONS = new Set(['mp4', 'webm', 'mov', 'm4v']);
// MKV 는 브라우저 코덱 미지원 → 안내 + 다운로드 유도
const VIDEO_UNSUPPORTED_EXTENSIONS = new Set(['mkv']);
// PC 서버가 영상 스트리밍 패치 전(404/405)일 때 Blob URL 폴백 상한
const MAX_VIDEO_BLOB_FALLBACK_BYTES = 100 * 1024 * 1024;

// 필터 탭은 「전체 · 문서 · 이미지 · 동영상」 4개만 둡니다. (경남회관 NAS 최신 구성과 동일)
const LOCAL_CATEGORY_TABS: { id: FileCategory; label: string }[] = [
  { id: 'all', label: '전체' },
  { id: 'document', label: '문서' },
  { id: 'image', label: '이미지' },
  { id: 'video', label: '동영상' },
];

// 내부 폴더로 끌어 이동할 때만 쓰는 커스텀 MIME (외부 파일 업로드 드롭과 구분)
const LOCAL_DRAG_MIME = 'application/x-bam-local-paths';
// 마우스 롱프레스(길게 눌러 선택) 시간과 허용 흔들림
const LONG_PRESS_MS = 480;
const LONG_PRESS_MOVE_TOLERANCE = 8;
// 모바일 터치: 항목 본문을 길게 누르면(320ms) 선택 모드로 진입하고,
// 드래그 이동은 ⋮⋮ 핸들을 누른 뒤 10px 이상 끌 때만 시작합니다.
const TOUCH_LONG_PRESS_MS = 320;
const TOUCH_DRAG_START_DISTANCE = 10;

type LocalTrashSortField = 'name' | 'size' | 'deleted';

// 안드로이드 Chrome 터치 드래그 제스처 상태 (pointercancel과 무관하게 touch 이벤트로 끝까지 추적)
type LocalTouchDragGesture = {
  touchId: number;
  item: LocalItem;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  armed: boolean;
  dragging: boolean;
  fromHandle: boolean;
  paths: string[];
  hoverKey: string | null;
  hoverDestPath: string | null;
  timer: number | null;
  moveHandler: ((ev: TouchEvent) => void) | null;
  endHandler: ((ev: TouchEvent) => void) | null;
  cancelHandler: ((ev: TouchEvent) => void) | null;
};

/** 터치 기기(안드로이드·iOS·터치 노트북)인지 감지 — 터치에서는 HTML5 draggable을 끕니다. */
const detectTouchInput = (): boolean => {
  if (typeof window === 'undefined') return false;
  try {
    if (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches) {
      return true;
    }
  } catch {
    /* ignore */
  }
  return (
    'ontouchstart' in window &&
    (typeof navigator !== 'undefined' ? navigator.maxTouchPoints ?? 0 : 0) > 0
  );
};

// isTextPreviewable 은 mime 에 'xml' 포함 여부를 보는데 Office(openxmlformats)·HWP 까지
// 텍스트로 잡히므로, 로컬 미리보기에서는 이런 바이너리 문서를 텍스트에서 제외합니다.
const BINARY_DOCUMENT_EXTENSIONS = new Set([
  'xlsx', 'xls', 'docx', 'doc', 'pptx', 'ppt', 'hwp', 'hwpx',
  'zip', '7z', 'rar', 'mp3', 'exe',
]);

function fileExtensionOf(name: string): string {
  const idx = name.lastIndexOf('.');
  if (idx < 0) return '';
  return name.slice(idx + 1).toLowerCase();
}

function previewKindOf(item: Pick<LocalItem, 'kind' | 'name' | 'mime_type'>): PreviewKind | null {
  if (item.kind !== 'file') return null;
  if (isImagePreviewable(item.mime_type, item.name)) return 'image';
  if (isPdfPreviewable(item.mime_type, item.name)) return 'pdf';
  const ext = fileExtensionOf(item.name);
  if (VIDEO_PREVIEW_EXTENSIONS.has(ext) || VIDEO_UNSUPPORTED_EXTENSIONS.has(ext)) return 'video';
  const lowerMime = (item.mime_type || '').toLowerCase();
  if (
    BINARY_DOCUMENT_EXTENSIONS.has(ext) ||
    lowerMime.includes('openxmlformats') ||
    lowerMime.includes('msword') ||
    lowerMime.includes('ms-excel') ||
    lowerMime.includes('ms-powerpoint') ||
    lowerMime.includes('x-hwp') ||
    lowerMime.includes('hancom')
  ) {
    return null;
  }
  if (isTextPreviewable(item.mime_type, item.name)) return 'text';
  return null;
}

function LocalItemIcon({
  item,
  className = 'w-4 h-4',
}: {
  item: Pick<LocalItem, 'kind' | 'name' | 'mime_type'>;
  className?: string;
}) {
  if (item.kind === 'folder') return <Folder className={`${className} text-violet-600`} />;
  if (isVideoFile(item.mime_type, item.name)) {
    return <Film className={`${className} text-rose-500`} />;
  }
  const cat = getFileCategory('file', item.mime_type, item.name);
  switch (cat) {
    case 'image':
      return <FileImage className={`${className} text-emerald-600`} />;
    case 'code':
      return <FileCode className={`${className} text-amber-600`} />;
    case 'archive':
      return <FileArchive className={`${className} text-slate-600`} />;
    default:
      return <FileText className={`${className} text-slate-600`} />;
  }
}

const MODAL_OVERLAY =
  'fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4';
const MODAL_CARD =
  'w-full bg-white border border-slate-200 rounded-xl shadow-lg p-5 sm:p-6 max-h-[90vh] overflow-y-auto';

// ---------------------------------------------------------------------------
// 오프라인 안내 카드 + 서버 주소 설정
// ---------------------------------------------------------------------------

export interface LocalPcOfflineCardProps {
  serverUrl: string;
  health: LocalHealthState;
  errorMessage?: string | null;
  onRecheck: () => void;
  onSwitchToOneDrive: () => void;
  onSaveServerUrl: (url: string) => void;
}

export function LocalPcOfflineCard({
  serverUrl,
  health,
  errorMessage,
  onRecheck,
  onSwitchToOneDrive,
  onSaveServerUrl,
}: LocalPcOfflineCardProps) {
  const [editing, setEditing] = useState(false);
  const [urlInput, setUrlInput] = useState(serverUrl);
  const [urlError, setUrlError] = useState<string | null>(null);
  const checking = health === 'checking';

  useEffect(() => {
    setUrlInput(serverUrl);
  }, [serverUrl]);

  const submitUrl = (e: React.FormEvent) => {
    e.preventDefault();
    const result = validateLocalServerUrl(urlInput);
    if (!result.ok) {
      setUrlError(result.message || '서버 주소를 확인해 주세요.');
      return;
    }
    setUrlError(null);
    onSaveServerUrl(result.url);
    setEditing(false);
  };

  return (
    <div className="flex-1 min-w-0 min-h-0 overflow-y-auto bg-[#faf8ff] flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-md bg-white border border-violet-200 rounded-2xl shadow-[0_18px_50px_-30px_rgba(109,40,217,0.55)] px-5 py-7 sm:px-7 sm:py-8 text-center">
        <div className="mx-auto w-14 h-14 rounded-2xl bg-violet-50 border border-violet-200 flex items-center justify-center">
          <Laptop className="w-7 h-7 text-violet-600" />
        </div>
        <h2 className="mt-4 text-lg font-extrabold tracking-tight text-violet-950">
          내 PC에 연결할 수 없어요
        </h2>
        <p className="mt-2 text-sm text-slate-700 leading-relaxed break-keep">
          내 PC가 꺼져 있거나{' '}
          <code className="px-1.5 py-0.5 rounded bg-violet-50 border border-violet-200 text-violet-800 font-mono text-[11px]">
            실행.bat
          </code>
          이 실행되지 않았어요.
        </p>
        <p className="mt-1.5 text-xs text-slate-500 leading-relaxed break-keep">
          집 PC에서{' '}
          <code className="px-1 py-0.5 rounded bg-slate-100 text-slate-700 font-mono text-[11px]">
            실행.bat
          </code>
          을 실행한 뒤 다시 확인을 눌러 주세요. 밖에 있거나 PC가 꺼져 있다면 OneDrive로 전환하면 그대로 쓸 수 있어요.
        </p>

        {errorMessage && (
          <p className="mt-3 text-[11px] text-rose-600 bg-rose-50 border border-rose-100 rounded-lg px-3 py-2 text-left break-words">
            {errorMessage}
          </p>
        )}

        <div className="mt-5 flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2">
          <button
            type="button"
            onClick={onRecheck}
            disabled={checking}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 disabled:opacity-60 rounded-xl transition-colors whitespace-nowrap"
          >
            {checking ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            {checking ? '확인 중...' : '다시 확인'}
          </button>
          <button
            type="button"
            onClick={onSwitchToOneDrive}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-violet-800 bg-violet-50 border border-violet-200 hover:bg-violet-100 rounded-xl transition-colors whitespace-nowrap"
          >
            <Cloud className="w-3.5 h-3.5" />
            OneDrive로 전환
          </button>
        </div>

        <div className="mt-5 pt-4 border-t border-violet-100 text-left">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-violet-500">내 PC 서버 주소</span>
            {!editing && (
              <button
                type="button"
                onClick={() => {
                  setUrlInput(serverUrl);
                  setUrlError(null);
                  setEditing(true);
                }}
                className="text-[11px] font-semibold text-violet-600 hover:text-violet-800 underline underline-offset-2"
              >
                서버 주소 설정
              </button>
            )}
          </div>
          {!editing ? (
            <p className="mt-1 text-xs font-mono text-slate-700 break-all bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
              {serverUrl}
            </p>
          ) : (
            <form onSubmit={submitUrl} className="mt-1.5 space-y-2">
              <input
                type="text"
                autoFocus
                value={urlInput}
                onChange={(e) => {
                  setUrlInput(e.target.value);
                  if (urlError) setUrlError(null);
                }}
                placeholder="http://127.0.0.1:8765"
                aria-label="내 PC 서버 주소"
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-violet-600"
              />
              <p className="text-[11px] text-slate-500 leading-relaxed break-keep">
                기본은 <span className="font-mono">http://127.0.0.1:8765</span> 예요. 나중에 cloudflared 같은 HTTPS 터널 주소를 넣어 밖에서도 연결할 수 있어요.
              </p>
              {urlError && <p className="text-[11px] text-rose-600">{urlError}</p>}
              <div className="flex justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setEditing(false);
                    setUrlError(null);
                    setUrlInput(serverUrl);
                  }}
                  className="px-3 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 rounded-lg"
                >
                  취소
                </button>
                <button
                  type="submit"
                  className="px-3 py-1.5 text-[11px] font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg"
                >
                  저장 후 확인
                </button>
              </div>
            </form>
          )}
        </div>

        <p className="mt-4 flex items-start gap-1.5 text-[11px] text-slate-400 leading-relaxed text-left">
          <ShieldCheck className="w-3.5 h-3.5 shrink-0 mt-px text-violet-400" />
          처음 연결할 때 Chrome이 ‘로컬 네트워크 접근’을 물으면 허용을 눌러 주세요. 연결 확인은 서버가 켜져 있는지만 확인하고 파일은 읽지 않아요.
        </p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 로컬 서버 오프라인 → 주소 변경 모달 (온라인 중에도 주소 변경 가능)
// ---------------------------------------------------------------------------

function LocalServerAddressModal({
  serverUrl,
  onClose,
  onSave,
  onTestHealth,
}: {
  serverUrl: string;
  onClose: () => void;
  onSave: (url: string) => void;
  onTestHealth: (url: string) => Promise<{ online: boolean; error?: string }>;
}) {
  const [urlInput, setUrlInput] = useState(serverUrl);
  const [error, setError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ online: boolean; message: string } | null>(null);

  const normalizedResult = validateLocalServerUrl(urlInput);

  const handleTest = async () => {
    const result = validateLocalServerUrl(urlInput);
    if (!result.ok) {
      setError(result.message || '서버 주소를 확인해 주세요.');
      return;
    }
    setError(null);
    setTesting(true);
    setTestResult(null);
    const health = await onTestHealth(result.url);
    setTesting(false);
    setTestResult(
      health.online
        ? { online: true, message: '연결 성공! 밤 로컬 서버가 온라인입니다.' }
        : { online: false, message: health.error || '연결할 수 없습니다.' }
    );
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!normalizedResult.ok) {
      setError(normalizedResult.message || '서버 주소를 확인해 주세요.');
      return;
    }
    onSave(normalizedResult.url);
  };

  return (
    <div className={MODAL_OVERLAY} role="dialog" aria-modal="true" aria-label="내 PC 서버 주소 설정">
      <div className={`${MODAL_CARD} max-w-md`}>
        <h3 className="text-base font-semibold text-slate-900 mb-1">내 PC 서버 주소 설정</h3>
        <p className="text-xs text-slate-500 mb-4 leading-relaxed">
          기본 주소는 <span className="font-mono">http://127.0.0.1:8765</span> 예요. 집 와이파이에서는 PC의 내부 IP나{' '}
          <span className="font-mono">cloudflared</span> 같은 HTTPS 터널 주소도 입력할 수 있어요.
        </p>
        <form onSubmit={handleSave} className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="local-server-url-input">
              서버 주소
            </label>
            <input
              id="local-server-url-input"
              type="text"
              autoFocus
              value={urlInput}
              onChange={(e) => {
                setUrlInput(e.target.value);
                if (error) setError(null);
                setTestResult(null);
              }}
              placeholder="http://127.0.0.1:8765"
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-violet-600"
            />
          </div>
          {(error || (testResult && !testResult.online)) && (
            <p className="text-xs text-rose-600 break-words">{error || testResult?.message}</p>
          )}
          {testResult?.online && (
            <p className="text-xs text-emerald-700 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5" />
              {testResult.message}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={() => void handleTest()}
              disabled={testing}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-violet-700 bg-violet-50 border border-violet-200 hover:bg-violet-100 disabled:opacity-60 rounded-lg"
            >
              {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wifi className="w-3.5 h-3.5" />}
              연결 테스트
            </button>
            <div className="flex items-center gap-1.5 ml-auto">
              <button
                type="button"
                onClick={onClose}
                disabled={testing}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-lg disabled:opacity-60"
              >
                취소
              </button>
              <button
                type="submit"
                disabled={testing}
                className="px-4 py-2 text-xs font-medium text-white bg-violet-600 hover:bg-violet-700 disabled:opacity-60 rounded-lg"
              >
                저장
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 이동(폴더 선택) 모달 — 서버의 /api/list 를 이용해 폴더를 하나씩 탐색
// ---------------------------------------------------------------------------

function LocalMoveModal({
  ctx,
  targets,
  onClose,
  onMoved,
}: {
  ctx: LocalApiContext;
  targets: LocalItem[];
  onClose: () => void;
  onMoved: (destPath: string) => void;
}) {
  const [destPath, setDestPath] = useState('');
  const [folders, setFolders] = useState<LocalItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    listLocal(ctx, destPath, 'name', 'asc')
      .then((res) => {
        if (!cancelled) setFolders((res.items || []).filter((i) => i.kind === 'folder'));
      })
      .catch((err) => {
        if (!cancelled) setError(localErrorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [ctx, destPath]);

  const crumbs = useMemo(() => {
    const parts = destPath.split('/').filter(Boolean);
    let acc = '';
    return parts.map((part) => {
      acc = acc ? `${acc}/${part}` : part;
      return { name: part, path: acc };
    });
  }, [destPath]);

  const invalidReason = useMemo(() => {
    for (const target of targets) {
      if (
        target.kind === 'folder' &&
        (destPath === target.path || destPath.startsWith(`${target.path}/`))
      ) {
        return `'${target.name}' 폴더 안으로는 옮길 수 없습니다.`;
      }
    }
    if (targets.length > 0 && targets.every((t) => t.parent === destPath)) {
      return '이미 이 폴더에 있어요. 다른 폴더를 골라 주세요.';
    }
    return null;
  }, [targets, destPath]);

  const handleMove = async () => {
    if (invalidReason) return;
    setBusy(true);
    setError(null);
    try {
      await moveLocal(
        ctx,
        targets.map((t) => t.path),
        destPath
      );
      onMoved(destPath);
    } catch (err) {
      setError(localErrorMessage(err, '이동에 실패했습니다.'));
    } finally {
      setBusy(false);
    }
  };

  const title =
    targets.length === 1 ? `'${targets[0].name}' 이동` : `${targets.length}개 항목 이동`;

  return (
    <div className={MODAL_OVERLAY} role="dialog" aria-modal="true" aria-label="폴더로 이동">
      <div className={`${MODAL_CARD} max-w-md`}>
        <h3 className="text-base font-semibold text-slate-900 mb-1">{title}</h3>
        <p className="text-xs text-slate-500 mb-3">
          옮길 폴더를 골라 주세요.<br />
          <span className="font-medium text-slate-700">{PLACEHOLDER_ROOT_LABEL}</span> 기준으로 보여요.
        </p>

        {/* 현재 목적지 경로 */}
        <div className="flex items-center flex-wrap gap-1 px-3 py-2 bg-violet-50/70 border border-violet-100 rounded-lg text-xs min-w-0">
          <button
            type="button"
            onClick={() => setDestPath('')}
            className={`font-semibold rounded px-1 -mx-1 ${
              destPath === '' ? 'text-violet-900' : 'text-violet-600 hover:text-violet-900'
            }`}
          >
            {PLACEHOLDER_ROOT_LABEL}
          </button>
          {crumbs.map((crumb, idx) => (
            <span key={crumb.path} className="inline-flex items-center gap-1 min-w-0">
              <ChevronRight className="w-3.5 h-3.5 text-violet-300 shrink-0" />
              <button
                type="button"
                onClick={() => setDestPath(crumb.path)}
                className={`truncate max-w-[140px] rounded px-1 -mx-1 ${
                  idx === crumbs.length - 1
                    ? 'font-semibold text-violet-900'
                    : 'text-violet-600 hover:text-violet-900'
                }`}
              >
                {crumb.name}
              </button>
            </span>
          ))}
        </div>

        {/* 폴더 목록 */}
        <div className="mt-2 border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-56 overflow-y-auto">
          {loading ? (
            <div className="px-3 py-6 text-center text-xs text-slate-500 flex items-center justify-center gap-1.5">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-violet-500" />
              폴더 목록 불러오는 중...
            </div>
          ) : folders.length === 0 ? (
            <p className="px-3 py-6 text-center text-xs text-slate-500">
              이 폴더에는 하위 폴더가 없습니다. ‘여기에 이동’을 누르면 바로 옮겨요.
            </p>
          ) : (
            folders.map((folder) => {
              const disabledBySelf = targets.some(
                (t) => t.kind === 'folder' && t.path === folder.path
              );
              return (
                <button
                  key={folder.path}
                  type="button"
                  onClick={() => setDestPath(folder.path)}
                  disabled={disabledBySelf}
                  title={disabledBySelf ? '옮길 대상 폴더 자신입니다' : `${folder.name}(으)로 들어가기`}
                  className="w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left text-sm text-slate-800 hover:bg-violet-50 disabled:opacity-40 disabled:hover:bg-white transition-colors"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Folder className="w-4 h-4 text-violet-600 shrink-0" />
                    <span className="truncate">{folder.name}</span>
                    {typeof folder.child_count === 'number' && (
                      <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                        {folder.child_count}개
                      </span>
                    )}
                  </span>
                  <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                </button>
              );
            })
          )}
        </div>

        {error && <p className="mt-2 text-xs text-rose-600 break-words">{error}</p>}
        {invalidReason && <p className="mt-2 text-[11px] text-amber-700">{invalidReason}</p>}

        <div className="flex justify-end gap-2 pt-4">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-lg disabled:opacity-60"
          >
            취소
          </button>
          <button
            type="button"
            onClick={() => void handleMove()}
            disabled={busy || Boolean(invalidReason)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-violet-600 hover:bg-violet-700 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FolderInput className="w-3.5 h-3.5" />}
            여기에 이동
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 메인 — 내 PC (D:\BamNAS) 탐색기
// ---------------------------------------------------------------------------

export interface LocalPcExplorerProps {
  /** 'drive' = 폴더 탐색 / 'trash' = 휴지통 */
  mode: 'drive' | 'trash';
  /** 히스토리 상태에 함께 적어 둘 워크스페이스 id (밤 개인 워크스페이스) */
  workspaceId?: string;
  serverUrl: string;
  getIdToken: (forceRefresh?: boolean) => Promise<string>;
  onToast: (message: string, tone?: 'default' | 'error', options?: ToastOptions) => void;
  onStatusChange?: (status: LocalStatus | null) => void;
  /** 요청 중 서버가 꺼진 것을 감지했을 때 (App이 health를 다시 확인) */
  onConnectionLost?: () => void;
  onSwitchToOneDrive: () => void;
  onChangeServerUrl: (url: string) => void;
}

interface LocalUploadTaskItem {
  id: string;
  name: string;
  size: number;
  status: 'pending' | 'uploading' | 'done' | 'error';
  progress: number;
  error?: string;
}

interface LocalPreviewState {
  item: LocalItem;
  kind: PreviewKind;
  loading: boolean;
  error: string | null;
  objectUrl: string | null;
  text: string | null;
  truncated?: boolean;
  /** 영상: <video src> 에 바로 넣는 단기 토큰 스트리밍 주소 */
  streamUrl?: string | null;
  /** 영상: 재생 대신 보여 줄 안내 (MKV·패치 전 대용량·코덱 오류 등) */
  videoMessage?: string | null;
  /** 영상: <video> 아래 작은 안내 (Blob 폴백 등) */
  notice?: string | null;
}

export function LocalPcExplorer({
  mode,
  workspaceId,
  serverUrl,
  getIdToken,
  onToast,
  onStatusChange,
  onConnectionLost,
  onSwitchToOneDrive,
  onChangeServerUrl,
}: LocalPcExplorerProps) {
  const ctx = useMemo<LocalApiContext>(
    () => ({ serverUrl, getIdToken }),
    [serverUrl, getIdToken]
  );

  const [status, setStatus] = useState<LocalStatus | null>(null);
  // 새로고침·앞으로 가기로 다시 마운트되면 history.state 에 남은 내 PC 경로를 이어받습니다.
  const [currentPath, setCurrentPath] = useState(() => {
    const st = readBamHistoryState();
    return st && st.mode === 'local' && st.nav === mode ? st.localPath || '' : '';
  });
  const [items, setItems] = useState<LocalItem[]>([]);
  const [trashItems, setTrashItems] = useState<LocalTrashItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [rescanning, setRescanning] = useState(false);
  const [busyPath, setBusyPath] = useState<string | null>(null);

  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<LocalItem[] | null>(null);
  const [searching, setSearching] = useState(false);

  const [sortField, setSortField] = useState<LocalSortField>('name');
  const [sortOrder, setSortOrder] = useState<LocalSortOrder>('asc');
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [category, setCategory] = useState<FileCategory>('all');

  // 휴지통 기본 정렬: 삭제(수정) 시각 내림차순 → 최근에 옮긴 항목이 맨 위
  const [trashSortField, setTrashSortField] = useState<LocalTrashSortField>('deleted');
  const [trashSortOrder, setTrashSortOrder] = useState<LocalSortOrder>('desc');
  const prevModeRef = useRef(mode);

  // 다중 선택 모드 (길게 누르기 또는 선택 버튼으로 진입, 상단 선택 바에서 이동·휴지통·취소)
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);

  // 드래그로 이동: 드래그 중인 경로 목록과 드롭 하이라이트 대상 키
  const [draggingPaths, setDraggingPaths] = useState<string[]>([]);
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);
  const dragPathsRef = useRef<string[] | null>(null);

  // 길게 눌러 선택(롱프레스)
  const longPressTimerRef = useRef<number | null>(null);
  const longPressStartRef = useRef<{ x: number; y: number; pointerId: number } | null>(null);
  const longPressTriggeredRef = useRef(false);
  const longPressClickResetRef = useRef<number | null>(null);
  // 터치 드래그 이동 상태
  const [touchDrag, setTouchDrag] = useState<{ x: number; y: number; label: string } | null>(null);
  const touchGestureRef = useRef<LocalTouchDragGesture | null>(null);
  // 터치 입력에서는 HTML5 draggable을 끕니다(안드로이드 Chrome 기본 드래그·진동·pointercancel 차단).
  const [touchUi, setTouchUi] = useState<boolean>(() => detectTouchInput());
  // Shift+클릭 범위 선택 기준이 되는 마지막으로 클릭·체크한 항목
  const lastAnchorPathRef = useRef<string | null>(null);
  // 선택 모드에서「이동」모달을 확인한 뒤: 모달 기록이 벗겨진 popstate 에서 선택 모드 기록도 닫습니다.
  const exitSelectionAfterMoveRef = useRef(false);

  const [serverModalOpen, setServerModalOpen] = useState(false);

  // 새 폴더 / 이름 변경 / 이동 / 휴지통 영구 삭제 모달
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renameItem, setRenameItem] = useState<LocalItem | null>(null);
  const [renameName, setRenameName] = useState('');
  const [moveTargets, setMoveTargets] = useState<LocalItem[] | null>(null);
  const [deleteTrashTarget, setDeleteTrashTarget] = useState<LocalTrashItem | null>(null);
  const [modalBusy, setModalBusy] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // 텍스트 작성 모달
  const [textModalOpen, setTextModalOpen] = useState(false);
  const [textFileName, setTextFileName] = useState('');
  const [textContent, setTextContent] = useState('');
  const [textError, setTextError] = useState<string | null>(null);

  // 업로드 (충돌 확인 모달 + 진행 오버레이)
  const [pendingUpload, setPendingUpload] = useState<{ files: File[]; conflicts: string[] } | null>(null);
  const [uploadTasks, setUploadTasks] = useState<LocalUploadTaskItem[] | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  // 미리보기 모달 (Blob URL 생성 · 해제)
  const [preview, setPreview] = useState<LocalPreviewState | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  // 미리보기 비동기 로딩이 취소·닫힌 뒤 늦게 도착해 모달을 다시 여는 것을 막는 번호
  const previewSeqRef = useRef(0);

  // 동시 요청 중 마지막 요청만 반영
  const listSeqRef = useRef(0);

  // onToast·onConnectionLost는 부모(App)가 렌더마다 새로 만들 수도 있어서 ref로 최신 값만 참조합니다.
  // 이들을 useCallback/useEffect 의존성에 넣으면 목록 조회 → 상태 보고 → App 리렌더 → 콜백 교체 →
  // 다시 목록 조회로 이어지는 무한 재조회 루프가 생깁니다.
  const onToastRef = useRef(onToast);
  onToastRef.current = onToast;
  const onConnectionLostRef = useRef(onConnectionLost);
  onConnectionLostRef.current = onConnectionLost;

  // 첫 로딩 완료 전에는 빈 폴더 안내를 띄우지 않습니다. (첫 조회 전 깜빡임 방지 가드)
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  useEffect(() => {
    if (!loading && !hasLoadedOnce) setHasLoadedOnce(true);
  }, [loading, hasLoadedOnce]);

  // 상태 변경 → 사이드바 저장소 요약에 반영
  useEffect(() => {
    onStatusChange?.(status);
  }, [status, onStatusChange]);
  useEffect(() => {
    return () => {
      onStatusChange?.(null);
    };
  }, [onStatusChange]);

  // 미리보기 Blob URL 정리
  useEffect(() => {
    return () => {
      const video = previewVideoRef.current;
      if (video) {
        try {
          video.pause();
          video.removeAttribute('src');
          video.load();
        } catch {
          // 이미 언마운트된 요소 등은 무시
        }
        previewVideoRef.current = null;
      }
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    };
  }, []);

  // ── 내 PC 화면 뒤로 가기(히스토리) 연동 ─────────────────────────────
  // 폴더 진입은 기록을 새로 쌓고(push), 상위 폴더·빵부스러기로 돌아가면 그 조상 기록까지
  // history.go() 로 정확히 되돌립니다. 브라우저 뒤로 가기(popstate)로만 경로를 바꿉니다.
  const currentPathRef = useRef(currentPath);
  currentPathRef.current = currentPath;
  const historyInitRef = useRef(false);

  useEffect(() => {
    if (historyInitRef.current) return;
    historyInitRef.current = true;
    const cur = readBamHistoryState();
    const navForMode: 'drive' | 'trash' = mode === 'trash' ? 'trash' : 'drive';
    if (cur && cur.mode === 'local' && cur.nav === navForMode) {
      // 이미 내 PC 기록(새로고침·앞으로 가기)이면 그 경로를 그대로 이어받습니다.
      if ((cur.localPath || '') !== currentPathRef.current) {
        setCurrentPath(cur.localPath || '');
      }
      // 화면이 다시 마운트되면 열려 있던 미리보기·모달은 복원되지 않으므로
      // 남아 있는 오버레이 표시만 지워 다음 뒤로 가기가 유령 동작을 하지 않게 합니다.
      if (cur.overlay !== null) {
        window.history.replaceState({ ...cur, overlay: null, localPreviewPath: null }, '');
      }
      return;
    }
    // 첫 진입 · OneDrive 기록에서 전환 · 새로고침으로 화면 상태가 맞지 않는 경우 → 현재 항목을 내 PC 기준으로 맞춥니다.
    const step = cur && cur.mode !== 'local' ? cur.step + 1 : 0;
    const key = viewKeyOf('local', navForMode, 'root', null);
    const next: BamHistoryState =
      cur && cur.mode !== 'local'
        ? {
            ...cur,
            __bam: true,
            mode: 'local',
            nav: navForMode,
            workspaceId: workspaceId ?? cur.workspaceId,
            nodeId: null,
            localPath: '',
            localPreviewPath: null,
            localTrail: [{ path: '', step }],
            viewTrail: [...(cur.viewTrail ?? []), { key, step }],
            overlay: null,
            step,
          }
        : {
            __bam: true,
            mode: 'local',
            nav: navForMode,
            workspaceId: workspaceId ?? cur?.workspaceId ?? null,
            folderId: 'root',
            nodeId: null,
            localPath: '',
            localPreviewPath: null,
            localTrail: [{ path: '', step: 0 }],
            viewTrail: [{ key, step: 0 }],
            overlay: null,
            step: 0,
          };
    if (cur && cur.mode !== 'local') window.history.pushState(next, '');
    else window.history.replaceState(next, '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 브라우저·폰 뒤로 가기: 내 PC 기록이면 그 폴더 경로로 복원합니다. (다시 push 하지 않음)
  useEffect(() => {
    const handlePopState = (event: PopStateEvent) => {
      const state = event.state;
      if (!isBamHistoryState(state)) return;
      if (state.mode !== 'local') return; // 저장소 전환은 App 이 처리하고 이 화면은 내려갑니다.
      if (state.nav !== 'drive') return; // 휴지통 화면에서는 폴더 경로를 쓰지 않습니다.
      const nextPath = state.localPath || '';
      if (nextPath !== currentPathRef.current) {
        setSearchInput('');
        setSearchQuery('');
        setSearchResults(null);
        setCurrentPath(nextPath);
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // ---- 데이터 불러오기 ------------------------------------------------------

  const loadDrive = useCallback(
    async (opts?: { silent?: boolean }) => {
      const seq = ++listSeqRef.current;
      if (!opts?.silent) setLoading(true);
      setListError(null);
      try {
        const [nextStatus, list] = await Promise.all([
          fetchLocalStatus(ctx),
          listLocal(ctx, currentPath, sortField, sortOrder),
        ]);
        if (seq !== listSeqRef.current) return;
        setStatus(nextStatus);
        setItems(list.items || []);
      } catch (err) {
        if (seq !== listSeqRef.current) return;
        if (isAbortError(err)) return;
        if (isLocalNetworkError(err)) {
          setListError(localErrorMessage(err));
          onConnectionLostRef.current?.();
          return;
        }
        setListError(localErrorMessage(err));
      } finally {
        if (seq === listSeqRef.current) setLoading(false);
      }
    },
    [ctx, currentPath, sortField, sortOrder]
  );

  const loadTrash = useCallback(
    async (opts?: { silent?: boolean }) => {
      const seq = ++listSeqRef.current;
      if (!opts?.silent) setLoading(true);
      setListError(null);
      try {
        const [nextStatus, trash] = await Promise.all([
          fetchLocalStatus(ctx),
          listLocalTrash(ctx),
        ]);
        if (seq !== listSeqRef.current) return;
        setStatus(nextStatus);
        setTrashItems(trash);
      } catch (err) {
        if (seq !== listSeqRef.current) return;
        if (isAbortError(err)) return;
        if (isLocalNetworkError(err)) {
          setListError(localErrorMessage(err));
          onConnectionLostRef.current?.();
          return;
        }
        setListError(localErrorMessage(err));
      } finally {
        if (seq === listSeqRef.current) setLoading(false);
      }
    },
    [ctx]
  );

  useEffect(() => {
    if (mode === 'trash') void loadTrash();
    else void loadDrive();
  }, [mode, loadDrive, loadTrash]);

  // 검색어 디바운스 (280ms) → 서버 검색
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearchQuery(searchInput.trim());
    }, 280);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    if (mode !== 'drive' || !searchQuery) {
      setSearchResults(null);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    searchLocal(ctx, searchQuery, 50)
      .then((res) => {
        if (!cancelled) setSearchResults(res.items || []);
      })
      .catch((err) => {
        if (cancelled) return;
        if (isLocalNetworkError(err)) {
          onConnectionLostRef.current?.();
          return;
        }
        setSearchResults([]);
        onToastRef.current(localErrorMessage(err, '검색에 실패했습니다.'), 'error');
      })
      .finally(() => {
        if (!cancelled) setSearching(false);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, searchQuery, ctx]);

  // ---- 파생 값 -------------------------------------------------------------

  const rootLabel = status?.root_label || PLACEHOLDER_ROOT_LABEL;
  const isInSubfolder = mode === 'drive' && currentPath !== '';
  const isSearchActive = mode === 'drive' && Boolean(searchQuery);
  // 폴더/파일 목록 + 「전체·문서·이미지·동영상」 타입 필터
  const displayItems = useMemo(() => {
    const base = isSearchActive ? searchResults ?? [] : items;
    if (category === 'all') return base;
    return base.filter(
      (it) => it.kind === 'file' && getFileCategory('file', it.mime_type, it.name) === category
    );
  }, [isSearchActive, searchResults, items, category]);
  // 지금 화면에 보이는 항목만 선택 대상으로 삼습니다. (필터·검색 결과 기준)
  const selectedItems = useMemo(
    () => displayItems.filter((it) => selectedPaths.has(it.path)),
    [displayItems, selectedPaths]
  );
  const allVisibleSelected =
    displayItems.length > 0 && displayItems.every((it) => selectedPaths.has(it.path));
  // 휴지통 정렬 — 기본은 삭제 시각 내림차순(최근 항목이 맨 위)
  const sortedTrashItems = useMemo(() => {
    const dir = trashSortOrder === 'asc' ? 1 : -1;
    return [...trashItems].sort((a, b) => {
      let cmp = 0;
      if (trashSortField === 'name') cmp = a.name.localeCompare(b.name, 'ko', { numeric: true });
      else if (trashSortField === 'size') cmp = a.size - b.size;
      else cmp = a.deleted_at - b.deleted_at;
      if (cmp !== 0) return cmp * dir;
      return a.name.localeCompare(b.name, 'ko', { numeric: true });
    });
  }, [trashItems, trashSortField, trashSortOrder]);
  const parentPath = useMemo(() => {
    if (!currentPath) return '';
    const idx = currentPath.lastIndexOf('/');
    return idx >= 0 ? currentPath.slice(0, idx) : '';
  }, [currentPath]);

  const crumbs = useMemo(() => {
    const parts = currentPath.split('/').filter(Boolean);
    let acc = '';
    return parts.map((part) => {
      acc = acc ? `${acc}/${part}` : part;
      return { name: part, path: acc };
    });
  }, [currentPath]);

  const usage = status?.usage;
  const usedBytes = usage?.used_bytes ?? 0;
  const limitBytes = usage?.limit_bytes ?? BAM_STORAGE_LIMIT_BYTES;
  const limitGb = usage?.limit_gb ?? Math.round(limitBytes / (1024 * 1024 * 1024));
  const usagePercent =
    usage?.percent ?? (limitBytes > 0 ? Math.min(100, (usedBytes / limitBytes) * 100) : 0);
  const remainingBytes = usage?.remaining_bytes ?? Math.max(0, limitBytes - usedBytes);
  // 상단 용량 바: 실제 드라이브(localStatus.disk) 기준 — 없으면(구버전 서버) 기존 상한 표시로 폴백
  const disk = status?.disk ?? null;
  const hasDisk = Boolean(disk && disk.total_bytes > 0);
  const driveLabel = status?.drive || 'D:';
  const diskTotalBytes = hasDisk && disk ? disk.total_bytes : 0;
  const diskFreeBytes = hasDisk && disk ? disk.free_bytes : 0;
  const diskUsedBytes = hasDisk ? Math.max(0, diskTotalBytes - diskFreeBytes) : 0;
  const diskUsagePercent = hasDisk
    ? Math.min(100, (diskUsedBytes / diskTotalBytes) * 100)
    : usagePercent;
  const diskFreeText = !hasDisk && disk
    ? `${driveLabel} 여유 공간 ${formatBytes(disk.free_bytes)} / ${formatBytes(disk.total_bytes)}`
    : null;

  // ----- 텍스트 파일 이름 규칙 (FileExplorer와 동일)
  const textFileBaseName = textFileName.trim().replace(/[. ]+$/g, '');
  const textFinalName = textFileBaseName
    ? TEXT_FILE_EXTENSION_RE.test(textFileBaseName)
      ? textFileBaseName
      : `${textFileBaseName}.txt`
    : '';
  const textByteLength = useMemo(
    () => new TextEncoder().encode(textContent).length,
    [textContent]
  );

  const targetFolderLabel = currentPath ? folderLabelOfPath(currentPath) : '전체 폴더';

  // ---- 동작 ----------------------------------------------------------------

  const handleConnectionIfNeeded = (err: unknown) => {
    if (isLocalNetworkError(err)) onConnectionLost?.();
  };

  /** 내 PC 폴더 이동을 히스토리에 쌓습니다. */
  const pushLocalFolderHistory = (path: string) => {
    const cur = readBamHistoryState();
    if (!cur || cur.mode !== 'local') return;
    const step = cur.step + 1;
    const baseTrail =
      cur.localTrail && cur.localTrail.length
        ? cur.localTrail
        : [{ path: cur.localPath || '', step: cur.step }];
    const next: BamHistoryState = {
      ...cur,
      mode: 'local',
      localPath: path,
      localPreviewPath: null,
      localTrail: [...baseTrail.filter((e) => e.step < step), { path, step }],
      overlay: null,
      step,
    };
    window.history.pushState(next, '');
  };

  /** 상위(조상) 폴더로 돌아가기 — 그 폴더 기록까지 history.go() 로 되돌립니다. (유령 기록 방지) */
  const goBackToLocalAncestor = (targetPath: string): boolean => {
    const cur = readBamHistoryState();
    if (!cur || cur.mode !== 'local' || cur.overlay !== null) return false;
    const trail = cur.localTrail ?? [];
    for (let i = trail.length - 1; i >= 0; i -= 1) {
      const entry = trail[i];
      if (entry.path === targetPath && entry.step < cur.step) {
        window.history.go(entry.step - cur.step);
        return true;
      }
    }
    return false;
  };

  const enterFolder = (path: string) => {
    // 선택 모드에서는 폴더 이동 대신 선택만 해제합니다. (선택 기록이 남아 유령 뒤로 가기가 생기지 않게)
    if (selectionMode) {
      exitSelectionMode();
      return;
    }
    setSearchInput('');
    setSearchQuery('');
    setSearchResults(null);
    if (path === currentPath) return;
    const isAncestor =
      path === '' || (currentPath !== '' && currentPath.startsWith(`${path}/`));
    if (isAncestor && goBackToLocalAncestor(path)) {
      return; // popstate 가 currentPath 를 되돌립니다. (새 기록을 쌓지 않음)
    }
    pushLocalFolderHistory(path);
    setCurrentPath(path);
  };

  /* ── 다중 선택 · 타입 필터 · 길게 누르기 · 드래그 이동 ─────────────── */

  const exitSelectionMode = () => {
    setSelectionMode(false);
    setSelectedPaths(new Set());
    setBulkError(null);
  };

  const toggleSelectMode = () => {
    if (selectionMode) {
      exitSelectionMode();
      return;
    }
    setSelectedPaths(new Set());
    setBulkError(null);
    setSelectionMode(true);
  };

  const toggleSelectedPath = (path: string) => {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const toggleSelectAll = () => {
    setSelectedPaths(allVisibleSelected ? new Set() : new Set(displayItems.map((it) => it.path)));
  };

  /** 필터 탭 전환: 「이미지·동영상」 탭은 그리드 보기로, 「전체·문서」 탭은 기본 목록 보기로 바꿉니다. */
  const selectCategoryTab = (nextCategory: FileCategory) => {
    if (nextCategory === category) return;
    setCategory(nextCategory);
    setViewMode(nextCategory === 'image' || nextCategory === 'video' ? 'grid' : 'list');
  };

  // 화면(일반 폴더 ↔ 휴지통)을 옮길 때 기본 정렬을 맞춥니다.
  //  · 휴지통에 들어가면 삭제(수정) 시각 내림차순(최근 항목이 맨 위)
  //  · 휴지통에서 나오면 일반 화면 기본 정렬(이름 오름차순)
  useEffect(() => {
    const prevMode = prevModeRef.current;
    if (prevMode === mode) return;
    prevModeRef.current = mode;
    setSelectionMode(false);
    setSelectedPaths(new Set());
    setBulkError(null);
    if (mode === 'trash') {
      setTrashSortField('deleted');
      setTrashSortOrder('desc');
    } else if (prevMode === 'trash') {
      setSortField('name');
      setSortOrder('asc');
    }
  }, [mode]);

  // 선택 모드에서「이동」모달을 확인한 뒤: 모달 기록이 벗겨진 popstate 에서 선택 모드 기록도 닫습니다.
  useEffect(() => {
    const onPop = () => {
      if (!exitSelectionAfterMoveRef.current) return;
      exitSelectionAfterMoveRef.current = false;
      setSelectionMode(false);
      setSelectedPaths(new Set());
      setBulkError(null);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const handleSelectionMove = () => {
    if (selectedItems.length === 0 || bulkBusy) return;
    setMoveTargets(selectedItems);
  };

  /** 선택 항목을 한 번에 휴지통으로 이동 (7초 「취소하기」 토스트로 즉시 복원) */
  const handleBulkTrash = async () => {
    if (selectedItems.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    setBulkError(null);
    try {
      const paths = selectedItems.map((it) => it.path);
      const trashed = await trashLocal(ctx, paths);
      const trashedIds = trashed.map((t) => t.id).filter(Boolean);
      const count = trashed.length || paths.length;
      exitSelectionMode();
      onToastRef.current(`${count}개 항목을 휴지통으로 보냈습니다.`, 'default', {
        action: {
          label: '취소하기',
          onClick: async () => {
            try {
              await restoreLocal(ctx, trashedIds);
              onToastRef.current(`${count}개 항목을 복원했습니다.`);
              await loadDrive({ silent: true });
            } catch (err) {
              onToastRef.current(localErrorMessage(err, '복원하지 못했습니다.'), 'error');
            }
          },
        },
      });
      await loadDrive({ silent: true });
    } catch (err) {
      handleConnectionIfNeeded(err);
      setBulkError(localErrorMessage(err, '휴지통으로 보내지 못했습니다.'));
    } finally {
      setBulkBusy(false);
    }
  };

  /* ── 길게 눌러 선택(롱프레스) · 터치 드래그 이동 ──────────────────────── */

  const vibrate = (ms: number) => {
    try {
      navigator.vibrate?.(ms);
    } catch {
      /* ignore */
    }
  };

  const findTouchById = (list: TouchList, id: number): Touch | null => {
    for (let i = 0; i < list.length; i += 1) {
      if (list[i].identifier === id) return list[i];
    }
    return null;
  };

  const releaseTouchGesture = (g: LocalTouchDragGesture) => {
    if (g.timer !== null) {
      window.clearTimeout(g.timer);
      g.timer = null;
    }
    if (g.moveHandler) {
      document.removeEventListener('touchmove', g.moveHandler);
      g.moveHandler = null;
    }
    if (g.endHandler) {
      document.removeEventListener('touchend', g.endHandler);
      g.endHandler = null;
    }
    if (g.cancelHandler) {
      document.removeEventListener('touchcancel', g.cancelHandler);
      g.cancelHandler = null;
    }
    if (touchGestureRef.current === g) touchGestureRef.current = null;
  };

  const resetTouchVisualState = () => {
    setTouchDrag(null);
    setDraggingPaths([]);
    setDragOverKey(null);
    dragPathsRef.current = null;
  };

  const cancelTouchGesture = (g: LocalTouchDragGesture) => {
    releaseTouchGesture(g);
    resetTouchVisualState();
  };

  /** 길게 누르기 직후 브라우저가 보내는 click 한 번을 잠시 무시합니다. */
  const swallowNextClickBriefly = () => {
    longPressTriggeredRef.current = true;
    if (longPressClickResetRef.current !== null) {
      window.clearTimeout(longPressClickResetRef.current);
    }
    longPressClickResetRef.current = window.setTimeout(() => {
      longPressTriggeredRef.current = false;
      longPressClickResetRef.current = null;
    }, 500);
  };

  const clearMouseLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressStartRef.current = null;
  };

  const clearLongPress = () => {
    clearMouseLongPress();
    const g = touchGestureRef.current;
    if (g) cancelTouchGesture(g);
  };

  /** 손가락 아래의 드롭 대상(하위 폴더 행/카드 · 뒤로 가기 · 빵부스러기)을 찾습니다. */
  const findDropTargetAt = (clientX: number, clientY: number) => {
    const el = document.elementFromPoint(clientX, clientY);
    const targetEl =
      el && typeof el.closest === 'function'
        ? (el.closest('[data-drop-folder-path]') as HTMLElement | null)
        : null;
    if (!targetEl) return null;
    const destPath = targetEl.getAttribute('data-drop-folder-path');
    const key = targetEl.getAttribute('data-drop-target-key') || destPath;
    if (destPath === null || !key) return null;
    return { key, destPath };
  };

  const updateTouchDragHover = (
    g: LocalTouchDragGesture,
    clientX: number,
    clientY: number
  ) => {
    const label =
      g.paths.length > 1 ? `📦 ${g.paths.length}개 이동 중` : `📦 ${g.item.name}`;
    const vw = window.innerWidth || document.documentElement.clientWidth;
    const vh = window.innerHeight || document.documentElement.clientHeight;
    let estWidth = 0;
    for (const ch of label) {
      estWidth += (ch.codePointAt(0) ?? 0) > 0x2e80 ? 13 : 7.5;
    }
    const half = Math.min(240, 26 + estWidth) / 2 + 6;
    const bx = Math.min(Math.max(clientX, half), Math.max(half, vw - half));
    const by = Math.min(Math.max(clientY, 52), Math.max(52, vh - 8));
    setTouchDrag({ x: Math.round(bx), y: Math.round(by), label });
    const hit = findDropTargetAt(clientX, clientY);
    let key: string | null = null;
    let destPath: string | null = null;
    if (hit && canDropTo(hit.destPath, g.paths)) {
      key = hit.key;
      destPath = hit.destPath;
    }
    g.hoverKey = key;
    g.hoverDestPath = destPath;
    setDragOverKey((prev) => (prev === key ? prev : key));
  };

  const startTouchDrag = (g: LocalTouchDragGesture, clientX: number, clientY: number) => {
    // 드래그 이동은 ⋮⋮ 핸들에서 시작한 터치 제스처에서만 허용합니다.
    if (!g.fromHandle) return;
    if (mode !== 'drive') return;
    const latest = displayItems.find((it) => it.path === g.item.path) ?? g.item;
    const paths =
      selectionMode && selectedPaths.has(latest.path) && selectedItems.length > 0
        ? selectedItems.map((it) => it.path)
        : [latest.path];
    if (paths.length === 0) return;
    g.dragging = true;
    g.paths = paths;
    g.item = latest;
    dragPathsRef.current = paths;
    setDraggingPaths(paths);
    setDragOverKey(null);
    vibrate(10);
    try {
      window.getSelection()?.removeAllRanges();
    } catch {
      /* ignore */
    }
    updateTouchDragHover(g, clientX, clientY);
  };

  const finishTouchDrag = async (
    g: LocalTouchDragGesture,
    clientX: number,
    clientY: number,
    cancelled: boolean
  ) => {
    const paths = [...g.paths];
    let destPath: string | null = null;
    if (!cancelled) {
      const hit = findDropTargetAt(clientX, clientY);
      if (hit && canDropTo(hit.destPath, paths)) destPath = hit.destPath;
      else if (!hit && g.hoverDestPath && canDropTo(g.hoverDestPath, paths)) destPath = g.hoverDestPath;
    }
    releaseTouchGesture(g);
    resetTouchVisualState();
    swallowNextClickBriefly();
    if (cancelled || destPath === null) return;
    await moveItemsToFolder(paths, destPath);
  };

  const attachTouchTracking = (g: LocalTouchDragGesture) => {
    const onMove = (ev: TouchEvent) => {
      if (touchGestureRef.current !== g) return;
      const t = findTouchById(ev.touches, g.touchId);
      if (!t) return;
      const x = t.clientX;
      const y = t.clientY;
      g.lastX = x;
      g.lastY = y;
      const dist = Math.hypot(x - g.startX, y - g.startY);
      if (!g.armed && !g.dragging) {
        if (dist >= LONG_PRESS_MOVE_TOLERANCE) cancelTouchGesture(g);
        return;
      }
      if (ev.cancelable) ev.preventDefault();
      if (g.dragging) {
        updateTouchDragHover(g, x, y);
        return;
      }
      if (g.fromHandle && dist >= TOUCH_DRAG_START_DISTANCE) startTouchDrag(g, x, y);
    };

    const onEnd = (ev: TouchEvent) => {
      if (touchGestureRef.current !== g) return;
      const t = findTouchById(ev.changedTouches, g.touchId) || findTouchById(ev.touches, g.touchId);
      const x = t ? t.clientX : g.lastX;
      const y = t ? t.clientY : g.lastY;
      if (g.dragging) {
        void finishTouchDrag(g, x, y, false);
        return;
      }
      if (g.armed && !g.fromHandle) swallowNextClickBriefly();
      cancelTouchGesture(g);
    };

    const onCancel = (ev: TouchEvent) => {
      if (touchGestureRef.current !== g) return;
      const t = findTouchById(ev.changedTouches, g.touchId);
      if (g.dragging) {
        void finishTouchDrag(g, t ? t.clientX : g.lastX, t ? t.clientY : g.lastY, true);
        return;
      }
      cancelTouchGesture(g);
    };

    g.moveHandler = onMove;
    g.endHandler = onEnd;
    g.cancelHandler = onCancel;
    document.addEventListener('touchmove', onMove, { passive: false });
    document.addEventListener('touchend', onEnd, { passive: false });
    document.addEventListener('touchcancel', onCancel, { passive: false });
  };

  /** 항목 본문 터치: 320ms 길게 누르면 선택 모드로 진입하고 해당 항목을 체크합니다. */
  const handleItemTouchStart = (e: React.TouchEvent, item: LocalItem) => {
    if (e.touches.length !== 1) return;
    const el = e.target as HTMLElement | null;
    if (
      el &&
      typeof el.closest === 'function' &&
      el.closest('button, a, input, textarea, select, [role="button"], [data-drag-handle]')
    ) {
      return;
    }
    if (!touchUi) setTouchUi(true);
    clearLongPress();
    longPressTriggeredRef.current = false;
    const t = e.touches[0];
    const g: LocalTouchDragGesture = {
      touchId: t.identifier,
      item,
      startX: t.clientX,
      startY: t.clientY,
      lastX: t.clientX,
      lastY: t.clientY,
      armed: false,
      dragging: false,
      fromHandle: false,
      paths: [],
      hoverKey: null,
      hoverDestPath: null,
      timer: null,
      moveHandler: null,
      endHandler: null,
      cancelHandler: null,
    };
    touchGestureRef.current = g;
    attachTouchTracking(g);
    g.timer = window.setTimeout(() => {
      g.timer = null;
      if (touchGestureRef.current !== g) return;
      g.armed = true;
      setSelectedPaths((prev) => {
        const next = new Set(prev);
        next.add(item.path);
        return next;
      });
      setSelectionMode(true);
      setBulkError(null);
      lastAnchorPathRef.current = item.path;
      swallowNextClickBriefly();
      vibrate(15);
      try {
        window.getSelection()?.removeAllRanges();
      } catch {
        /* ignore */
      }
    }, TOUCH_LONG_PRESS_MS);
  };

  /** ⋮⋮ 드래그 핸들 터치: 누른 채 10px 이상 끌면 드래그 이동을 시작합니다. */
  const handleDragHandleTouchStart = (e: React.TouchEvent, item: LocalItem) => {
    e.stopPropagation();
    if (e.touches.length !== 1) return;
    if (mode !== 'drive') return;
    if (!touchUi) setTouchUi(true);
    clearLongPress();
    longPressTriggeredRef.current = false;
    const t = e.touches[0];
    const g: LocalTouchDragGesture = {
      touchId: t.identifier,
      item,
      startX: t.clientX,
      startY: t.clientY,
      lastX: t.clientX,
      lastY: t.clientY,
      armed: true,
      dragging: false,
      fromHandle: true,
      paths: [],
      hoverKey: null,
      hoverDestPath: null,
      timer: null,
      moveHandler: null,
      endHandler: null,
      cancelHandler: null,
    };
    touchGestureRef.current = g;
    attachTouchTracking(g);
  };

  const handleDragHandleClick = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  /** 마우스 포인터: 길게 누르면 선택 모드 진입 (터치는 네이티브 touch 이벤트로 처리) */
  const handleItemPointerDown = (e: React.PointerEvent, item: LocalItem) => {
    if (e.pointerType === 'touch') return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.pointerType === 'mouse' && touchUi) setTouchUi(false);
    if (selectionMode) return;
    const el = e.target as HTMLElement | null;
    if (
      el &&
      typeof el.closest === 'function' &&
      el.closest('button, a, input, textarea, select, [role="button"], [data-drag-handle]')
    ) {
      return;
    }
    clearMouseLongPress();
    longPressTriggeredRef.current = false;
    const start = { x: e.clientX, y: e.clientY, pointerId: e.pointerId };
    longPressStartRef.current = start;
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null;
      if (longPressStartRef.current !== start) return;
      longPressStartRef.current = null;
      longPressTriggeredRef.current = true;
      if (!selectionMode) {
        setSelectedPaths(new Set([item.path]));
        setSelectionMode(true);
        setBulkError(null);
      }
      lastAnchorPathRef.current = item.path;
      swallowNextClickBriefly();
      vibrate(15);
      try {
        window.getSelection()?.removeAllRanges();
      } catch {
        /* ignore */
      }
    }, LONG_PRESS_MS);
  };

  const handleItemPointerMove = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch') return;
    const start = longPressStartRef.current;
    if (!start || e.pointerId !== start.pointerId) return;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) >= LONG_PRESS_MOVE_TOLERANCE) {
      clearMouseLongPress();
    }
  };

  const handleItemPointerEnd = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch') return;
    const start = longPressStartRef.current;
    if (!start || e.pointerId !== start.pointerId) return;
    clearMouseLongPress();
  };

  /** 롱프레스 직후 발생하는 click 한 번을 무시합니다. */
  const consumeLongPressClick = () => {
    if (longPressTriggeredRef.current) {
      longPressTriggeredRef.current = false;
      if (longPressClickResetRef.current !== null) {
        window.clearTimeout(longPressClickResetRef.current);
        longPressClickResetRef.current = null;
      }
      return true;
    }
    return false;
  };

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current !== null) window.clearTimeout(longPressTimerRef.current);
      if (longPressClickResetRef.current !== null) {
        window.clearTimeout(longPressClickResetRef.current);
      }
      const g = touchGestureRef.current;
      if (g) releaseTouchGesture(g);
    };
  }, []);

  /* ── 드래그로 이동 (데스크톱 HTML5 drag) ──────────────────────────── */

  const isInternalItemDrag = (e: React.DragEvent) => {
    if (dragPathsRef.current && dragPathsRef.current.length > 0) return true;
    const types = e.dataTransfer?.types;
    if (!types) return false;
    return Array.from(types).includes(LOCAL_DRAG_MIME);
  };

  /** paths 항목들을 destPath 폴더로 옮길 수 있는지 검사합니다. (자기 자신·자기 하위 폴더·같은 위치 금지) */
  const canDropTo = (destPath: string, paths: string[]): boolean => {
    if (mode !== 'drive' || paths.length === 0) return false;
    for (const p of paths) {
      if (destPath === p) return false;
      if (p !== '' && destPath.startsWith(`${p}/`)) return false;
    }
    const byPath = new Map(items.map((it) => [it.path, it]));
    const movable = paths.some((p) => {
      const it = byPath.get(p);
      if (it) return it.parent !== destPath;
      return currentPath !== destPath;
    });
    return movable;
  };

  const resetDragState = () => {
    dragPathsRef.current = null;
    setDraggingPaths([]);
    setDragOverKey(null);
  };

  const handleItemDragStart = (e: React.DragEvent, item: LocalItem) => {
    clearLongPress();
    if (mode !== 'drive') {
      e.preventDefault();
      return;
    }
    const paths =
      selectionMode && selectedPaths.has(item.path) && selectedItems.length > 0
        ? selectedItems.map((it) => it.path)
        : [item.path];
    if (paths.length === 0) {
      e.preventDefault();
      return;
    }
    dragPathsRef.current = paths;
    setDraggingPaths(paths);
    setDragOverKey(null);
    e.dataTransfer.effectAllowed = 'move';
    try {
      e.dataTransfer.setData(LOCAL_DRAG_MIME, JSON.stringify(paths));
      e.dataTransfer.setData(
        'text/plain',
        paths.length === 1 ? item.name : `${item.name} 외 ${paths.length - 1}개`
      );
    } catch {
      /* ignore */
    }
  };

  const handleItemDragEnd = () => {
    resetDragState();
  };

  const handleDragOverTarget = (e: React.DragEvent, key: string, destPath: string) => {
    if (!isInternalItemDrag(e)) return; // 외부 파일 드래그는 업로드 드롭존이 처리
    const paths = dragPathsRef.current ?? [];
    if (!canDropTo(destPath, paths)) {
      if (dragOverKey === key) setDragOverKey(null);
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverKey !== key) setDragOverKey(key);
  };

  const handleDragLeaveTarget = (e: React.DragEvent, key: string) => {
    const next = e.relatedTarget as Node | null;
    if (next && e.currentTarget.contains(next)) return;
    if (dragOverKey === key) setDragOverKey(null);
  };

  /** 경로 목록을 destPath 폴더로 이동하고 목록을 새로 고칩니다. (드래그·터치 공통) */
  const moveItemsToFolder = async (paths: string[], destPath: string) => {
    if (!canDropTo(destPath, paths)) return;
    const byPath = new Map(items.map((it) => [it.path, it]));
    const targets = paths.filter((p) => {
      const it = byPath.get(p);
      return it ? it.parent !== destPath : currentPath !== destPath;
    });
    if (targets.length === 0) return;
    try {
      await moveLocal(ctx, targets, destPath);
      onToastRef.current(
        `${targets.length}개 항목을 '${folderLabelOfPath(destPath)}'(으)로 옮겼습니다.`
      );
      if (selectionMode) exitSelectionMode();
      await loadDrive({ silent: true });
    } catch (err) {
      handleConnectionIfNeeded(err);
      onToastRef.current(localErrorMessage(err, '이동하지 못했습니다.'), 'error');
    }
  };

  const handleDropOnTarget = async (e: React.DragEvent, destPath: string) => {
    if (!isInternalItemDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    let paths: string[] = [];
    const raw = e.dataTransfer.getData(LOCAL_DRAG_MIME) || '';
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) paths = parsed.filter((v): v is string => typeof v === 'string');
      } catch {
        paths = [];
      }
    }
    if (paths.length === 0 && dragPathsRef.current) paths = [...dragPathsRef.current];
    resetDragState();
    await moveItemsToFolder(paths, destPath);
  };

  const handleRescan = async () => {
    if (rescanning) return;
    setRescanning(true);
    try {
      const result = await rescanLocal(ctx);
      onToast(
        `D:\\ 재스캔 완료 · 파일 ${result.files}개 · 폴더 ${result.folders}개 (추가 ${result.added}, 변경 ${result.updated}, 삭제 ${result.removed})`
      );
      if (mode === 'trash') await loadTrash({ silent: true });
      else await loadDrive({ silent: true });
    } catch (err) {
      handleConnectionIfNeeded(err);
      onToast(localErrorMessage(err, '재스캔에 실패했습니다.'), 'error');
    } finally {
      setRescanning(false);
    }
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newFolderName.trim();
    if (!name) return;
    setModalBusy(true);
    setModalError(null);
    try {
      await createLocalFolder(ctx, currentPath, name);
      setNewFolderOpen(false);
      setNewFolderName('');
      onToast(`'${name}' 폴더를 만들었습니다.`);
      await loadDrive({ silent: true });
    } catch (err) {
      handleConnectionIfNeeded(err);
      setModalError(localErrorMessage(err, '폴더를 만들지 못했습니다.'));
    } finally {
      setModalBusy(false);
    }
  };

  const handleRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameItem) return;
    const name = renameName.trim();
    if (!name) return;
    if (name === renameItem.name) {
      setRenameItem(null);
      return;
    }
    setModalBusy(true);
    setModalError(null);
    try {
      await renameLocal(ctx, renameItem.path, name);
      onToast(`이름을 '${name}'(으)로 바꿨습니다.`);
      setRenameItem(null);
      await loadDrive({ silent: true });
    } catch (err) {
      handleConnectionIfNeeded(err);
      setModalError(localErrorMessage(err, '이름을 바꾸지 못했습니다.'));
    } finally {
      setModalBusy(false);
    }
  };

  const handleMoved = async (destPath: string) => {
    const count = moveTargets?.length ?? 0;
    // 선택 모드에서 이동한 경우: 모달 기록이 벗겨진 popstate 에서 선택 모드도 닫습니다.
    if (selectionMode) exitSelectionAfterMoveRef.current = true;
    setMoveTargets(null);
    onToast(`${count}개 항목을 '${folderLabelOfPath(destPath)}'(으)로 옮겼습니다.`);
    await loadDrive({ silent: true });
  };

  const handleTrashItem = async (item: LocalItem) => {
    if (busyPath) return;
    setBusyPath(item.path);
    try {
      const trashed = await trashLocal(ctx, [item.path]);
      const trashedIds = trashed.map((t) => t.id).filter(Boolean);
      onToastRef.current(`'${item.name}'을(를) 휴지통으로 보냈습니다.`, 'default', {
        action: {
          label: '취소하기',
          onClick: async () => {
            try {
              await restoreLocal(ctx, trashedIds);
              onToastRef.current(`'${item.name}'을(를) 복원했습니다.`);
              await loadDrive({ silent: true });
            } catch (err) {
              onToastRef.current(localErrorMessage(err, '복원하지 못했습니다.'), 'error');
            }
          },
        },
      });
      await loadDrive({ silent: true });
    } catch (err) {
      handleConnectionIfNeeded(err);
      onToast(localErrorMessage(err, '휴지통으로 보내지 못했습니다.'), 'error');
    } finally {
      setBusyPath(null);
    }
  };

  const handleRestore = async (item: LocalTrashItem) => {
    if (busyPath) return;
    setBusyPath(item.id);
    try {
      await restoreLocal(ctx, [item.id]);
      onToast(`'${item.name}'을(를) 원래 위치로 복원했습니다.`);
      await loadTrash({ silent: true });
    } catch (err) {
      handleConnectionIfNeeded(err);
      onToast(localErrorMessage(err, '복원하지 못했습니다.'), 'error');
    } finally {
      setBusyPath(null);
    }
  };

  const handlePermanentDelete = async () => {
    if (!deleteTrashTarget) return;
    setModalBusy(true);
    setModalError(null);
    try {
      const result = await deleteLocalTrash(ctx, [deleteTrashTarget.id]);
      onToast(`'${deleteTrashTarget.name}'을(를) 영구 삭제했습니다. (${formatBytes(result.freed_bytes)} 확보)`);
      setDeleteTrashTarget(null);
      await loadTrash({ silent: true });
    } catch (err) {
      handleConnectionIfNeeded(err);
      setModalError(localErrorMessage(err, '영구 삭제하지 못했습니다.'));
    } finally {
      setModalBusy(false);
    }
  };

  // ----- 업로드
  const runUpload = async (files: File[], overwrite: boolean) => {
    if (files.length === 0) return;
    const stamp = Date.now();
    const tasks: LocalUploadTaskItem[] = files.map((file, idx) => ({
      id: `loc_up_${stamp}_${idx}`,
      name: file.name,
      size: file.size,
      status: 'pending',
      progress: 0,
    }));
    setUploadTasks(tasks);
    let okCount = 0;
    let failCount = 0;
    let networkLost = false;

    for (let i = 0; i < files.length; i += 1) {
      const file = files[i];
      const taskId = tasks[i].id;
      setUploadTasks((prev) =>
        prev ? prev.map((t) => (t.id === taskId ? { ...t, status: 'uploading', progress: 1 } : t)) : prev
      );
      try {
        await uploadLocalFile(ctx, currentPath, file, overwrite, (percent) => {
          setUploadTasks((prev) =>
            prev
              ? prev.map((t) =>
                  t.id === taskId
                    ? { ...t, status: 'uploading', progress: Math.max(1, Math.min(99, percent)) }
                    : t
                )
              : prev
          );
        });
        okCount += 1;
        setUploadTasks((prev) =>
          prev ? prev.map((t) => (t.id === taskId ? { ...t, status: 'done', progress: 100 } : t)) : prev
        );
      } catch (err) {
        failCount += 1;
        const msg = localErrorMessage(err, '업로드 실패');
        setUploadTasks((prev) =>
          prev
            ? prev.map((t) =>
                t.id === taskId ? { ...t, status: 'error', progress: 100, error: msg } : t
              )
            : prev
        );
        if (isLocalNetworkError(err)) {
          networkLost = true;
          onConnectionLost?.();
          break;
        }
      }
    }

    if (networkLost) {
      onToast('업로드 중 내 PC 서버 연결이 끊겼습니다.', 'error');
    } else if (okCount > 0 && failCount === 0) {
      onToast(`내 PC에 ${okCount}개 파일을 올렸습니다.`);
    } else if (okCount > 0 && failCount > 0) {
      onToast(`${okCount}개 올림 · ${failCount}개 실패 — 실패한 파일을 확인해 주세요.`, 'error');
    } else if (failCount > 0) {
      onToast('업로드에 실패했습니다. 다시 시도해 주세요.', 'error');
    }
    if (!networkLost) await loadDrive({ silent: true });
  };

  const handleUploadInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;
    const existingNames = new Set(
      items.filter((i) => i.kind === 'file').map((i) => i.name.toLowerCase())
    );
    const conflicts = files.filter((f) => existingNames.has(f.name.toLowerCase())).map((f) => f.name);
    if (conflicts.length > 0) {
      setPendingUpload({ files, conflicts });
      return;
    }
    void runUpload(files, false);
  };

  // ----- 텍스트 작성
  const openTextModal = () => {
    setTextFileName('');
    setTextContent('');
    setTextError(null);
    setTextModalOpen(true);
  };

  const submitTextFile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!textFinalName || textContent.trim().length === 0) return;
    if (INVALID_FILENAME_CHARS_RE.test(textFinalName)) {
      setTextError('파일 이름에 \\ / : * ? " < > | 문자는 쓸 수 없습니다.');
      return;
    }
    setModalBusy(true);
    setTextError(null);
    try {
      const file = new File([textContent], textFinalName, {
        type: 'text/plain;charset=utf-8',
      });
      await uploadLocalFile(ctx, currentPath, file, false);
      setTextModalOpen(false);
      onToast(`'${textFinalName}' 파일을 내 PC에 저장했습니다.`);
      await loadDrive({ silent: true });
    } catch (err) {
      handleConnectionIfNeeded(err);
      setTextError(localErrorMessage(err, '텍스트 파일을 저장하지 못했습니다.'));
    } finally {
      setModalBusy(false);
    }
  };

  // ----- 다운로드 · 미리보기
  const handleDownload = async (item: LocalItem) => {
    if (item.kind !== 'file') return;
    setBusyPath(item.path);
    try {
      const { blob } = await downloadLocalFile(ctx, item.path, { inline: false });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = item.name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 15000);
    } catch (err) {
      if (isAbortError(err)) return;
      handleConnectionIfNeeded(err);
      onToast(localErrorMessage(err, '다운로드에 실패했습니다.'), 'error');
    } finally {
      setBusyPath(null);
    }
  };

  const stopPreviewVideo = () => {
    const video = previewVideoRef.current;
    if (!video) return;
    try {
      video.pause();
      video.removeAttribute('src');
      video.load();
    } catch {
      // 무시
    }
    previewVideoRef.current = null;
  };

  const closePreview = () => {
    // 로딩 중이던 미리보기 요청이 늦게 도착해 모달을 다시 여는 것을 막습니다.
    previewSeqRef.current += 1;
    stopPreviewVideo();
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setPreview(null);
  };

  const openVideoPreview = async (item: LocalItem, seq: number) => {
    const isStale = () => seq !== previewSeqRef.current;
    const ext = fileExtensionOf(item.name);
    if (VIDEO_UNSUPPORTED_EXTENSIONS.has(ext)) {
      setPreview({
        item,
        kind: 'video',
        loading: false,
        error: null,
        objectUrl: null,
        text: null,
        streamUrl: null,
        videoMessage:
          'MKV 영상은 브라우저가 코덱을 지원하지 않아 바로 재생할 수 없어요. 다운로드해서 PC 플레이어로 재생해 주세요.',
        notice: null,
      });
      return;
    }
    setPreview({
      item,
      kind: 'video',
      loading: true,
      error: null,
      objectUrl: null,
      text: null,
      streamUrl: null,
      videoMessage: null,
      notice: null,
    });
    try {
      // 1) 단기 토큰 발급 → <video src> 직접 스트리밍 (Range 206 즉시 재생·탐색)
      const { token } = await createStreamToken(serverUrl, getIdToken, item.path);
      if (isStale()) return;
      const streamUrl = buildStreamUrl(serverUrl, item.path, token);
      setPreview({
        item,
        kind: 'video',
        loading: false,
        error: null,
        objectUrl: null,
        text: null,
        streamUrl,
        videoMessage: null,
        notice: null,
      });
    } catch (err) {
      if (isStale()) return;
      if (isAbortError(err)) return;
      // 2) PC 서버가 영상 스트리밍 패치 전(404/405)이면 → 100MB 이하는 Blob URL 폴백
      const patchMissing = err instanceof LocalApiError && (err.status === 404 || err.status === 405);
      if (!patchMissing) {
        handleConnectionIfNeeded(err);
        setPreview({
          item,
          kind: 'video',
          loading: false,
          error: localErrorMessage(err, '영상 미리보기를 불러오지 못했습니다.'),
          objectUrl: null,
          text: null,
        });
        return;
      }
      if (item.size <= MAX_VIDEO_BLOB_FALLBACK_BYTES) {
        try {
          const { blob } = await downloadLocalFile(ctx, item.path, { inline: true });
          if (isStale()) return;
          const typed = new Blob([blob], {
            type: item.mime_type || blob.type || 'video/mp4',
          });
          const url = URL.createObjectURL(typed);
          previewUrlRef.current = url;
          setPreview({
            item,
            kind: 'video',
            loading: false,
            error: null,
            objectUrl: url,
            text: null,
            streamUrl: null,
            videoMessage: null,
            notice: 'PC 서버 영상 패치 전이라 파일을 통째로 받아 재생했어요. 큰 영상 빨리감기하려면 서버 패치 적용이 필요합니다.',
          });
        } catch (inner) {
          if (isStale()) return;
          if (isAbortError(inner)) return;
          handleConnectionIfNeeded(inner);
          setPreview({
            item,
            kind: 'video',
            loading: false,
            error: localErrorMessage(inner, '영상 미리보기를 불러오지 못했습니다.'),
            objectUrl: null,
            text: null,
          });
        }
      } else {
        setPreview({
          item,
          kind: 'video',
          loading: false,
          error: null,
          objectUrl: null,
          text: null,
          streamUrl: null,
          videoMessage: 'PC 서버 영상 패치 적용 후 스트리밍 가능 · 지금은 다운로드로 보세요',
          notice: null,
        });
      }
    }
  };

  const openPreview = async (item: LocalItem) => {
    const kind = previewKindOf(item);
    if (!kind) return;
    const seq = ++previewSeqRef.current;
    const isStale = () => seq !== previewSeqRef.current;
    stopPreviewVideo();
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    if (kind === 'video') {
      await openVideoPreview(item, seq);
      return;
    }
    setPreview({ item, kind, loading: true, error: null, objectUrl: null, text: null });
    try {
      const { blob } = await downloadLocalFile(ctx, item.path, { inline: true });
      if (isStale()) return;
      if (kind === 'text') {
        const raw = await blob.text();
        if (isStale()) return;
        const MAX_CHARS = 200_000;
        const truncated = raw.length > MAX_CHARS;
        setPreview({
          item,
          kind,
          loading: false,
          error: null,
          objectUrl: null,
          text: truncated ? raw.slice(0, MAX_CHARS) : raw,
          truncated,
        });
      } else {
        const typed =
          kind === 'pdf'
            ? new Blob([blob], { type: 'application/pdf' })
            : new Blob([blob], { type: item.mime_type || blob.type || 'application/octet-stream' });
        const url = URL.createObjectURL(typed);
        previewUrlRef.current = url;
        setPreview({
          item,
          kind,
          loading: false,
          error: null,
          objectUrl: url,
          text: null,
        });
      }
    } catch (err) {
      if (isStale()) return;
      if (isAbortError(err)) return;
      handleConnectionIfNeeded(err);
      setPreview({
        item,
        kind,
        loading: false,
        error: localErrorMessage(err, '미리보기를 불러오지 못했습니다.'),
        objectUrl: null,
        text: null,
      });
    }
  };

  // 미리보기·모달을 브라우저/폰 뒤로 가기로 닫습니다.
  // (UI 닫기 버튼은 쌓아 둔 기록을 history.back() 으로 벗겨 내 유령 뒤로 가기를 막습니다.)
  useHistoryOverlay(
    'local-preview',
    preview !== null,
    closePreview,
    {
      active: mode === 'drive',
      patch: () => (preview ? { localPreviewPath: preview.item.path } : null),
    }
  );
  useHistoryOverlay('local-new-folder', newFolderOpen, () => {
    setNewFolderOpen(false);
    setModalError(null);
  });
  useHistoryOverlay('local-rename', renameItem !== null, () => {
    setRenameItem(null);
    setModalError(null);
  });
  useHistoryOverlay(
    'local-move',
    Boolean(moveTargets && moveTargets.length > 0),
    () => setMoveTargets(null)
  );
  useHistoryOverlay('local-delete-trash', deleteTrashTarget !== null, () => {
    setDeleteTrashTarget(null);
    setModalError(null);
  });
  useHistoryOverlay('local-text', textModalOpen, () => {
    setTextModalOpen(false);
    setTextError(null);
  });
  useHistoryOverlay('local-upload-conflict', pendingUpload !== null, () =>
    setPendingUpload(null)
  );
  useHistoryOverlay('local-server', serverModalOpen, () => setServerModalOpen(false));
  // 다중 선택 모드도 뒤로 가기로 닫히게 연동합니다. (선택 바 「취소」도 기록을 깔끔하게 벗김)
  useHistoryOverlay('local-select', selectionMode && mode === 'drive', exitSelectionMode, {
    active: mode === 'drive',
  });

  /** 항목 클릭 한 번 공통 처리
   *  · 일반 클릭 = 바로 열기(폴더 진입 / 파일 미리보기)
   *  · Ctrl(Cmd)+클릭 = 개별 선택(선택 모드가 아니면 선택 모드로 진입)
   *  · Shift+클릭 = 마지막으로 클릭한 기준 항목부터 현재 항목까지 범위 선택 */
  const handleItemClick = (e: React.MouseEvent, item: LocalItem) => {
    if (consumeLongPressClick()) return;
    const index = displayItems.findIndex((it) => it.path === item.path);
    if (e.shiftKey) {
      e.preventDefault();
      const anchorPath = lastAnchorPathRef.current;
      const anchorIndex = anchorPath ? displayItems.findIndex((it) => it.path === anchorPath) : -1;
      if (anchorIndex >= 0 && index >= 0) {
        const [from, to] = anchorIndex <= index ? [anchorIndex, index] : [index, anchorIndex];
        setSelectedPaths(new Set(displayItems.slice(from, to + 1).map((it) => it.path)));
        setSelectionMode(true);
        setBulkError(null);
        return;
      }
      setSelectedPaths(new Set([item.path]));
      setSelectionMode(true);
      lastAnchorPathRef.current = item.path;
      return;
    }
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      if (selectionMode) {
        toggleSelectedPath(item.path);
      } else {
        setSelectedPaths(new Set([item.path]));
        setSelectionMode(true);
        setBulkError(null);
      }
      lastAnchorPathRef.current = item.path;
      return;
    }
    if (selectionMode) {
      toggleSelectedPath(item.path);
      lastAnchorPathRef.current = item.path;
      return;
    }
    lastAnchorPathRef.current = item.path;
    if (item.kind === 'folder') {
      enterFolder(item.path);
      return;
    }
    if (previewKindOf(item)) void openPreview(item);
  };

  const handleViewAll = () => {
    enterFolder('');
  };

  // ----- 렌더링 도우미 -------------------------------------------------------

  const renderDriveActions = (item: LocalItem) => {
    const isBusy = busyPath === item.path;
    const canPreview = item.kind === 'file' && Boolean(previewKindOf(item));
    return (
      <div className="inline-flex items-center gap-0.5 sm:gap-1 justify-end align-middle">
        {canPreview && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void openPreview(item);
            }}
            title="미리보기"
            aria-label={`${item.name} 미리보기`}
            className="inline-flex p-1 sm:p-1.5 text-slate-400 hover:text-violet-700 rounded-md transition-colors"
          >
            <Eye className="w-3.5 h-3.5" />
          </button>
        )}
        {item.kind === 'file' && (
          <button
            type="button"
            disabled={isBusy}
            onClick={(e) => {
              e.stopPropagation();
              void handleDownload(item);
            }}
            title="다운로드"
            aria-label={`${item.name} 다운로드`}
            className="inline-flex p-1 sm:p-1.5 text-slate-400 hover:text-slate-900 disabled:opacity-50 rounded-md transition-colors"
          >
            {isBusy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
          </button>
        )}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setRenameItem(item);
            setRenameName(item.name);
            setModalError(null);
          }}
          title="이름 변경"
          aria-label={`${item.name} 이름 변경`}
          className="inline-flex p-1 sm:p-1.5 text-slate-400 hover:text-slate-900 rounded-md transition-colors"
        >
          <Pencil className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setMoveTargets([item]);
          }}
          title="다른 폴더로 이동"
          aria-label={`${item.name} 이동`}
          className="inline-flex p-1 sm:p-1.5 text-slate-400 hover:text-slate-900 rounded-md transition-colors"
        >
          <FolderInput className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          disabled={isBusy}
          onClick={(e) => {
            e.stopPropagation();
            void handleTrashItem(item);
          }}
          title="휴지통으로 이동"
          aria-label={`${item.name} 휴지통으로 이동`}
          className="inline-flex p-1 sm:p-1.5 text-slate-400 hover:text-red-600 disabled:opacity-50 rounded-md transition-colors"
        >
          {isBusy ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Trash2 className="w-3.5 h-3.5" />
          )}
        </button>
      </div>
    );
  };

  const renderTrashActions = (item: LocalTrashItem) => {
    const isBusy = busyPath === item.id;
    const unavailable = item.available === false;
    return (
      <div className="inline-flex items-center gap-0.5 sm:gap-1 justify-end align-middle">
        <button
          type="button"
          disabled={isBusy || unavailable}
          onClick={(e) => {
            e.stopPropagation();
            void handleRestore(item);
          }}
          title={unavailable ? '원본 파일이 없어 복원할 수 없습니다' : '원래 위치로 복원'}
          aria-label={`${item.name} 복원`}
          className="inline-flex items-center gap-1 p-1 sm:p-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 rounded-md transition-colors"
        >
          {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
          <span className="hidden sm:inline">복원</span>
        </button>
        <button
          type="button"
          disabled={isBusy}
          onClick={(e) => {
            e.stopPropagation();
            setDeleteTrashTarget(item);
            setModalError(null);
          }}
          title="영구 삭제"
          aria-label={`${item.name} 영구 삭제`}
          className="inline-flex items-center gap-1 p-1 sm:p-1.5 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-40 rounded-md transition-colors"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">영구 삭제</span>
        </button>
      </div>
    );
  };

  const renderDriveList = () => (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      {isInSubfolder && !isSearchActive && (
        <button
          type="button"
          onClick={() => enterFolder(parentPath)}
          data-drop-target-key="back"
          data-drop-folder-path={parentPath}
          onDragOver={(e) => handleDragOverTarget(e, 'back', parentPath)}
          onDragLeave={(e) => handleDragLeaveTarget(e, 'back')}
          onDrop={(e) => void handleDropOnTarget(e, parentPath)}
          className={`w-full flex items-center gap-2.5 px-4 py-3 bg-slate-50/70 hover:bg-violet-50/60 border-b border-slate-200 text-left transition-colors ${
            dragOverKey === 'back' ? 'ring-2 ring-inset ring-violet-500 bg-violet-50' : ''
          }`}
        >
          <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-violet-100 text-violet-700 shrink-0">
            <ArrowLeft className="w-5 h-5" />
          </span>
          <span className="text-sm font-semibold text-slate-800">뒤로 가기</span>
          <span className="text-xs font-medium text-slate-500 truncate">
            {parentPath ? `${folderLabelOfPath(parentPath)}(으)로` : '전체 폴더로'}
          </span>
        </button>
      )}
      <table className="w-full table-fixed text-left border-collapse">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
            <th className="py-2.5 pl-4 pr-2 min-w-0">
              <button
                type="button"
                onClick={() => {
                  if (sortField === 'name') setSortOrder((o) => (o === 'asc' ? 'desc' : 'asc'));
                  else {
                    setSortField('name');
                    setSortOrder('asc');
                  }
                }}
                className="inline-flex items-center gap-1 hover:text-slate-900"
              >
                이름
                <ArrowUpDown className="w-3 h-3" />
              </button>
            </th>
            <th className="py-2.5 px-2 sm:px-3 text-right w-20 sm:w-24 hidden sm:table-cell">
              <button
                type="button"
                onClick={() => {
                  if (sortField === 'size') setSortOrder((o) => (o === 'asc' ? 'desc' : 'asc'));
                  else {
                    setSortField('size');
                    setSortOrder('desc');
                  }
                }}
                className="inline-flex items-center gap-1 hover:text-slate-900"
              >
                크기
                <ArrowUpDown className="w-3 h-3" />
              </button>
            </th>
            <th className="py-2.5 px-3 text-right hidden lg:table-cell w-32">
              <button
                type="button"
                onClick={() => {
                  if (sortField === 'modified') setSortOrder((o) => (o === 'asc' ? 'desc' : 'asc'));
                  else {
                    setSortField('modified');
                    setSortOrder('desc');
                  }
                }}
                className="inline-flex items-center gap-1 hover:text-slate-900"
              >
                수정일
                <ArrowUpDown className="w-3 h-3" />
              </button>
            </th>
            <th className="py-2.5 pl-1 pr-2 sm:pr-3 text-right w-[7.5rem] sm:w-44">작업</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 text-sm">
          {displayItems.map((item) => {
            const isFolder = item.kind === 'folder';
            const sizeLabel = isFolder ? localFolderSizeCompact(item) : formatBytes(item.size);
            const cellLabel = isFolder ? localFolderSizeCell(item) : formatBytes(item.size);
            const shortDate = formatLocalShortDate(item.modified_at);
            const isChecked = selectionMode && selectedPaths.has(item.path);
            const isDragging = draggingPaths.includes(item.path);
            const parentLabel = isSearchActive
              ? item.parent
                ? folderLabelOfPath(item.parent)
                : '전체 폴더'
              : null;
            return (
              <tr
                key={item.path}
                data-node-path={item.path}
                {...(isFolder
                  ? { 'data-drop-target-key': item.path, 'data-drop-folder-path': item.path }
                  : {})}
                onDragOver={
                  isFolder ? (e) => handleDragOverTarget(e, item.path, item.path) : undefined
                }
                onDragLeave={isFolder ? (e) => handleDragLeaveTarget(e, item.path) : undefined}
                onDrop={isFolder ? (e) => void handleDropOnTarget(e, item.path) : undefined}
                onTouchStart={(e) => handleItemTouchStart(e, item)}
                onPointerDown={(e) => handleItemPointerDown(e, item)}
                onPointerMove={handleItemPointerMove}
                onPointerUp={handleItemPointerEnd}
                onPointerCancel={handleItemPointerEnd}
                onClick={(e) => handleItemClick(e, item)}
                style={isDragging ? { touchAction: 'none' } : undefined}
                className={`transition-colors cursor-pointer nas-drag-item ${
                  dragOverKey === item.path
                    ? 'bg-violet-50 ring-2 ring-inset ring-violet-500'
                    : isChecked
                      ? 'bg-violet-50/70'
                      : 'hover:bg-slate-50'
                } ${isDragging ? 'opacity-60' : ''}`}
              >
                <td className="py-2.5 pl-4 pr-2 min-w-0">
                  <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0">
                    <button
                      type="button"
                      data-drag-handle={item.path}
                      draggable={!touchUi}
                      onDragStart={(e) => handleItemDragStart(e, item)}
                      onDragEnd={handleItemDragEnd}
                      aria-label={`${item.name} 끌어서 이동`}
                      title="잡아서 폴더로 끌어 이동"
                      onTouchStart={(e) => handleDragHandleTouchStart(e, item)}
                      onClick={handleDragHandleClick}
                      onContextMenu={(e) => e.preventDefault()}
                      style={{ touchAction: 'none' }}
                      className="nas-drag-handle -ml-1 inline-flex shrink-0 items-center justify-center p-1 sm:p-1.5 text-slate-400 hover:text-slate-900 rounded-md cursor-grab active:cursor-grabbing"
                    >
                      <GripVertical className="w-3.5 h-3.5" />
                    </button>
                    {selectionMode ? (
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => {
                          toggleSelectedPath(item.path);
                          lastAnchorPathRef.current = item.path;
                        }}
                        aria-label={`${item.name} 선택`}
                        className="h-4 w-4 shrink-0 rounded border-slate-300 accent-violet-600 cursor-pointer"
                      />
                    ) : (
                      <span className="shrink-0 inline-flex">
                        <LocalItemIcon item={item} className="w-4 h-4" />
                      </span>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-slate-900 truncate" title={item.name}>
                        {item.name}
                      </p>
                      <p className="sm:hidden text-[11px] font-mono tabular-nums text-slate-500 truncate">
                        {sizeLabel}
                        {shortDate ? ` · ${shortDate}` : ''}
                        {parentLabel ? ` · ${parentLabel}` : ''}
                      </p>
                      {parentLabel && (
                        <p className="hidden sm:block text-[11px] text-slate-400 truncate">
                          {parentLabel} 폴더
                        </p>
                      )}
                    </div>
                  </div>
                </td>
                <td className="py-2.5 px-2 sm:px-3 text-[11px] sm:text-xs font-mono tabular-nums text-slate-600 text-right whitespace-nowrap hidden sm:table-cell">
                  {isFolder ? (
                    item.size > 0 ? (
                      <span
                        className="text-slate-600"
                        title={`하위 전체 용량 ${formatBytes(item.size)}${
                          typeof item.child_count === 'number' ? ` · 항목 ${item.child_count}개` : ''
                        }`}
                      >
                        {formatBytes(item.size)}
                        {typeof item.child_count === 'number' && (
                          <span className="ml-1 text-[10px] text-slate-400">{item.child_count}개</span>
                        )}
                      </span>
                    ) : (
                      <span className="text-slate-500" title={cellLabel}>
                        {cellLabel}
                      </span>
                    )
                  ) : (
                    formatBytes(item.size)
                  )}
                </td>
                <td className="py-2.5 px-3 text-xs font-mono tabular-nums text-slate-500 text-right hidden lg:table-cell whitespace-nowrap">
                  {formatLocalDateTime(item.modified_at)}
                </td>
                <td
                  className="py-2 sm:py-2.5 pl-0.5 pr-1 sm:pl-1 sm:pr-3 text-right whitespace-nowrap"
                  onClick={(e) => e.stopPropagation()}
                >
                  {selectionMode ? null : renderDriveActions(item)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  const renderDriveGrid = () => (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
      {displayItems.map((item) => {
        const isFolder = item.kind === 'folder';
        const isChecked = selectionMode && selectedPaths.has(item.path);
        const isDragging = draggingPaths.includes(item.path);
        return (
          <div
            key={item.path}
            data-node-path={item.path}
            {...(isFolder
              ? { 'data-drop-target-key': item.path, 'data-drop-folder-path': item.path }
              : {})}
            onDragOver={
              isFolder ? (e) => handleDragOverTarget(e, item.path, item.path) : undefined
            }
            onDragLeave={isFolder ? (e) => handleDragLeaveTarget(e, item.path) : undefined}
            onDrop={isFolder ? (e) => void handleDropOnTarget(e, item.path) : undefined}
            onTouchStart={(e) => handleItemTouchStart(e, item)}
            onPointerDown={(e) => handleItemPointerDown(e, item)}
            onPointerMove={handleItemPointerMove}
            onPointerUp={handleItemPointerEnd}
            onPointerCancel={handleItemPointerEnd}
            onClick={(e) => handleItemClick(e, item)}
            style={isDragging ? { touchAction: 'none' } : undefined}
            className={`bg-white border rounded-xl p-3 flex flex-col gap-2 cursor-pointer transition-colors nas-drag-item ${
              dragOverKey === item.path
                ? 'border-violet-500 ring-2 ring-violet-500 bg-violet-50'
                : isChecked
                  ? 'border-violet-500 ring-1 ring-violet-500/20 bg-violet-50/40'
                  : 'border-slate-200 hover:border-violet-300'
            } ${isDragging ? 'opacity-60' : ''}`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <button
                  type="button"
                  data-drag-handle={item.path}
                  draggable={!touchUi}
                  onDragStart={(e) => handleItemDragStart(e, item)}
                  onDragEnd={handleItemDragEnd}
                  aria-label={`${item.name} 끌어서 이동`}
                  title="잡아서 폴더로 끌어 이동"
                  onTouchStart={(e) => handleDragHandleTouchStart(e, item)}
                  onClick={handleDragHandleClick}
                  onContextMenu={(e) => e.preventDefault()}
                  style={{ touchAction: 'none' }}
                  className="nas-drag-handle -ml-1 inline-flex shrink-0 items-center justify-center p-1 sm:p-1.5 text-slate-400 hover:text-slate-900 rounded-md cursor-grab active:cursor-grabbing"
                >
                  <GripVertical className="w-3.5 h-3.5" />
                </button>
                {selectionMode && (
                  <input
                    type="checkbox"
                    checked={isChecked}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() => {
                      toggleSelectedPath(item.path);
                      lastAnchorPathRef.current = item.path;
                    }}
                    aria-label={`${item.name} 선택`}
                    className="h-4 w-4 shrink-0 rounded border-slate-300 accent-violet-600 cursor-pointer"
                  />
                )}
                <span className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-violet-50 border border-violet-100 shrink-0">
                  <LocalItemIcon item={item} className="w-5 h-5" />
                </span>
              </div>
            </div>
            <div className="min-w-0">
              <p className="text-sm font-medium text-slate-900 truncate" title={item.name}>
                {item.name}
              </p>
              <p className="text-[11px] font-mono tabular-nums text-slate-500 truncate mt-0.5">
                {isFolder
                  ? item.size > 0
                    ? localFolderSizeCompact(item)
                    : `${localFolderSizeCompact(item)} · 폴더`
                  : formatBytes(item.size)}
                {item.modified_at ? ` · ${formatLocalShortDate(item.modified_at)}` : ''}
              </p>
              {isSearchActive && (
                <p className="text-[11px] text-slate-400 truncate">
                  {item.parent ? folderLabelOfPath(item.parent) : '전체 폴더'} 폴더
                </p>
              )}
            </div>
            {!selectionMode && (
              <div
                className="mt-auto pt-2 border-t border-slate-100 flex items-center justify-end"
                onClick={(e) => e.stopPropagation()}
              >
                {renderDriveActions(item)}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );

  const renderTrashList = () => (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <table className="w-full table-fixed text-left border-collapse">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
            <th className="py-2.5 pl-4 pr-2 min-w-0">
              <button
                type="button"
                onClick={() => {
                  if (trashSortField === 'name') setTrashSortOrder((o) => (o === 'asc' ? 'desc' : 'asc'));
                  else {
                    setTrashSortField('name');
                    setTrashSortOrder('asc');
                  }
                }}
                className="inline-flex items-center gap-1 hover:text-slate-900"
              >
                이름 / 원래 위치
                <ArrowUpDown className="w-3 h-3" />
              </button>
            </th>
            <th className="py-2.5 px-2 sm:px-3 text-right w-20 sm:w-24 hidden sm:table-cell">
              <button
                type="button"
                onClick={() => {
                  if (trashSortField === 'size') setTrashSortOrder((o) => (o === 'asc' ? 'desc' : 'asc'));
                  else {
                    setTrashSortField('size');
                    setTrashSortOrder('desc');
                  }
                }}
                className="inline-flex items-center gap-1 hover:text-slate-900"
              >
                크기
                <ArrowUpDown className="w-3 h-3" />
              </button>
            </th>
            <th className="py-2.5 px-3 text-right hidden lg:table-cell w-32">
              <button
                type="button"
                onClick={() => {
                  if (trashSortField === 'deleted') setTrashSortOrder((o) => (o === 'asc' ? 'desc' : 'asc'));
                  else {
                    setTrashSortField('deleted');
                    setTrashSortOrder('desc');
                  }
                }}
                className="inline-flex items-center gap-1 hover:text-slate-900"
              >
                삭제한 때
                <ArrowUpDown className="w-3 h-3" />
              </button>
            </th>
            <th className="py-2.5 pl-1 pr-2 sm:pr-3 text-right w-[7.25rem] sm:w-44">작업</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 text-sm">
          {sortedTrashItems.map((item) => {
            const sizeLabel = formatBytes(item.size);
            const shortDate = formatLocalShortDate(item.deleted_at);
            return (
              <tr key={item.id} className="hover:bg-slate-50 transition-colors">
                <td className="py-2.5 pl-4 pr-2 min-w-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="shrink-0 inline-flex">
                      <LocalItemIcon
                        item={{ kind: item.kind, name: item.name, mime_type: '' }}
                        className="w-4 h-4"
                      />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-slate-900 truncate" title={item.name}>
                        {item.name}
                      </p>
                      <p className="text-[11px] text-slate-500 truncate">
                        <span className="font-mono">{item.original_path}</span>
                      </p>
                      <p className="sm:hidden text-[11px] font-mono tabular-nums text-slate-500 truncate">
                        {sizeLabel}
                        {shortDate ? ` · ${shortDate}` : ''}
                      </p>
                      {item.available === false && (
                        <p className="text-[11px] text-amber-700">원본 파일이 없어 복원할 수 없습니다</p>
                      )}
                    </div>
                  </div>
                </td>
                <td className="py-2.5 px-2 sm:px-3 text-[11px] sm:text-xs font-mono tabular-nums text-slate-600 text-right whitespace-nowrap hidden sm:table-cell">
                  {sizeLabel}
                </td>
                <td className="py-2.5 px-3 text-xs font-mono tabular-nums text-slate-500 text-right hidden lg:table-cell whitespace-nowrap">
                  {formatLocalDateTime(item.deleted_at)}
                </td>
                <td className="py-2 sm:py-2.5 pl-0.5 pr-1 sm:pl-1 sm:pr-3 text-right whitespace-nowrap">
                  {renderTrashActions(item)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  const renderTrashGrid = () => (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
      {sortedTrashItems.map((item) => (
        <div
          key={item.id}
          className="bg-white border border-slate-200 rounded-xl p-3 flex flex-col gap-2"
        >
          <span className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-violet-50 border border-violet-100 shrink-0">
            <LocalItemIcon item={{ kind: item.kind, name: item.name, mime_type: '' }} className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-medium text-slate-900 truncate" title={item.name}>
              {item.name}
            </p>
            <p className="text-[11px] font-mono tabular-nums text-slate-500 truncate mt-0.5">
              {formatBytes(item.size)}
              {item.deleted_at ? ` · ${formatLocalShortDate(item.deleted_at)}` : ''}
            </p>
            <p className="text-[11px] text-slate-400 truncate" title={item.original_path}>
              {item.original_path}
            </p>
          </div>
          <div className="mt-auto pt-2 border-t border-slate-100 flex items-center justify-end">
            {renderTrashActions(item)}
          </div>
        </div>
      ))}
    </div>
  );

  const emptyState = isSearchActive ? (
    <div className="bg-white border border-slate-200 rounded-xl py-16 px-6 text-center">
      <Search className="w-10 h-10 text-slate-300 mx-auto mb-3" />
      <h3 className="text-sm font-semibold text-slate-900">
        {searching ? '검색 중...' : '검색 결과가 없습니다'}
      </h3>
      <p className="text-xs text-slate-500 mt-1.5">
        다른 검색어를 입력하거나 검색창을 비워 폴더 목록으로 돌아가세요.
      </p>
    </div>
  ) : mode === 'trash' ? (
    <div className="bg-white border border-slate-200 rounded-xl py-16 px-6 text-center">
      <Trash2 className="w-10 h-10 text-slate-300 mx-auto mb-3" />
      <h3 className="text-sm font-semibold text-slate-900">휴지통이 비어 있습니다</h3>
      <p className="text-xs text-slate-500 mt-1.5">
        내 PC 파일을 휴지통으로 보내면 여기에 모입니다.
      </p>
    </div>
  ) : category !== 'all' ? (
    <div className="bg-white border border-slate-200 rounded-xl py-16 px-6 text-center">
      <Folder className="w-10 h-10 text-slate-300 mx-auto mb-3" />
      <h3 className="text-sm font-semibold text-slate-900">선택한 유형의 파일이 없습니다</h3>
      <p className="text-xs text-slate-500 mt-1.5">
        다른 필터를 선택하거나 ‘전체’ 탭으로 돌아가세요.
      </p>
    </div>
  ) : (
    <div className="bg-white border border-slate-200 rounded-xl py-16 px-6 text-center">
      <Folder className="w-10 h-10 text-slate-300 mx-auto mb-3" />
      <h3 className="text-sm font-semibold text-slate-900">이 폴더에 아직 파일이 없습니다</h3>
      <p className="text-xs text-slate-500 mt-1.5">
        파일을 이 화면으로 드래그하거나 상단 업로드 버튼을 눌러 내 PC에 저장하세요.
      </p>
      <div className="mt-5 flex items-center justify-center gap-2">
        <button
          type="button"
          onClick={() => uploadInputRef.current?.click()}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-violet-600 hover:bg-violet-700 rounded-lg transition-colors"
        >
          <Upload className="w-3.5 h-3.5" />
          첫 파일 업로드
        </button>
        <button
          type="button"
          onClick={() => {
            setModalError(null);
            setNewFolderName('');
            setNewFolderOpen(true);
          }}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors"
        >
          <FolderPlus className="w-3.5 h-3.5" />
          폴더 만들기
        </button>
      </div>
    </div>
  );

  const uploadsRunning = Boolean(
    uploadTasks &&
      uploadTasks.some((t) => t.status === 'pending' || t.status === 'uploading')
  );

  return (
    <div
      className="flex-1 flex flex-col min-w-0 relative bg-[#faf8ff]"
      onDragOver={(e) => {
        if (mode === 'drive' && e.dataTransfer?.types?.includes('Files')) e.preventDefault();
      }}
      onDrop={(e) => {
        if (mode !== 'drive') return;
        const dropped = Array.from(e.dataTransfer?.files || []);
        if (dropped.length === 0) return;
        e.preventDefault();
        const existingNames = new Set(
          items.filter((i) => i.kind === 'file').map((i) => i.name.toLowerCase())
        );
        const conflicts = dropped
          .filter((f) => existingNames.has(f.name.toLowerCase()))
          .map((f) => f.name);
        if (conflicts.length > 0) {
          setPendingUpload({ files: dropped, conflicts });
          return;
        }
        void runUpload(dropped, false);
      }}
    >
      {/* 숨긴 파일 입력 (다중 파일 업로드) */}
      <input
        ref={uploadInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={handleUploadInputChange}
        aria-label="내 PC에 올릴 파일 선택"
      />

      {/* 상단 헤더: 브레드크럼 + 생성/업로드 버튼 */}
      <div className="px-4 sm:px-6 py-3 sm:py-4 bg-white border-b border-violet-100 flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2 sm:gap-4 shrink-0">
        {mode === 'drive' ? (
          <>
            <div className="flex items-center gap-1.5 min-w-0 text-sm">
              <button
                type="button"
                onClick={handleViewAll}
                data-drop-target-key="crumb:root"
                data-drop-folder-path=""
                onDragOver={(e) => handleDragOverTarget(e, 'crumb:root', '')}
                onDragLeave={(e) => handleDragLeaveTarget(e, 'crumb:root')}
                onDrop={(e) => void handleDropOnTarget(e, '')}
                className={`font-semibold whitespace-nowrap rounded px-1 -mx-1 inline-flex items-center gap-1.5 ${
                  dragOverKey === 'crumb:root'
                    ? 'ring-2 ring-violet-500 bg-violet-50 text-violet-900'
                    : currentPath !== ''
                      ? 'text-slate-500 hover:text-slate-900'
                      : 'text-slate-900'
                }`}
              >
                <Laptop className="w-4 h-4 text-violet-600 shrink-0" />
                {rootLabel}
              </button>
              {crumbs.map((crumb, idx) => (
                <span key={crumb.path} className="inline-flex items-center gap-1.5 min-w-0">
                  <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                  <button
                    type="button"
                    onClick={() => enterFolder(crumb.path)}
                    data-drop-target-key={`crumb:${crumb.path}`}
                    data-drop-folder-path={crumb.path}
                    onDragOver={(e) => handleDragOverTarget(e, `crumb:${crumb.path}`, crumb.path)}
                    onDragLeave={(e) => handleDragLeaveTarget(e, `crumb:${crumb.path}`)}
                    onDrop={(e) => void handleDropOnTarget(e, crumb.path)}
                    className={`truncate max-w-[150px] rounded px-1 -mx-1 ${
                      dragOverKey === `crumb:${crumb.path}`
                        ? 'ring-2 ring-violet-500 bg-violet-50 text-violet-900'
                        : idx === crumbs.length - 1
                          ? 'font-semibold text-slate-900'
                          : 'text-slate-500 hover:text-slate-900'
                    }`}
                  >
                    {crumb.name}
                  </button>
                </span>
              ))}
            </div>

            <div className="grid grid-cols-3 sm:flex sm:flex-nowrap sm:items-center sm:justify-end sm:gap-2 sm:shrink-0 gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setModalError(null);
                  setNewFolderName('');
                  setNewFolderOpen(true);
                }}
                className="inline-flex items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1.5 sm:py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap min-w-0"
              >
                <FolderPlus className="w-3.5 h-3.5 shrink-0" />
                새 폴더
              </button>
              <button
                type="button"
                onClick={() => uploadInputRef.current?.click()}
                className="inline-flex items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-3.5 py-1.5 sm:py-2 text-xs font-medium text-white bg-violet-600 hover:bg-violet-700 rounded-lg transition-colors whitespace-nowrap min-w-0"
              >
                <Upload className="w-3.5 h-3.5 shrink-0" />
                파일 업로드
              </button>
              <button
                type="button"
                onClick={openTextModal}
                aria-label="텍스트 파일 작성"
                className="inline-flex items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1.5 sm:py-2 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg transition-colors whitespace-nowrap min-w-0"
              >
                <FileText className="w-3.5 h-3.5 shrink-0" />
                텍스트 작성
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center gap-1.5 min-w-0 text-sm">
              <Trash2 className="w-4 h-4 text-violet-600 shrink-0" />
              <span className="font-semibold text-slate-900 whitespace-nowrap">휴지통</span>
              <span className="text-xs text-slate-500 truncate">
                {status ? `${status.counts.trashed}개` : ''}
              </span>
            </div>
            <p className="text-[11px] sm:text-xs text-slate-500 leading-snug">
              휴지통 항목은 원래 위치로 복원하거나 영구 삭제할 수 있어요.
            </p>
          </>
        )}
      </div>

      {/* 연결 상태 · 용량 스트립 */}
      <div className="px-4 sm:px-6 py-2.5 bg-white border-b border-violet-100 space-y-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0 flex-wrap">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 whitespace-nowrap">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
            내 PC 온라인
          </span>
          <button
            type="button"
            onClick={() => setServerModalOpen(true)}
            title="내 PC 서버 주소 변경"
            className="text-[11px] font-mono text-slate-400 hover:text-violet-700 truncate max-w-[150px] sm:max-w-none underline-offset-2 hover:underline"
          >
            {serverUrl}
          </button>
          <span className="hidden md:inline text-[11px] text-slate-400 whitespace-nowrap">
            마지막 스캔 {formatScanTime(status?.last_scan_at)}
          </span>
          <span className="flex-1" />
          <button
            type="button"
            onClick={() => void handleRescan()}
            disabled={rescanning}
            title="폴더를 다시 스캔해 외부에서 바뀐 파일까지 반영합니다"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] sm:text-xs font-semibold text-violet-800 bg-violet-50 border border-violet-200 hover:bg-violet-100 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            {rescanning ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RotateCw className="w-3.5 h-3.5" />
            )}
            {rescanning ? '재스캔 중...' : 'D:\\ 재스캔'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
          <div className="flex-1 min-w-[170px]">
            <div className="flex items-center justify-between gap-2 text-[11px] mb-1">
              <span className="font-medium text-violet-900 flex items-center gap-1">
                <HardDrive className="w-3 h-3 text-violet-500" />
                {hasDisk ? `${driveLabel} 드라이브 사용량` : '밤 사용량'}
              </span>
              <span className="font-mono tabular-nums text-violet-800 whitespace-nowrap">
                {hasDisk
                  ? `${formatBytes(diskUsedBytes)} / ${formatBytes(diskTotalBytes)}`
                  : `${formatBytes(usedBytes)} / ${limitGb} GB`}
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-violet-100 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${
                  diskUsagePercent >= 100
                    ? 'bg-red-500'
                    : diskUsagePercent >= 80
                      ? 'bg-amber-500'
                      : 'bg-violet-500'
                }`}
                style={{ width: `${Math.max(2, Math.min(100, diskUsagePercent))}%` }}
              />
            </div>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 mt-1 text-[10px] sm:text-[11px] text-violet-700/70">
              {hasDisk ? (
                <span className="tabular-nums">
                  {rootLabel} 사용 {formatBytes(usedBytes)} · {driveLabel} 남은 여유{' '}
                  {formatBytes(diskFreeBytes)}
                </span>
              ) : (
                <span>남은 여유 {formatBytes(remainingBytes)}</span>
              )}
              {status && (
                <span className="tabular-nums">
                  파일 {status.counts.files.toLocaleString()} · 폴더 {status.counts.folders.toLocaleString()} · 휴지통{' '}
                  {status.counts.trashed.toLocaleString()}
                </span>
              )}
              {diskFreeText && <span className="text-violet-400">{diskFreeText}</span>}
            </div>
          </div>
        </div>

        {status && !status.root_exists && (
          <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 leading-snug">
            <span className="font-semibold">D:\BamNAS</span> 폴더를 찾을 수 없습니다. 드라이브가 연결되어 있는지 확인한 뒤{' '}
            <span className="font-semibold">D:\ 재스캔</span>을 눌러 주세요.
          </p>
        )}
      </div>

      {/* 검색 · 타입 필터(전체·문서·이미지·동영상) · 정렬 · 보기 전환 툴바 */}
      {mode === 'drive' && (
        <div className="px-4 sm:px-6 py-2.5 bg-white border-b border-violet-100 flex flex-wrap items-center gap-2 sm:gap-3 shrink-0">
          <div className="relative flex-1 min-w-0 order-1 sm:max-w-xs">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="D:\\BamNAS 파일 검색..."
              aria-label="내 PC 파일 검색"
              className="w-full pl-9 pr-8 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-violet-500 transition-colors"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => setSearchInput('')}
                aria-label="검색어 지우기"
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="order-2 sm:order-3 flex items-center gap-1.5 shrink-0 sm:ml-auto">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0">
              <button
                type="button"
                onClick={() => setViewMode('list')}
                aria-label="목록 보기"
                className={`p-1.5 rounded-md transition-colors ${
                  viewMode === 'list' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                <List className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                aria-label="격자 보기"
                className={`p-1.5 rounded-md transition-colors ${
                  viewMode === 'grid' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
            </div>
            <button
              type="button"
              onClick={toggleSelectMode}
              aria-pressed={selectionMode}
              title={selectionMode ? '선택 모드 종료' : '여러 개 선택해서 한 번에 이동·휴지통'}
              className={`inline-flex items-center gap-1 px-2 py-1.5 text-[11px] sm:text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                selectionMode
                  ? 'text-white bg-violet-600 border-violet-600 hover:bg-violet-700'
                  : 'text-slate-700 bg-white border-slate-200 hover:bg-slate-50'
              }`}
            >
              <CheckSquare className="w-3.5 h-3.5" />
              {selectionMode ? '선택 중' : '선택'}
            </button>
          </div>

          <div className="order-3 sm:order-2 w-full sm:w-auto sm:flex-1 min-w-0 flex items-center gap-1.5">
            <div className="flex-1 min-w-0 flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto no-scrollbar">
              {LOCAL_CATEGORY_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => selectCategoryTab(tab.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    category === tab.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            {!isSearchActive && (
              <select
                value={`${sortField}:${sortOrder}`}
                onChange={(e) => {
                  const [field, order] = e.target.value.split(':') as [LocalSortField, LocalSortOrder];
                  setSortField(field);
                  setSortOrder(order);
                }}
                aria-label="정렬 방식"
                className="shrink-0 px-2 sm:px-2.5 py-1.5 text-[11px] sm:text-xs bg-white border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:border-violet-500"
              >
                <option value="name:asc">이름순 (가나다)</option>
                <option value="modified:desc">최근 수정순</option>
                <option value="modified:asc">오래된 수정순</option>
                <option value="size:desc">큰 파일순</option>
                <option value="size:asc">작은 파일순</option>
                <option value="created:desc">최근 만든순</option>
              </select>
            )}
          </div>

          {isSearchActive && (
            <span className="order-4 text-[11px] text-violet-500 whitespace-nowrap w-full sm:w-auto">
              {searching ? '검색 중...' : `'${searchQuery}' 검색 결과 ${displayItems.length}개`}
            </span>
          )}
        </div>
      )}

      {/* 선택 액션 바: 길게 누르기·선택 버튼으로 진입하면 상단에 고정 표시 */}
      {mode === 'drive' && selectionMode && (
        <div className="sticky top-0 z-20 px-3 sm:px-6 py-2 bg-violet-50 border-b border-violet-200 flex flex-wrap items-center gap-1.5 sm:gap-2 text-[11px] sm:text-xs shrink-0">
          <span className="font-bold text-violet-900 tabular-nums shrink-0 whitespace-nowrap">
            {selectedItems.length}개 선택
          </span>
          <button
            type="button"
            onClick={toggleSelectAll}
            disabled={displayItems.length === 0}
            className="shrink-0 px-2 py-1 rounded-md bg-white border border-violet-200 text-violet-800 font-medium hover:bg-violet-100 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
          >
            {allVisibleSelected ? '전체 해제' : '전체 선택'}
          </button>
          <span className="flex-1" />
          <button
            type="button"
            onClick={handleSelectionMove}
            disabled={selectedItems.length === 0 || bulkBusy}
            title="선택한 항목을 다른 폴더로 이동"
            aria-label="선택한 항목을 다른 폴더로 이동"
            className="shrink-0 inline-flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-md text-slate-800 bg-white border border-violet-200 hover:bg-violet-100 disabled:opacity-40 disabled:cursor-not-allowed font-semibold whitespace-nowrap"
          >
            <FolderInput className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">이동</span>
          </button>
          <button
            type="button"
            onClick={() => void handleBulkTrash()}
            disabled={selectedItems.length === 0 || bulkBusy}
            className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-white bg-red-600 hover:bg-red-700 disabled:opacity-40 disabled:cursor-not-allowed font-semibold whitespace-nowrap"
          >
            {bulkBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
            삭제
          </button>
          <button
            type="button"
            onClick={exitSelectionMode}
            disabled={bulkBusy}
            className="shrink-0 px-2 py-1.5 rounded-md text-slate-600 hover:bg-white hover:text-slate-900 disabled:opacity-40 whitespace-nowrap"
          >
            취소
          </button>
          {bulkError && <p className="w-full text-[11px] text-red-600 leading-snug">{bulkError}</p>}
        </div>
      )}


      {/* 메인 콘텐츠 */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-6">
        {listError ? (
          <div className="bg-white border border-rose-200 rounded-xl py-12 px-6 text-center">
            <XCircle className="w-9 h-9 text-rose-400 mx-auto mb-3" />
            <h3 className="text-sm font-semibold text-slate-900">목록을 불러오지 못했습니다</h3>
            <p className="text-xs text-slate-500 mt-1.5 break-words">{listError}</p>
            <div className="mt-4 flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => void (mode === 'trash' ? loadTrash() : loadDrive())}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-violet-600 hover:bg-violet-700 rounded-lg"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                다시 시도
              </button>
              <button
                type="button"
                onClick={onSwitchToOneDrive}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-violet-800 bg-violet-50 border border-violet-200 hover:bg-violet-100 rounded-lg"
              >
                <Cloud className="w-3.5 h-3.5" />
                OneDrive로 전환
              </button>
            </div>
          </div>
        ) : loading || (!hasLoadedOnce && displayItems.length === 0) ? (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-100">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-12 px-4 flex items-center justify-between animate-pulse">
                <div className="flex items-center gap-3 w-1/2">
                  <div className="w-4 h-4 bg-slate-200 rounded" />
                  <div className="h-3.5 bg-slate-200 rounded w-48" />
                </div>
                <div className="h-3 bg-slate-100 rounded w-24" />
              </div>
            ))}
          </div>
        ) : mode === 'trash' ? (
          trashItems.length === 0 ? (
            emptyState
          ) : viewMode === 'list' ? (
            renderTrashList()
          ) : (
            renderTrashGrid()
          )
        ) : displayItems.length === 0 ? (
          emptyState
        ) : viewMode === 'list' ? (
          renderDriveList()
        ) : (
          renderDriveGrid()
        )}
      </div>

      {/* 모달: 새 폴더 */}
      {newFolderOpen && (
        <div className={MODAL_OVERLAY} role="dialog" aria-modal="true" aria-label="새 폴더 만들기">
          <div className={`${MODAL_CARD} max-w-sm`}>
            <h3 className="text-base font-semibold text-slate-900 mb-1">새 폴더 만들기</h3>
            <p className="text-xs text-slate-500 mb-4">
              <span className="font-medium text-slate-700">「{targetFolderLabel}」</span> 안에 폴더를 만듭니다.
            </p>
            <form onSubmit={handleCreateFolder} className="space-y-4">
              <input
                type="text"
                autoFocus
                required
                maxLength={SCHEMA_LIMITS.NODE_NAME_MAX}
                value={newFolderName}
                onChange={(e) => {
                  setNewFolderName(e.target.value);
                  if (modalError) setModalError(null);
                }}
                placeholder="폴더 이름 입력"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-violet-600"
              />
              {modalError && <p className="text-xs text-rose-600">{modalError}</p>}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setNewFolderOpen(false)}
                  disabled={modalBusy}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-lg disabled:opacity-60"
                >
                  취소
                </button>
                <button
                  type="submit"
                  disabled={modalBusy || !newFolderName.trim()}
                  className="px-4 py-2 text-xs font-medium text-white bg-violet-600 hover:bg-violet-700 disabled:opacity-60 rounded-lg"
                >
                  {modalBusy ? '생성 중...' : '생성'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 모달: 이름 변경 */}
      {renameItem && (
        <div className={MODAL_OVERLAY} role="dialog" aria-modal="true" aria-label="이름 변경">
          <div className={`${MODAL_CARD} max-w-sm`}>
            <h3 className="text-base font-semibold text-slate-900 mb-1">이름 변경</h3>
            <p className="text-xs text-slate-500 mb-4 break-all">
              현재 이름: <span className="font-medium text-slate-700">{renameItem.name}</span>
            </p>
            <form onSubmit={handleRename} className="space-y-4">
              <input
                type="text"
                autoFocus
                required
                maxLength={SCHEMA_LIMITS.NODE_NAME_MAX}
                value={renameName}
                onChange={(e) => {
                  setRenameName(e.target.value);
                  if (modalError) setModalError(null);
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-violet-600"
              />
              {modalError && <p className="text-xs text-rose-600 break-words">{modalError}</p>}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRenameItem(null)}
                  disabled={modalBusy}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-lg disabled:opacity-60"
                >
                  취소
                </button>
                <button
                  type="submit"
                  disabled={modalBusy || !renameName.trim()}
                  className="px-4 py-2 text-xs font-medium text-white bg-violet-600 hover:bg-violet-700 disabled:opacity-60 rounded-lg"
                >
                  {modalBusy ? '저장 중...' : '저장'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 모달: 이동 (폴더 선택) */}
      {moveTargets && moveTargets.length > 0 && (
        <LocalMoveModal
          ctx={ctx}
          targets={moveTargets}
          onClose={() => setMoveTargets(null)}
          onMoved={(destPath) => void handleMoved(destPath)}
        />
      )}

      {/* 모달: 휴지통 영구 삭제 확인 */}
      {deleteTrashTarget && (
        <div className={MODAL_OVERLAY} role="dialog" aria-modal="true" aria-label="영구 삭제 확인">
          <div className={`${MODAL_CARD} max-w-sm`}>
            <div className="flex items-center gap-2.5 mb-2">
              <span className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-red-50 text-red-600 shrink-0">
                <Trash2 className="w-4 h-4" />
              </span>
              <h3 className="text-base font-semibold text-slate-900">영구 삭제</h3>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed break-keep">
              <span className="font-semibold text-slate-900">'{deleteTrashTarget.name}'</span>을(를) 휴지통에서 영구
              삭제합니다. 이 작업은 되돌릴 수 없습니다.
            </p>
            {modalError && <p className="mt-3 text-xs text-rose-600 break-words">{modalError}</p>}
            <div className="flex justify-end gap-2 pt-4">
              <button
                type="button"
                onClick={() => setDeleteTrashTarget(null)}
                disabled={modalBusy}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-lg disabled:opacity-60"
              >
                취소
              </button>
              <button
                type="button"
                onClick={() => void handlePermanentDelete()}
                disabled={modalBusy}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-60 rounded-lg"
              >
                {modalBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                영구 삭제
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 모달: 텍스트 파일 만들기 */}
      {textModalOpen && (
        <div className={MODAL_OVERLAY} role="dialog" aria-modal="true" aria-label="텍스트 파일 만들기">
          <div className={`${MODAL_CARD} max-w-lg`}>
            <h3 className="text-base font-semibold text-slate-900 mb-1">텍스트 파일 만들기</h3>
            <p className="text-xs text-slate-500 mb-4 leading-relaxed">
              입력한 내용을{' '}
              <span className="font-medium text-slate-700">{textFinalName || '텍스트 파일'}</span>(으)로 만들어{' '}
              <span className="font-medium text-slate-700">「{targetFolderLabel}」</span>에 저장합니다.
            </p>
            <form onSubmit={submitTextFile} className="space-y-3.5">
              <div>
                <label htmlFor="local-text-file-name" className="block text-xs font-medium text-slate-700 mb-1">
                  파일 이름 <span className="text-red-500">*</span>
                </label>
                <input
                  id="local-text-file-name"
                  type="text"
                  autoFocus
                  maxLength={SCHEMA_LIMITS.NODE_NAME_MAX}
                  value={textFileName}
                  onChange={(e) => {
                    setTextFileName(e.target.value);
                    if (textError) setTextError(null);
                  }}
                  placeholder="예: 메모.txt"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-violet-600"
                />
                <p className="text-[11px] text-slate-500 mt-1 truncate">
                  {textFileName.trim() ? (
                    <>
                      저장 파일 이름:{' '}
                      <span className="font-medium text-slate-700">{textFinalName || '—'}</span>
                    </>
                  ) : (
                    '확장자를 쓰지 않으면 자동으로 .txt가 붙습니다. (.md · .log · .csv · .json 등은 그대로 저장)'
                  )}
                </p>
              </div>
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label htmlFor="local-text-file-content" className="block text-xs font-medium text-slate-700">
                    내용 <span className="text-red-500">*</span>
                  </label>
                  <span className="text-[11px] text-slate-500 tabular-nums whitespace-nowrap">
                    {textContent.length.toLocaleString()}자 · {formatBytes(textByteLength)} (UTF-8)
                  </span>
                </div>
                <textarea
                  id="local-text-file-content"
                  rows={10}
                  value={textContent}
                  onChange={(e) => {
                    setTextContent(e.target.value);
                    if (textError) setTextError(null);
                  }}
                  placeholder="여기에 내용을 입력하거나 붙여넣으세요."
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-violet-600 resize-y leading-relaxed"
                />
              </div>
              {textError && <p className="text-xs text-rose-600 break-words">{textError}</p>}
              {!textError && (!textFinalName || textContent.trim().length === 0) && (
                <p className="text-[11px] text-amber-700">
                  파일 이름과 내용을 모두 입력하면 올리기 버튼이 활성화됩니다.
                </p>
              )}
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setTextModalOpen(false)}
                  disabled={modalBusy}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-lg disabled:opacity-60"
                >
                  취소
                </button>
                <button
                  type="submit"
                  disabled={!textFinalName || textContent.trim().length === 0 || modalBusy}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-violet-600 hover:bg-violet-700 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg"
                >
                  {modalBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                  올리기
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 모달: 업로드 이름 충돌 확인 */}
      {pendingUpload && (
        <div className={MODAL_OVERLAY} role="dialog" aria-modal="true" aria-label="같은 이름 파일 덮어쓰기 확인">
          <div className={`${MODAL_CARD} max-w-sm`}>
            <h3 className="text-base font-semibold text-slate-900 mb-1">같은 이름의 파일이 있어요</h3>
            <p className="text-xs text-slate-600 leading-relaxed mb-3">
              이 폴더에 같은 이름의 파일 <span className="font-semibold text-slate-900">{pendingUpload.conflicts.length}개</span>가
              있습니다. 덮어쓰면 기존 파일이 새 파일로 바뀝니다.
            </p>
            <ul className="max-h-32 overflow-y-auto bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 space-y-1 text-[11px] font-mono text-slate-700">
              {pendingUpload.conflicts.map((name) => (
                <li key={name} className="truncate" title={name}>
                  {name}
                </li>
              ))}
            </ul>
            <div className="flex justify-end gap-2 pt-4">
              <button
                type="button"
                onClick={() => setPendingUpload(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-lg"
              >
                취소
              </button>
              <button
                type="button"
                onClick={() => {
                  const files = pendingUpload.files;
                  setPendingUpload(null);
                  void runUpload(files, true);
                }}
                className="px-4 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg"
              >
                덮어쓰기
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 업로드 진행 오버레이 */}
      {uploadTasks && (
        <div className={MODAL_OVERLAY} role="dialog" aria-modal="true" aria-label="업로드 진행 상황">
          <div className={`${MODAL_CARD} max-w-md`}>
            <div className="flex items-center justify-between gap-2 mb-1">
              <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                {uploadsRunning ? (
                  <Loader2 className="w-4 h-4 animate-spin text-violet-600" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                )}
                내 PC로 업로드
              </h3>
              <span className="text-[11px] font-mono tabular-nums text-violet-700">
                {uploadTasks.filter((t) => t.status === 'done').length} / {uploadTasks.length}
              </span>
            </div>
            <p className="text-[11px] text-slate-500 mb-3">
              저장 위치: <span className="font-medium text-slate-700">「{targetFolderLabel}」</span>
            </p>
            <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-64 overflow-y-auto">
              {uploadTasks.map((task) => (
                <div key={task.id} className="px-3 py-2.5">
                  <div className="flex items-center gap-2 min-w-0">
                    {task.status === 'done' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    ) : task.status === 'error' ? (
                      <XCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                    ) : task.status === 'uploading' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-violet-600 shrink-0" />
                    ) : (
                      <span className="w-3.5 h-3.5 rounded-full border border-slate-300 shrink-0" />
                    )}
                    <span className="text-xs font-medium text-slate-800 truncate flex-1 min-w-0" title={task.name}>
                      {task.name}
                    </span>
                    <span className="text-[10px] font-mono tabular-nums text-slate-500 shrink-0">
                      {task.status === 'done'
                        ? '완료'
                        : task.status === 'error'
                          ? '실패'
                          : task.status === 'uploading'
                            ? `${task.progress}%`
                            : formatBytes(task.size)}
                    </span>
                  </div>
                  {task.status === 'uploading' && (
                    <div className="mt-1.5 h-1 w-full rounded-full bg-violet-100 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-violet-500 transition-all"
                        style={{ width: `${Math.max(2, task.progress)}%` }}
                      />
                    </div>
                  )}
                  {task.status === 'error' && task.error && (
                    <p className="mt-1 text-[11px] text-rose-600 break-words">{task.error}</p>
                  )}
                </div>
              ))}
            </div>
            <div className="flex justify-end pt-4">
              <button
                type="button"
                onClick={() => setUploadTasks(null)}
                disabled={uploadsRunning}
                className="px-4 py-2 text-xs font-medium text-white bg-violet-600 hover:bg-violet-700 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg"
              >
                {uploadsRunning ? '업로드 중...' : '닫기'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 미리보기 모달 (이미지 · 텍스트 · PDF · 영상) */}
      {preview && (
        <div className={MODAL_OVERLAY} role="dialog" aria-modal="true" aria-label={`${preview.item.name} 미리보기`}>
          <div className="w-full max-w-3xl max-h-[90vh] bg-white border border-slate-200 rounded-xl shadow-lg flex flex-col overflow-hidden">
            <div className="px-4 sm:px-5 py-3 border-b border-violet-100 flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-slate-900 truncate" title={preview.item.name}>
                  {preview.item.name}
                </h3>
                <p className="text-[11px] text-slate-500 truncate">
                  {formatBytes(preview.item.size)} · {preview.item.mime_type || '파일'}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {preview.kind !== 'text' &&
                  !preview.loading &&
                  !preview.error &&
                  (preview.objectUrl || preview.streamUrl) && (
                  <a
                    href={preview.objectUrl || preview.streamUrl || '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2.5 py-1.5 text-[11px] font-medium text-violet-700 bg-violet-50 border border-violet-200 hover:bg-violet-100 rounded-lg"
                  >
                    새 탭에서 열기
                  </a>
                )}
                <button
                  type="button"
                  onClick={closePreview}
                  aria-label="미리보기 닫기"
                  className="p-1.5 text-slate-500 hover:text-violet-900 hover:bg-violet-50 rounded-lg"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 min-h-0 overflow-auto bg-slate-50 p-3 sm:p-4">
              {preview.loading ? (
                <div className="h-48 flex items-center justify-center gap-2 text-xs text-violet-700">
                  <Loader2 className="w-4 h-4 animate-spin text-violet-500" />
                  미리보기 불러오는 중...
                </div>
              ) : preview.error ? (
                <div className="h-48 flex flex-col items-center justify-center gap-2 text-center px-4">
                  <XCircle className="w-8 h-8 text-rose-300" />
                  <p className="text-xs text-slate-600 break-words">{preview.error}</p>
                </div>
              ) : preview.kind === 'text' ? (
                <div>
                  <pre className="w-full whitespace-pre-wrap break-words bg-white border border-slate-200 rounded-lg p-3 sm:p-4 text-xs font-mono text-slate-800 leading-relaxed">
                    {preview.text}
                  </pre>
                  {preview.truncated && (
                    <p className="mt-2 text-[11px] text-amber-700">
                      파일이 커서 앞부분 200,000자만 표시합니다. 전체 내용은 다운로드해서 확인해 주세요.
                    </p>
                  )}
                </div>
              ) : preview.kind === 'pdf' ? (
                <iframe
                  src={preview.objectUrl || ''}
                  title={`${preview.item.name} 미리보기`}
                  className="w-full h-[70vh] bg-white border border-slate-200 rounded-lg"
                />
              ) : preview.kind === 'video' ? (
                preview.videoMessage ? (
                  <div className="min-h-[240px] flex flex-col items-center justify-center gap-3 text-center px-4 py-8">
                    <Film className="w-9 h-9 text-violet-300" />
                    <p className="text-xs text-slate-600 leading-relaxed max-w-md break-words">
                      {preview.videoMessage}
                    </p>
                  </div>
                ) : (
                  <div className="flex flex-col items-center">
                    <video
                      ref={previewVideoRef}
                      key={preview.streamUrl || preview.objectUrl || preview.item.path}
                      controls
                      playsInline
                      autoPlay
                      preload="metadata"
                      src={preview.streamUrl || preview.objectUrl || ''}
                      className="max-h-[70vh] w-full bg-black rounded-lg"
                      onError={() => {
                        setPreview((prev) =>
                          prev && prev.kind === 'video'
                            ? {
                                ...prev,
                                streamUrl: null,
                                videoMessage:
                                  '영상을 재생하지 못했습니다. 브라우저가 지원하지 않는 코덱/형식일 수 있어요. 다운로드해서 PC 플레이어로 재생해 주세요.',
                                notice: null,
                              }
                            : prev
                        );
                      }}
                    />
                    {preview.notice && (
                      <p className="mt-2 text-[11px] text-amber-700 text-center break-words">
                        {preview.notice}
                      </p>
                    )}
                  </div>
                )
              ) : (
                <div className="flex items-center justify-center min-h-[240px]">
                  <img
                    src={preview.objectUrl || ''}
                    alt={preview.item.name}
                    className="max-w-full max-h-[70vh] rounded-lg border border-slate-200 bg-white object-contain"
                  />
                </div>
              )}
            </div>
            <div className="px-4 sm:px-5 py-3 border-t border-violet-100 flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleDownload(preview.item)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-violet-600 hover:bg-violet-700 rounded-lg"
              >
                <Download className="w-3.5 h-3.5" />
                다운로드
              </button>
              <button
                type="button"
                onClick={closePreview}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-lg"
              >
                닫기
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 서버 주소 설정 모달 (온라인 중 주소 변경) */}
      {serverModalOpen && (
        <LocalServerAddressModal
          serverUrl={serverUrl}
          onClose={() => setServerModalOpen(false)}
          onSave={(url) => {
            onChangeServerUrl(url);
            setServerModalOpen(false);
            onToast(`내 PC 서버 주소를 ${url}(으)로 바꿨습니다.`);
          }}
          onTestHealth={async (url) => {
            const result = await checkLocalHealth(url);
            return { online: result.online, error: result.error };
          }}
        />
      )}

      {/* 모바일 터치 드래그 중 손가락을 따라다니는 배지 */}
      {touchDrag && (
        <div
          data-touch-drag-badge=""
          aria-hidden="true"
          style={{
            position: 'fixed',
            left: touchDrag.x,
            top: touchDrag.y,
            transform: 'translate(-50%, calc(-100% - 16px))',
          }}
          className="z-[80] pointer-events-none select-none max-w-[240px] px-2.5 py-1.5 rounded-full bg-slate-900/90 text-white text-xs font-medium shadow-lg whitespace-nowrap truncate"
        >
          {touchDrag.label}
        </div>
      )}
    </div>
  );
}
