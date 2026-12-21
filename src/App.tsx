import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import { Loader2, Menu, ShieldAlert, X } from 'lucide-react';
import type {
  ActivityLog,
  GitHubStorageConfig,
  NasNode,
  NavSection,
  ShareLink,
  StorageEngine,
  UploadOptions,
  UploadTask,
  Workspace,
  WorkspaceMember,
  WorkspaceRole,
} from './types/nas';
import {
  auth,
  completeRedirectSignIn,
  db,
  handleFirestoreError,
  OperationType,
  signOutUser,
} from './lib/firebase';
import {
  addExternalLinkNode,
  createFolder,
  emptyTrash,
  ensureUserProfile,
  fetchFileContent,
  fetchSharedLinkDetail,
  moveNasNodes,
  permanentlyDeleteNode,
  purgeExpiredTrash,
  toggleStarNode,
  trashOrRestoreNode,
  ensurePersonalBamWorkspace,
  updateNasNodeMeta,
  uploadNasFile,
} from './lib/nasService';
import {
  formatBytes,
  generateSafeId,
  canAdminWorkspace,
  canEditWorkspace,
} from './lib/validation';
import {
  BAM_DENIED_MESSAGE,
  BAM_WORKSPACE_ID,
  isAllowedBamAccount,
} from './lib/bamConfig';
import { compressImageForUpload, isCompressibleImage } from './lib/imageCompression';
import {
  assertR2Quota,
  isR2StorageConfig,
  r2QuotaState,
  r2UsageBytes,
} from './lib/r2Storage';
import {
  assertOneDriveQuota,
  fetchOneDriveStatus,
  isOneDriveStorageConfig,
  oneDriveQuotaState,
  oneDriveUsageBytes,
  readOneDriveConfig,
  type OneDriveQuota,
} from './lib/onedriveStorage';
import { ErrorBoundary } from './components/ErrorBoundary';
import { InstallAppButton } from './components/InstallAppButton';
import { DownloadProgressOverlay, type DownloadJobState } from './components/DownloadProgressOverlay';
import { MultiDownloadChoiceModal } from './components/MultiDownloadChoiceModal';
import { FileExplorer } from './components/FileExplorer';
import { FileInspectorDrawer } from './components/FileInspectorDrawer';
import { LoginView } from './components/LoginView';
import { MoveNodesModal } from './components/MoveNodesModal';
import { SharedLinkModal, ShareLinksView } from './components/ShareLinksView';
import { Sidebar } from './components/Sidebar';
import { StorageSettingsView } from './components/StorageSettingsView';
import { ToastNotification, useToast } from './components/ToastNotification';
import { restoreTrashedNodes, undoResultToast } from './lib/trashUndo';
import { UploadProgressOverlay } from './components/UploadProgressOverlay';
import { buildFolderStats } from './lib/folderSize';
import { isTrashExpired } from './lib/trashRetention';
import { downloadNodesAsZip, pickOutermost, safeZipSegment, todayStamp } from './lib/zipDownload';
import { createAbortError, isAbortError } from './lib/downloadTransfer';
import {
  checkLocalHealth,
  normalizeLocalServerUrl,
  readLocalServerUrl,
  readStorageMode,
  saveLocalServerUrl,
  saveStorageMode,
  type LocalHealthState,
  type LocalStatus,
  type StorageMode,
} from './lib/localServerApi';
import { LocalPcExplorer, LocalPcOfflineCard } from './components/LocalPcExplorer';
import { StorageModeSwitch } from './components/StorageModeSwitch';
import {
  isBamHistoryState,
  markTraversalPending,
  readBamHistoryState,
  resetTraversalPending,
  viewKeyOf,
  writeBamHistory,
  type BamHistoryState,
} from './lib/appHistory';
import { useHistoryOverlay } from './lib/historyOverlay';

/** 취소 가능한 짧은 대기 (여러 파일을 순서대로 저장할 때 파일 사이 간격용) */
function waitWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError());
      return;
    }
    let timer = 0;
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(createAbortError());
    };
    timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

// 앱 아이콘(public/icon-192.png) — 안드로이드 앱 아이콘·브라우저 탭 파비콘과 같은 이미지
const BAM_LOGO_URL = `${import.meta.env.BASE_URL}icon-192.png`;

// 노드 목록 첫 스냅샷이 서버에서 오지 않을 때(오프라인 등) 로딩 스켈레톤을 풀어 주는 대기 시간
const NODES_FIRST_LOAD_FALLBACK_MS = 2500;

function NasWorkspaceApp() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);

  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(null);
  // 허용되지 않아 즉시 로그아웃된 계정 이메일 (차단 안내 표시용)
  const [deniedEmail, setDeniedEmail] = useState<string | null>(null);
  // 개인 저장소(워크스페이스) 준비 오류
  const [bootError, setBootError] = useState<string | null>(null);

  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [githubConfig, setGithubConfig] = useState<GitHubStorageConfig | null>(null);
  const [nodes, setNodes] = useState<NasNode[]>([]);
  const [nodesLoading, setNodesLoading] = useState(false);
  const [shares, setShares] = useState<ShareLink[]>([]);
  const [activities, setActivities] = useState<ActivityLog[]>([]);

  const [activeNav, setActiveNav] = useState<NavSection>('drive');
  const [currentFolderId, setCurrentFolderId] = useState<string>('root');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [uploadTasks, setUploadTasks] = useState<UploadTask[]>([]);
  // 폴더 통째로 / 선택 항목 ZIP 다운로드 · 파일 하나/여러 파일 다운로드 진행 상황
  const [downloadJob, setDownloadJob] = useState<DownloadJobState | null>(null);
  // 파일만 2개 이상 선택했을 때 「하나씩 바로 받기 / ZIP으로 묶어 받기」 선택을 기다리는 대상
  const [multiDownloadChoice, setMultiDownloadChoice] = useState<NasNode[] | null>(null);
  // 진행 중인 다운로드 요청을 취소하기 위한 AbortController (단일 · 여러 파일 · ZIP 공통)
  const downloadAbortRef = useRef<AbortController | null>(null);
  // 토스트(+선택적 액션 버튼: 예 '취소하기') — 표시·자동 닫힘·중복 클릭 가드는 훅 안에서 처리합니다.
  const { toast, showToast, handleToastAction, dismissToast } = useToast();
  // OneDrive 실제 드라이브 잔여 용량(참고 표시) — 밤 저장 상한(200GB)과 별개
  const [oneDriveQuota, setOneDriveQuota] = useState<OneDriveQuota | null>(null);

  // ── 저장소 모드: ☁️ OneDrive(기본) | 💻 내 PC (D:\BamNAS 로컬 서버) ──────────
  // 선택 모드와 내 PC 서버 주소는 localStorage에 저장해 다음 방문에도 그대로 이어집니다.
  const [storageMode, setStorageMode] = useState<StorageMode>(() => readStorageMode());
  const [localServerUrl, setLocalServerUrl] = useState<string>(() => readLocalServerUrl());
  const [localHealth, setLocalHealth] = useState<LocalHealthState>('unknown');
  const [localHealthMessage, setLocalHealthMessage] = useState<string | null>(null);
  const [localStatus, setLocalStatus] = useState<LocalStatus | null>(null);
  const localHealthSeqRef = useRef(0);

  // Incoming URL share link (?ws=...&share=...)
  const [incomingShare, setIncomingShare] = useState<ShareLink | null>(null);

  // 상세보기 패널에서 「폴더 이동」을 눌렀을 때 여는 이동 창의 대상
  const [drawerMoveTargets, setDrawerMoveTargets] = useState<NasNode[] | null>(null);

  // ── 안드로이드(브라우저) 뒤로가기 연동 ───────────────────────────────
  // 폴더 진입 · 메뉴 이동 · 상세보기를 window.history에 쌓아 두고,
  // 폰의 뒤로가기에서 사이트를 벗어나지 않고 앱의 이전 화면으로 돌아오게 합니다.
  // (popstate로 되돌린 뒤에는 history.state가 이미 그 화면이므로 다시 push하지 않습니다.)


  // 1. Auth readiness gate — ckehqja@gmail.com 단독 잠금
  //    허용되지 않은 계정은 로그인 직후 즉시 signOut() 하고 데이터는 전혀 읽지 않습니다.
  useEffect(() => {
    void completeRedirectSignIn();
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      if (nextUser && !isAllowedBamAccount(nextUser)) {
        setDeniedEmail(nextUser.email || '(이메일 없음)');
        setUser(null);
        setAuthReady(true);
        setActiveWorkspaceId(null);
        setWorkspace(null);
        setNodes([]);
        setMembers([]);
        setGithubConfig(null);
        try {
          await signOutUser();
        } catch (err) {
          console.warn('Blocked account sign-out failed:', err);
        }
        return;
      }

      setDeniedEmail(null);
      setBootError(null);
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        try {
          await ensureUserProfile(nextUser);
        } catch (err) {
          console.error('Failed ensuring user profile:', err);
        }
        try {
          const wsId = await ensurePersonalBamWorkspace(nextUser);
          setActiveWorkspaceId(wsId || BAM_WORKSPACE_ID);
        } catch (err) {
          console.error('Failed preparing personal workspace:', err);
          setBootError(err instanceof Error ? err.message : '밤 저장소를 준비하지 못했습니다.');
        }
      } else {
        setActiveWorkspaceId(null);
        setWorkspace(null);
        setNodes([]);
        setMembers([]);
        setGithubConfig(null);
      }
    });
    return unsub;
  }, []);

  const uid = user?.uid;
  const allowedUser = isAllowedBamAccount(user);

  // 내 PC 로컬 서버 요청용 Firebase ID 토큰 발급 함수 (401 이면 forceRefresh=true로 재발급)
  const getFirebaseIdToken = useCallback(
    async (forceRefresh?: boolean) => {
      if (!user) throw new Error('로그인이 필요합니다.');
      return user.getIdToken(forceRefresh);
    },
    [user]
  );

  // 내 PC 서버 상태 확인 — 앱 시작(내 PC 모드)·모드 전환·주소 변경·수동 ‘다시 확인’ 때만 1회 호출합니다.
  // (과도한 폴링 없음: 주기적으로 두드리지 않습니다.)
  const runLocalHealthCheck = useCallback(
    async (targetUrl?: string) => {
      const url = normalizeLocalServerUrl(targetUrl ?? localServerUrl);
      const seq = ++localHealthSeqRef.current;
      setLocalHealth('checking');
      setLocalHealthMessage(null);
      const result = await checkLocalHealth(url);
      if (seq !== localHealthSeqRef.current) return;
      if (result.online) {
        setLocalHealth('online');
        setLocalHealthMessage(null);
      } else {
        setLocalHealth('offline');
        setLocalHealthMessage(result.error ?? null);
        setLocalStatus(null);
      }
    },
    [localServerUrl]
  );

  useEffect(() => {
    if (!authReady || !user || !allowedUser || storageMode !== 'local') return;
    void runLocalHealthCheck();
  }, [authReady, user, allowedUser, storageMode, runLocalHealthCheck]);

  /** 저장소 모드 전환 (☁️ OneDrive ↔ 💻 내 PC) */
  const handleChangeStorageMode = useCallback(
    (next: StorageMode) => {
      if (next === storageMode) return;
      saveStorageMode(next);
      setStorageMode(next);
      setSelectedNodeId(null);
      setDrawerMoveTargets(null);
      setActiveNav((prev) => (prev !== 'drive' && prev !== 'trash' ? 'drive' : prev));
      if (next === 'onedrive') {
        setLocalHealth('unknown');
        setLocalHealthMessage(null);
        setLocalStatus(null);
      }
    },
    [storageMode]
  );

  /** 내 PC 서버 주소 저장 (바뀌면 주소 변경을 감지한 효과가 health를 다시 확인) */
  const handleChangeServerUrl = useCallback(
    (raw: string) => {
      const normalized = saveLocalServerUrl(raw);
      if (normalized === localServerUrl) {
        if (storageMode === 'local') void runLocalHealthCheck(normalized);
        return;
      }
      setLocalServerUrl(normalized);
      setLocalStatus(null);
    },
    [localServerUrl, storageMode, runLocalHealthCheck]
  );

  /** 내 PC 서버 연결이 끊겼을 때 상태를 다시 확인합니다. (LocalPcExplorer props로 고정 전달) */
  const handleLocalConnectionLost = useCallback(() => {
    void runLocalHealthCheck();
  }, [runLocalHealthCheck]);

  /** 내 PC 모드 → OneDrive 모드 전환 (LocalPcExplorer · 오프라인 카드용 고정 콜백) */
  const handleSwitchToOneDrive = useCallback(() => {
    handleChangeStorageMode('onedrive');
  }, [handleChangeStorageMode]);

  // Check URL share params once signed in
  useEffect(() => {
    if (!authReady || !uid || !allowedUser) return;
    const params = new URLSearchParams(window.location.search);
    const ws = params.get('ws');
    const shareId = params.get('share');
    if (!ws || !shareId) return;

    fetchSharedLinkDetail(ws, shareId)
      .then((detail) => {
        if (detail) {
          // 주소창의 ?ws=..&share=.. 는 공유 모달을 여는 데만 쓰고 기준 기록에서는 지웁니다.
          // (history.state 는 유지해 뒤로 가기 기록이 꼬이지 않게 합니다)
          if (window.location.search) {
            window.history.replaceState(window.history.state, '', window.location.pathname);
          }
          setIncomingShare(detail);
        }
      })
      .catch(() => {});
  }, [authReady, uid, allowedUser]);

  // 3. Subscribe to active workspace data (Workspace doc, Members, GitHub Config, Nodes, Shares, Activities)
  useEffect(() => {
    if (!authReady || !uid || !allowedUser || !activeWorkspaceId) {
      setWorkspace(null);
      setMembers([]);
      setGithubConfig(null);
      setNodes([]);
      setShares([]);
      setActivities([]);
      return;
    }

    setNodesLoading(true);
    setCurrentFolderId('root');
    setSelectedNodeId(null);

    const wsRef = doc(db, 'workspaces', activeWorkspaceId);
    const unsubWs = onSnapshot(
      wsRef,
      (snap) => {
        // 서버 응답 전 캐시의 '문서 없음'은 무시합니다. (준비 중 화면이 깜빡이는 것을 막습니다)
        if (!snap.exists() && snap.metadata.fromCache) return;
        setWorkspace(snap.exists() ? (snap.data() as Workspace) : null);
      },
      (err) => handleFirestoreError(err, OperationType.GET, `workspaces/${activeWorkspaceId}`)
    );

    const membersPath = `workspaces/${activeWorkspaceId}/members`;
    const unsubMembers = onSnapshot(
      query(
        collection(db, 'workspaces', activeWorkspaceId, 'members'),
        where('workspaceId', '==', activeWorkspaceId),
        limit(100)
      ),
      (snap) => {
        setMembers(snap.docs.map((d) => d.data() as WorkspaceMember));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, membersPath)
    );

    const ghPath = `workspaces/${activeWorkspaceId}/storageConfig/github`;
    const unsubGh = onSnapshot(
      doc(db, 'workspaces', activeWorkspaceId, 'storageConfig', 'github'),
      (snap) => {
        setGithubConfig(snap.exists() ? (snap.data() as GitHubStorageConfig) : null);
      },
      (err) => handleFirestoreError(err, OperationType.GET, ghPath)
    );

    const nodesPath = `workspaces/${activeWorkspaceId}/nodes`;
    // 첫 노드 목록이 서버에서 도착하기 전에는 로딩을 풀지 않습니다.
    // (캐시에서 온 빈 스냅샷으로 loading이 먼저 false가 되면 '이 폴더에 아직 파일이 없습니다'
    //  빈 폴더 화면이 잠깐 떴다가 목록으로 바뀌는 깜빡임이 생깁니다.)
    let nodesFirstLoadSettled = false;
    const nodesFirstLoadTimer = window.setTimeout(() => {
      if (nodesFirstLoadSettled) return;
      nodesFirstLoadSettled = true;
      setNodesLoading(false);
    }, NODES_FIRST_LOAD_FALLBACK_MS);
    const unsubNodes = onSnapshot(
      query(
        collection(db, 'workspaces', activeWorkspaceId, 'nodes'),
        where('workspaceId', '==', activeWorkspaceId),
        limit(300)
      ),
      (snap) => {
        const list = snap.docs.map((d) => d.data() as NasNode);
        if (snap.metadata.fromCache && list.length === 0) {
          // 서버 응답 전 캐시의 빈 결과는 아직 '로딩 완료'가 아닙니다.
          return;
        }
        nodesFirstLoadSettled = true;
        window.clearTimeout(nodesFirstLoadTimer);
        setNodes(list);
        setNodesLoading(false);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, nodesPath)
    );

    const sharesPath = `workspaces/${activeWorkspaceId}/shares`;
    const unsubShares = onSnapshot(
      query(
        collection(db, 'workspaces', activeWorkspaceId, 'shares'),
        where('workspaceId', '==', activeWorkspaceId),
        limit(100)
      ),
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as ShareLink)
          .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
        setShares(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, sharesPath)
    );

    const actPath = `workspaces/${activeWorkspaceId}/activities`;
    const unsubAct = onSnapshot(
      query(
        collection(db, 'workspaces', activeWorkspaceId, 'activities'),
        where('workspaceId', '==', activeWorkspaceId),
        limit(50)
      ),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<ActivityLog, 'id'>) }))
          .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
        setActivities(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, actPath)
    );

    return () => {
      window.clearTimeout(nodesFirstLoadTimer);
      unsubWs();
      unsubMembers();
      unsubGh();
      unsubNodes();
      unsubShares();
      unsubAct();
    };
  }, [authReady, uid, activeWorkspaceId]);

  // 밤은 도범님 단독 소유자 워크스페이스입니다.
  const currentRole: WorkspaceRole | null = useMemo(() => {
    if (!uid || !allowedUser) return null;
    const found = members.find((m) => m.uid === uid);
    return found?.role ?? 'owner';
  }, [members, uid, allowedUser]);

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedNodeId) ?? null,
    [nodes, selectedNodeId]
  );

  // ── 브라우저/안드로이드 뒤로 가기 연동 ─────────────────────────────────
  // App 소유 화면(OneDrive 폴더·상세/미리보기 패널·내 PC 전체/휴지통 전환·저장소 모드)과
  // 오버레이(모바일 사이드바·이동/다운로드 선택 모달 등)를 window.history 에 동기화합니다.
  // 내 PC 폴더 경로와 미리보기·모달은 LocalPcExplorer 가 자기 몫의 기록을 직접 쌓고 복원합니다.
  // popstate 로 화면을 되돌릴 때는 어떤 경우에도 새 기록을 push 하지 않습니다.
  const historyBootRef = useRef(false);
  const pendingGoRef = useRef(false);
  const storageModeRef = useRef(storageMode);
  storageModeRef.current = storageMode;
  const workspaceId = workspace?.id ?? null;
  const workspaceIdRef = useRef<string | null>(null);
  workspaceIdRef.current = workspaceId;

  useEffect(() => {
    if (!workspaceId) return;
    const cur = readBamHistoryState();
    const makeFreshState = (
      mode: StorageMode,
      step: number,
      viewTrail: BamHistoryState['viewTrail']
    ): BamHistoryState => ({
      __bam: true,
      mode,
      nav: activeNav,
      workspaceId,
      folderId: mode === 'onedrive' ? currentFolderId : 'root',
      nodeId: mode === 'onedrive' ? selectedNodeId : null,
      localPath: '',
      localPreviewPath: null,
      localTrail: [{ path: '', step }],
      viewTrail,
      overlay: mode === 'onedrive' && selectedNodeId ? 'onedrive-preview' : null,
      step,
    });

    if (!historyBootRef.current) {
      historyBootRef.current = true;
      if (storageMode === 'local') {
        // 내 PC 모드 첫 진입: LocalPcExplorer 가 이미 자기 항목을 만들었으면 그대로 두고,
        // 내 PC 화면이 아직 안 떴을 때만 현재 항목을 내 PC 기준으로 바꿉니다.
        if (!cur || cur.mode !== 'local') {
          writeBamHistory(
            makeFreshState('local', 0, [{ key: viewKeyOf('local', activeNav, 'root', null), step: 0 }]),
            'replace'
          );
        }
        return;
      }
      // OneDrive 첫 진입·새로고침: 지금 화면을 기준점으로 덮어써 유령 기록을 만들지 않습니다.
      writeBamHistory(
        makeFreshState('onedrive', 0, [
          { key: viewKeyOf('onedrive', activeNav, currentFolderId, selectedNodeId), step: 0 },
        ]),
        'replace'
      );
      return;
    }

    if (pendingGoRef.current) return;
    if (!cur) {
      writeBamHistory(
        makeFreshState(storageMode, 0, [
          { key: viewKeyOf(storageMode, activeNav, currentFolderId, selectedNodeId), step: 0 },
        ]),
        'replace'
      );
      return;
    }

    const baseSame =
      cur.mode === storageMode &&
      cur.workspaceId === workspaceId &&
      cur.nav === activeNav &&
      (storageMode !== 'onedrive' ||
        (cur.folderId === currentFolderId && cur.nodeId === selectedNodeId));
    if (baseSame) return;

    const newKey = viewKeyOf(storageMode, activeNav, currentFolderId, selectedNodeId);
    const trail = cur.viewTrail ?? [];

    // 저장소 모드가 바뀌면 새 기준 항목을 만들거나, 이전에 보던 화면 기록으로 되돌아갑니다.
    if (cur.mode !== storageMode) {
      const modeTarget = [...trail].reverse().find((e) => e.key === newKey && e.step < cur.step);
      if (modeTarget && storageMode === 'onedrive') {
        pendingGoRef.current = true;
        markTraversalPending();
        window.history.go(modeTarget.step - cur.step);
        return;
      }
      const nextStep = cur.step + 1;
      writeBamHistory(
        makeFreshState(storageMode, nextStep, [...trail, { key: newKey, step: nextStep }]),
        'push'
      );
      return;
    }

    // 이미 지나온 화면(상위 폴더·이전 화면)으로 돌아가는 것이면 새로 쌓지 않고 그 항목으로 되돌립니다.
    // (UI 뒤로 가기·빵부스러기·상세 패널이 닫히며 화면이 바뀌는 경우 포함)
    const target = [...trail].reverse().find((e) => e.key === newKey && e.step < cur.step);
    if (target) {
      pendingGoRef.current = true;
      markTraversalPending();
      window.history.go(target.step - cur.step);
      return;
    }

    const nextStep = cur.step + 1;
    const nextOverlay = storageMode === 'onedrive' && selectedNodeId ? 'onedrive-preview' : null;

    if (cur.overlay !== null) {
      // 오버레이(모달·드로어·미리보기)가 열린 항목 위에서 화면이 바뀌면
      // 새 항목을 또 쌓지 않고 현재 항목을 새 화면으로 바꿔치기합니다. (유령 뒤로 가기 방지)
      if (
        storageMode === 'onedrive' &&
        cur.overlay === 'onedrive-preview' &&
        cur.nodeId !== null &&
        selectedNodeId !== null &&
        cur.folderId === currentFolderId &&
        cur.nav === activeNav
      ) {
        // 미리보기에서 다른 파일 미리보기로 전환
        const replacedTrail =
          trail.length > 0 && trail[trail.length - 1].step === cur.step
            ? [...trail.slice(0, -1), { key: newKey, step: cur.step }]
            : [...trail, { key: newKey, step: cur.step }];
        writeBamHistory(
          {
            ...cur,
            mode: 'onedrive',
            nav: activeNav,
            workspaceId,
            folderId: currentFolderId,
            nodeId: selectedNodeId,
            overlay: 'onedrive-preview',
            viewTrail: replacedTrail,
          },
          'replace'
        );
        return;
      }
      writeBamHistory(
        {
          ...cur,
          mode: storageMode,
          nav: activeNav,
          workspaceId,
          folderId: storageMode === 'onedrive' ? currentFolderId : cur.folderId,
          nodeId: storageMode === 'onedrive' ? selectedNodeId : null,
          overlay: storageMode === 'onedrive' ? nextOverlay : null,
          viewTrail: [...trail, { key: newKey, step: cur.step }],
          step: cur.step,
        },
        'replace'
      );
      return;
    }

    // 내 PC 안에서 전체 파일 ↔ 휴지통 전환: 폴더 경로 기록은 그대로 두고 화면만 새로 쌓습니다.
    if (storageMode === 'local') {
      writeBamHistory(
        {
          ...cur,
          mode: 'local',
          nav: activeNav,
          workspaceId,
          folderId: cur.folderId,
          nodeId: null,
          overlay: null,
          viewTrail: [...trail, { key: newKey, step: nextStep }],
          step: nextStep,
        },
        'push'
      );
      return;
    }

    // 새 화면(폴더 진입·다른 폴더·다른 메뉴 등) → 기록을 새로 쌓습니다.
    writeBamHistory(
      {
        ...cur,
        mode: 'onedrive',
        nav: activeNav,
        workspaceId,
        folderId: currentFolderId,
        nodeId: selectedNodeId,
        overlay: nextOverlay,
        viewTrail: [...trail, { key: newKey, step: nextStep }],
        localPath: '',
        localPreviewPath: null,
        localTrail: [{ path: '', step: nextStep }],
        step: nextStep,
      },
      'push'
    );
  }, [workspaceId, storageMode, activeNav, currentFolderId, selectedNodeId]);

  /** 상세/미리보기 패널 닫기 — 쌓아 둔 기록을 벗겨 내고 아래 화면으로 돌아갑니다. */
  const handleCloseInspector = useCallback(() => {
    const cur = readBamHistoryState();
    if (cur && cur.mode === 'onedrive' && cur.overlay === 'onedrive-preview') {
      markTraversalPending();
      window.history.back();
      return;
    }
    setSelectedNodeId(null);
  }, []);

  /** 사이드바 메뉴 이동. 모바일 드로어가 열려 있으면 드로어 기록을 새 화면 기록으로 바꿔치기해
   *  뒤로 가기 한 번에 이전 화면으로 돌아가게 합니다. (유령 기록 방지) */
  const handleSelectNav = useCallback(
    (nav: NavSection) => {
      const cur = readBamHistoryState();
      const nextNodeId = nav === 'drive' ? selectedNodeId : null;
      if (mobileMenuOpen) {
        setMobileMenuOpen(false);
        if (cur && cur.overlay === 'app-mobile-menu' && nav !== activeNav) {
          const key = viewKeyOf(cur.mode, nav, cur.folderId, nextNodeId);
          const trail = cur.viewTrail ?? [];
          window.history.replaceState(
            {
              ...cur,
              nav,
              nodeId: cur.mode === 'onedrive' ? nextNodeId : cur.nodeId,
              overlay: cur.mode === 'onedrive' && nextNodeId ? 'onedrive-preview' : null,
              viewTrail: [...trail, { key, step: cur.step }],
            },
            ''
          );
        }
      }
      setActiveNav(nav);
      if (nav !== 'drive') setSelectedNodeId(null);
    },
    [mobileMenuOpen, activeNav, selectedNodeId]
  );

  /** OneDrive 폴더 이동 — 상위(조상) 폴더로 돌아가면 기록을 새로 쌓지 않고 되돌립니다. */
  const handleChangeFolder = useCallback(
    (folderId: string) => {
      const cur = readBamHistoryState();
      if (cur && cur.mode === 'onedrive' && cur.folderId === folderId && cur.nav === activeNav) {
        if (selectedNodeId || cur.overlay === 'onedrive-preview') {
          handleCloseInspector();
        }
        return;
      }
      setCurrentFolderId(folderId);
      setSelectedNodeId(null);
    },
    [activeNav, selectedNodeId, handleCloseInspector]
  );

  // App 오버레이(모달·드로어) — 브라우저 뒤로 가기로 닫힙니다.
  // (아래 훅의 효과는 위 화면 동기화 효과보다 나중에 실행되어야 하므로 이 위치에 둡니다.)
  useHistoryOverlay('app-mobile-menu', mobileMenuOpen, () => setMobileMenuOpen(false));
  useHistoryOverlay(
    'app-drawer-move',
    Boolean(drawerMoveTargets && drawerMoveTargets.length > 0),
    () => setDrawerMoveTargets(null)
  );
  useHistoryOverlay('app-multi-download', multiDownloadChoice !== null, () =>
    setMultiDownloadChoice(null)
  );
  useHistoryOverlay('app-incoming-share', incomingShare !== null, () => setIncomingShare(null));

  // 폰/브라우저 뒤로 가기: 앱 기록이면 그 화면으로 복원하고, 앱 밖 기록이면 사이트를 벗어납니다.
  useEffect(() => {
    const handlePopState = (event: PopStateEvent) => {
      pendingGoRef.current = false;
      resetTraversalPending();
      const state = event.state;
      if (!isBamHistoryState(state)) return;
      if (state.workspaceId && workspaceIdRef.current && state.workspaceId !== workspaceIdRef.current) {
        return;
      }
      if (storageModeRef.current !== state.mode) {
        storageModeRef.current = state.mode;
        saveStorageMode(state.mode);
        setStorageMode(state.mode);
      }
      if (state.mode === 'onedrive') {
        setActiveNav(state.nav);
        setCurrentFolderId(state.folderId);
        setSelectedNodeId(state.nodeId);
      } else {
        setActiveNav(state.nav === 'trash' ? 'trash' : 'drive');
        setSelectedNodeId(null);
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const counts = useMemo(() => {
    let allFiles = 0;
    let starred = 0;
    let trash = 0;
    for (const n of nodes) {
      if (n.isTrashed) {
        trash++;
      } else {
        if (n.type === 'file') allFiles++;
        if (n.isStarred) starred++;
      }
    }
    return {
      allFiles,
      starred,
      trash,
      shares: shares.filter((s) => s.active).length,
    };
  }, [nodes, shares]);

  const storageEngine = useMemo<StorageEngine>(
    () =>
      isOneDriveStorageConfig(githubConfig)
        ? 'onedrive'
        : isR2StorageConfig(githubConfig)
          ? 'r2'
          : githubConfig
            ? 'github'
            : 'firebase_inline',
    [githubConfig]
  );

  // OneDrive 모드일 때 실제 드라이브 용량(전체/사용/남음)을 Worker에서 가져옵니다(참고 표시용).
  useEffect(() => {
    if (storageEngine !== 'onedrive' || !githubConfig) {
      setOneDriveQuota(null);
      return;
    }
    let cancelled = false;
    const view = readOneDriveConfig(githubConfig);
    fetchOneDriveStatus(view.workerUrl)
      .then((status) => {
        if (!cancelled && status.connected && status.quota) setOneDriveQuota(status.quota);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [storageEngine, githubConfig]);

  // 저장소 사용량 상태 (상단·사이드바·설정 화면 공통)
  //   · R2      : 워크스페이스 R2 파일 합계 / 9GB 안전 상한
  //   · OneDrive: 워크스페이스 OneDrive 파일 합계 / 200GB 저장 상한 (실제 드라이브 잔여는 참고 표시)
  const storageUsage = useMemo(() => {
    if (storageEngine === 'onedrive') {
      const state = oneDriveQuotaState(oneDriveUsageBytes(nodes), 0);
      return { ...state, oneDriveDriveQuota: oneDriveQuota };
    }
    const usedBytes = r2UsageBytes(nodes);
    return r2QuotaState(usedBytes, 0);
  }, [nodes, storageEngine, oneDriveQuota]);

  // 폴더 크기(하위 전체 합계) — 목록·격자와 상세 패널이 같은 값을 씁니다.
  const folderStats = useMemo(
    () => buildFolderStats(nodes, activeNav === 'trash'),
    [nodes, activeNav]
  );

  // 휴지통 30일 자동 삭제: 워크스페이스를 열 때 / 휴지통에 들어갈 때 한 번 검사합니다.
  const nodesRef = useRef<NasNode[]>([]);
  nodesRef.current = nodes;
  const purgeCheckedRef = useRef<{ workspaceId: string; at: number } | null>(null);

  useEffect(() => {
    if (!authReady || !uid || !user || !workspace || nodesLoading) return;
    const last = purgeCheckedRef.current;
    const now = Date.now();
    if (last && last.workspaceId === workspace.id && now - last.at < 30_000) return;
    purgeCheckedRef.current = { workspaceId: workspace.id, at: now };

    const snapshot = nodesRef.current;
    const expired = snapshot.filter((node) => node.isTrashed && isTrashExpired(node, now));
    if (expired.length === 0) return;

    void (async () => {
      try {
        const result = await purgeExpiredTrash(workspace.id, snapshot, githubConfig, user, now);
        if (result.deleted > 0) {
          showToast(`휴지통에서 30일이 지난 항목 ${result.deleted}개를 자동 삭제했습니다.`);
        } else if (result.failed > 0) {
          showToast(`휴지통 자동 삭제 ${result.failed}건이 실패했습니다.`, 'error');
        }
      } catch (err) {
        console.warn('Trash auto purge failed:', err);
      }
    })();
  }, [authReady, uid, user, workspace, nodesLoading, activeNav, githubConfig]);

  // Handlers
  const handleUploadFiles = async (fileList: FileList | File[], options?: UploadOptions) => {
    if (!user || !activeWorkspaceId) return;
    const files = Array.from(fileList);
    if (files.length === 0) return;
    const preserveOriginal = Boolean(options?.preserveOriginal);

    const targetFolder =
      options?.targetFolderId || (activeNav === 'drive' ? currentFolderId : 'root');
    const engine: StorageEngine = isOneDriveStorageConfig(githubConfig)
      ? 'onedrive'
      : isR2StorageConfig(githubConfig)
        ? 'r2'
        : githubConfig
          ? 'github'
          : 'firebase_inline';

    const newTasks: UploadTask[] = files.map((file) => ({
      id: generateSafeId('up'),
      fileName: file.name,
      size: file.size,
      status: 'pending',
      progress: 0,
      provider: engine,
    }));

    // 이미 진행 중인 업로드가 있으면 그 항목은 유지하고, 끝난 이전 목록은 정리합니다.
    setUploadTasks((prev) => {
      const stillActive = prev.filter(
        (task) => task.status === 'pending' || task.status === 'compressing' || task.status === 'uploading'
      );
      return [...stillActive, ...newTasks].slice(0, 200);
    });

    const updateTask = (taskId: string, patch: Partial<UploadTask>) =>
      setUploadTasks((prev) =>
        prev.map((task) => (task.id === taskId ? { ...task, ...patch } : task))
      );

    // 1) 원본 화질 옵션이 꺼져 있으면 사진을 먼저 자동 압축합니다.
    //    200GB 상한 검사와 업로드는 압축된 실제 크기를 기준으로 합니다.
    const preparedFiles: File[] = [];
    for (let i = 0; i < files.length; i++) {
      const originalFile = files[i];
      const taskId = newTasks[i].id;
      let readyFile = originalFile;

      if (!preserveOriginal && isCompressibleImage(originalFile)) {
        updateTask(taskId, { status: 'compressing', progress: 3 });
        try {
          const result = await compressImageForUpload(originalFile);
          readyFile = result.file;
          if (result.compressed) {
            updateTask(taskId, {
              fileName: result.file.name,
              originalName: originalFile.name,
              originalSize: result.originalSize,
              size: result.file.size,
              compressed: true,
              originalDimensions: `${result.originalWidth}×${result.originalHeight}`,
              finalDimensions: `${result.width}×${result.height}`,
              progress: 0,
            });
          }
        } catch (compressErr) {
          console.warn('Image compression skipped:', originalFile.name, compressErr);
        }
        updateTask(taskId, { status: 'pending', progress: 0 });
      }
      preparedFiles.push(readyFile);
    }

    // 2) 저장 상한 검사 (압축된 실제 크기 기준으로 초과분을 막습니다)
    if (engine === 'r2' || engine === 'onedrive') {
      const incomingBytes = preparedFiles.reduce((sum, file) => sum + file.size, 0);
      try {
        if (engine === 'r2') assertR2Quota(nodes, incomingBytes);
        else assertOneDriveQuota(nodes, incomingBytes);
      } catch (quotaErr) {
        const msg = quotaErr instanceof Error ? quotaErr.message : '저장 용량 상한 초과';
        showToast(msg, 'error');
        setUploadTasks((prev) =>
          prev.map((task) =>
            newTasks.some((created) => created.id === task.id) && task.status !== 'done'
              ? { ...task, status: 'error', progress: 100, errorMessage: msg }
              : task
          )
        );
        return;
      }
    }

    // 3) 순차 업로드 + 진행률 갱신 (전용 업로드 화면이 uploadTasks를 실시간으로 그립니다)
    for (let i = 0; i < preparedFiles.length; i++) {
      const file = preparedFiles[i];
      const taskId = newTasks[i].id;
      updateTask(taskId, { status: 'uploading', progress: 2 });
      try {
        await uploadNasFile(activeWorkspaceId, targetFolder, file, user, githubConfig, (percent) => {
          updateTask(taskId, { progress: Math.max(2, Math.min(99, Math.round(percent))) });
        });
        updateTask(taskId, { status: 'done', progress: 100 });
      } catch (err) {
        const msg = err instanceof Error ? err.message : '업로드 실패';
        updateTask(taskId, { status: 'error', progress: 100, errorMessage: msg });
      }
    }
  };

  /** 휴지통 비우기: 모든 항목을 즉시 영구 삭제합니다. */
  const handleEmptyTrash = async () => {
    if (!user || !workspace) return;
    const result = await emptyTrash(workspace.id, nodes, githubConfig, user);
    if (selectedNodeId) setSelectedNodeId(null);
    if (result.deleted > 0) {
      showToast(`휴지통을 비웠습니다 (${result.deleted}개 항목 영구 삭제).`);
    }
    if (result.failed > 0) {
      showToast(`휴지통 항목 ${result.failed}개를 지우지 못했습니다. 잠시 후 다시 시도해 주세요.`, 'error');
    }
  };

  /** 진행 중인 다운로드(단일 파일 · 여러 파일 · ZIP)를 취소합니다. */
  const handleCancelDownload = () => {
    downloadAbortRef.current?.abort();
  };

  /** 폴더 통째로 / 선택 항목을 ZIP 하나로 묶어 내려받습니다. */
  const runZipDownload = async (roots: NasNode[], zipFileName: string) => {
    if (!activeWorkspaceId || roots.length === 0) return;
    const safeName = zipFileName.endsWith('.zip') ? zipFileName : `${zipFileName}.zip`;
    // 이전 다운로드가 남아 있으면 먼저 취소하고 새 요청을 시작합니다.
    downloadAbortRef.current?.abort();
    const controller = new AbortController();
    downloadAbortRef.current = controller;
    setDownloadJob({
      title: safeName,
      phase: 'preparing',
      totalFiles: 0,
      fetchedFiles: 0,
      currentName: '',
      percent: 0,
      failures: [],
      mode: 'zip',
    });

    let lastPaint = 0;
    try {
      const result = await downloadNodesAsZip({
        workspaceId: activeWorkspaceId,
        githubConfig,
        roots,
        allNodes: nodes,
        zipFileName: safeName,
        signal: controller.signal,
        onProgress: (state) => {
          const now = Date.now();
          if (state.phase !== 'done' && now - lastPaint < 120) return;
          lastPaint = now;
          setDownloadJob((prev) => (prev ? { ...prev, ...state } : prev));
        },
      });
      setDownloadJob((prev) =>
        prev
          ? {
              ...prev,
              phase: 'done',
              percent: 100,
              currentName: '',
              failures: result.failures,
              fileCount: result.fileCount,
              zipBytes: result.zipBytes,
            }
          : prev
      );
      if (result.failures.length > 0) {
        showToast(`ZIP에 담지 못한 파일이 ${result.failures.length}개 있습니다.`, 'error');
      }
    } catch (err) {
      if (controller.signal.aborted || isAbortError(err)) {
        setDownloadJob(null);
        showToast('다운로드를 취소했습니다.');
        return;
      }
      const message = err instanceof Error ? err.message : 'ZIP 다운로드 실패';
      setDownloadJob((prev) => (prev ? { ...prev, error: message } : prev));
      showToast(message, 'error');
    } finally {
      if (downloadAbortRef.current === controller) downloadAbortRef.current = null;
    }
  };

  /** 여러 파일을 압축 없이 파일별로 순서대로 바로 저장합니다. (「하나씩 바로 받기」) */
  const runMultiFileDownload = async (targets: NasNode[]) => {
    if (!activeWorkspaceId || targets.length === 0) return;
    const files = targets.filter((node) => node.type === 'file');
    if (files.length === 0) return;
    const totalFiles = files.length;

    downloadAbortRef.current?.abort();
    const controller = new AbortController();
    downloadAbortRef.current = controller;
    const { signal } = controller;

    setDownloadJob({
      title: `선택한 파일 ${totalFiles}개 · 하나씩 바로 받기`,
      phase: 'preparing',
      totalFiles,
      fetchedFiles: 0,
      currentName: files[0]?.name ?? '',
      percent: 0,
      failures: [],
      mode: 'multi',
      fileCount: 0,
      loadedBytes: 0,
      totalBytes: Math.max(0, Number(files[0]?.size) || 0),
    });

    const failures: string[] = [];
    let savedCount = 0;
    let lastPaint = 0;

    const triggerSave = (blob: Blob, name: string) => {
      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 15000);
    };

    try {
      for (let i = 0; i < files.length; i += 1) {
        if (signal.aborted) throw createAbortError();
        const node = files[i];
        setDownloadJob((prev) =>
          prev
            ? {
                ...prev,
                phase: 'fetching',
                fetchedFiles: i,
                currentName: node.name,
                loadedBytes: 0,
                totalBytes: Math.max(0, Number(node.size) || 0),
                percent: Math.round((i / totalFiles) * 100),
                failures: [...failures],
              }
            : prev
        );
        lastPaint = 0;

        try {
          if (node.storageProvider === 'external_link') {
            throw new Error('외부 링크 항목은 하나씩 바로 받기를 지원하지 않습니다. ZIP으로 묶어 받으면 .url 파일로 저장됩니다.');
          }
          const { blob, objectUrl } = await fetchFileContent(activeWorkspaceId, node, githubConfig, {
            signal,
            onProgress: (loaded, total) => {
              const now = Date.now();
              if (now - lastPaint < 100) return;
              lastPaint = now;
              setDownloadJob((prev) => {
                if (!prev) return prev;
                const currentTotal = total > 0 ? total : Math.max(0, Number(node.size) || 0);
                return {
                  ...prev,
                  phase: 'fetching',
                  loadedBytes: loaded,
                  totalBytes: currentTotal,
                  percent: Math.min(
                    99,
                    Math.round(((i + (currentTotal > 0 ? Math.min(1, loaded / currentTotal) : 0)) / totalFiles) * 100)
                  ),
                };
              });
            },
          });
          if (signal.aborted) {
            URL.revokeObjectURL(objectUrl);
            throw createAbortError();
          }

          // 받은 Blob을 브라우저 다운로드로 즉시 저장합니다. (fetchFileContent의 objectUrl은 미리보기용이므로 따로 정리)
          URL.revokeObjectURL(objectUrl);
          triggerSave(blob, node.name);
          savedCount += 1;
        } catch (err) {
          if (signal.aborted || isAbortError(err)) throw createAbortError();
          const message = err instanceof Error ? err.message : String(err);
          failures.push(`${node.name} — ${message}`);
        }

        if (signal.aborted) throw createAbortError();
        setDownloadJob((prev) =>
          prev
            ? {
                ...prev,
                fetchedFiles: i + 1,
                fileCount: savedCount,
                percent: Math.min(99, Math.round(((i + 1) / totalFiles) * 100)),
                failures: [...failures],
              }
            : prev
        );

        // 브라우저가 연속 저장을 누락하지 않도록 파일 사이에 짧은 간격을 둡니다.
        if (i < files.length - 1) {
          await waitWithSignal(250, signal);
        }
      }

      if (signal.aborted) throw createAbortError();
      setDownloadJob((prev) =>
        prev
          ? {
              ...prev,
              phase: 'done',
              percent: 100,
              fetchedFiles: totalFiles,
              currentName: '',
              fileCount: savedCount,
              failures: [...failures],
            }
          : prev
      );
      if (failures.length > 0) {
        showToast(`저장하지 못한 파일이 ${failures.length}개 있습니다.`, 'error');
      }
    } catch (err) {
      if (signal.aborted || isAbortError(err)) {
        setDownloadJob(null);
        showToast('다운로드를 취소했습니다.');
        return;
      }
      const message = err instanceof Error ? err.message : '다운로드 실패';
      setDownloadJob((prev) => (prev ? { ...prev, error: message } : prev));
      showToast(message, 'error');
    } finally {
      if (downloadAbortRef.current === controller) downloadAbortRef.current = null;
    }
  };

  /** 여러 개 선택 후 다운로드: 파일 1개면 바로, 파일 2개 이상은 받는 방식을 물어보고, 폴더가 섞이면 바로 ZIP으로 묶습니다. */
  const handleDownloadSelection = (targets: NasNode[]) => {
    if (targets.length === 0) return;
    if (targets.length === 1 && targets[0].type === 'file') {
      void handleDownloadNode(targets[0]);
      return;
    }
    if (targets.length === 1) {
      void runZipDownload(targets, `${safeZipSegment(targets[0].name)}.zip`);
      return;
    }
    // 파일만 2개 이상이면 「하나씩 바로 받기 / ZIP으로 묶어 받기」를 고르게 합니다.
    if (targets.every((node) => node.type === 'file')) {
      setMultiDownloadChoice(targets);
      return;
    }
    // 폴더가 1개라도 섞여 있으면 폴더째 개별 저장이 안 되므로 바로 ZIP으로 묶습니다.
    void runZipDownload(targets, `밤-선택파일-${todayStamp()}.zip`);
  };

  /** 선택 항목을 한 번에 휴지통으로 보내거나 복원합니다. (상위 폴더를 고르면 하위 항목은 함께 처리) */
  const handleBulkTrashOrRestore = async (targets: NasNode[], toTrash: boolean) => {
    if (!user || !workspace || targets.length === 0) return { ok: 0, failed: 0 };
    const tops = pickOutermost(
      targets.filter((node) => (toTrash ? !node.isTrashed : node.isTrashed)),
      nodes
    );
    let ok = 0;
    let failed = 0;
    // 실제로 휴지통으로 옮긴 항목만 모읍니다 — 토스트의 「취소하기」로 이 항목들만 복원합니다.
    const trashedNodes: NasNode[] = [];
    for (const node of tops) {
      try {
        await trashOrRestoreNode(workspace.id, node, toTrash, user);
        ok += 1;
        if (toTrash) trashedNodes.push(node);
        if (selectedNodeId === node.id) setSelectedNodeId(null);
      } catch (err) {
        failed += 1;
        console.warn('Bulk trash/restore failed:', node.id, node.name, err);
      }
    }
    if (ok > 0) {
      const failedSuffix = failed > 0 ? ` ${failed}개 항목은 처리하지 못했습니다.` : '';
      if (toTrash) {
        const workspaceId = workspace.id;
        showToast(`${ok}개 항목을 휴지통으로 이동했습니다.${failedSuffix}`, failed > 0 ? 'error' : 'default', {
          action: {
            label: '취소하기',
            onClick: async () => {
              const outcome = await restoreTrashedNodes(
                workspaceId,
                trashedNodes,
                user,
                trashOrRestoreNode,
                (node) => {
                  if (selectedNodeId === node.id) setSelectedNodeId(null);
                }
              );
              const result = undoResultToast(outcome);
              showToast(result.message, result.tone);
            },
          },
        });
      } else {
        showToast(`${ok}개 항목을 복원했습니다.${failedSuffix}`, failed > 0 ? 'error' : 'default');
      }
    } else if (failed > 0) {
      showToast(`${failed}개 항목을 처리하지 못했습니다.`, 'error');
    }
    return { ok, failed };
  };

  /** 선택 항목을 한 번에 영구 삭제합니다. (권한이 없는 항목은 건너뜁니다) */
  const handleBulkPermanentDelete = async (targets: NasNode[]) => {
    if (!user || !workspace || targets.length === 0) {
      return { ok: 0, failed: 0, skipped: 0 };
    }
    const isAdmin = canAdminWorkspace(currentRole);
    const canEdit = canEditWorkspace(currentRole);
    const allowed = targets.filter(
      (node) => isAdmin || (canEdit && node.createdBy === user.uid)
    );
    const skipped = targets.length - allowed.length;
    const tops = pickOutermost(allowed, nodes);
    let ok = 0;
    let failed = 0;
    for (const node of tops) {
      try {
        await permanentlyDeleteNode(workspace.id, node, githubConfig, user, { allNodes: nodes });
        ok += 1;
        if (selectedNodeId === node.id) setSelectedNodeId(null);
      } catch (err) {
        failed += 1;
        console.warn('Bulk permanent delete failed:', node.id, node.name, err);
      }
    }
    if (ok > 0) showToast(`${ok}개 항목을 영구 삭제했습니다.`);
    if (failed > 0) showToast(`${failed}개 항목을 지우지 못했습니다.`, 'error');
    if (skipped > 0 && failed === 0) {
      showToast(`${skipped}개 항목은 권한이 없어 건너뛰었습니다.`, 'error');
    }
    return { ok, failed, skipped };
  };

  /** 선택한 파일·폴더를 다른 폴더(또는 최상위)로 옮깁니다. */
  const handleMoveNodes = async (targets: NasNode[], targetParentId: string) => {
    if (!user || !workspace || targets.length === 0) return;
    const result = await moveNasNodes(
      workspace.id,
      targets.map((node) => node.id),
      targetParentId,
      user,
      nodes
    );
    const targetName =
      targetParentId === 'root'
        ? '전체 파일'
        : nodes.find((node) => node.id === targetParentId)?.name ?? '폴더';

    if (result.moved > 0) {
      showToast(`${result.moved}개 항목을 '${targetName}'(으)로 이동했습니다.`);
    } else if (result.skipped > 0) {
      showToast('이미 그 폴더에 있거나 옮길 수 없는 항목입니다.', 'error');
    }
    if (result.failed > 0) {
      showToast(`${result.failed}개 항목을 이동하지 못했습니다.`, 'error');
    }
    if (result.moved > 0 && selectedNodeId && targets.some((node) => node.id === selectedNodeId)) {
      setSelectedNodeId(null);
    }
  };

  const handleDownloadNode = async (node: NasNode) => {
    if (!activeWorkspaceId) return;
    if (node.type === 'folder') {
      // 폴더는 통째로 ZIP으로 묶어서 내려받습니다.
      await runZipDownload([node], `${safeZipSegment(node.name)}.zip`);
      return;
    }
    if (node.storageProvider === 'external_link') {
      const a = document.createElement('a');
      a.href = node.externalUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.click();
      return;
    }

    // 단일 파일도 진행 창(DownloadProgressOverlay)을 띄우고 진행률·취소를 지원합니다.
    downloadAbortRef.current?.abort();
    const controller = new AbortController();
    downloadAbortRef.current = controller;
    const { signal } = controller;
    const expectedTotal = Math.max(0, Number(node.size) || 0);
    setDownloadJob({
      title: node.name,
      phase: 'preparing',
      totalFiles: 1,
      fetchedFiles: 0,
      currentName: node.name,
      percent: 0,
      failures: [],
      mode: 'single',
      loadedBytes: 0,
      totalBytes: expectedTotal,
    });

    let lastPaint = 0;
    try {
      const { blob, objectUrl } = await fetchFileContent(activeWorkspaceId, node, githubConfig, {
        signal,
        onProgress: (loaded, total) => {
          const now = Date.now();
          const effectiveTotal = total > 0 ? total : expectedTotal;
          const isFinal = effectiveTotal > 0 && loaded >= effectiveTotal;
          if (!isFinal && now - lastPaint < 100) return;
          lastPaint = now;
          setDownloadJob((prev) =>
            prev
              ? {
                  ...prev,
                  phase: 'fetching',
                  loadedBytes: loaded,
                  totalBytes: effectiveTotal,
                  percent:
                    effectiveTotal > 0
                      ? Math.min(99, Math.round((loaded / effectiveTotal) * 100))
                      : prev.percent,
                }
              : prev
          );
        },
      });
      if (signal.aborted) {
        URL.revokeObjectURL(objectUrl);
        throw createAbortError();
      }

      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = node.name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 15000);

      setDownloadJob((prev) =>
        prev
          ? {
              ...prev,
              phase: 'done',
              percent: 100,
              fetchedFiles: 1,
              currentName: '',
              loadedBytes: blob.size,
              totalBytes: prev.totalBytes && prev.totalBytes > 0 ? prev.totalBytes : blob.size,
            }
          : prev
      );
    } catch (err) {
      if (signal.aborted || isAbortError(err)) {
        setDownloadJob(null);
        showToast('다운로드를 취소했습니다.');
        return;
      }
      const message = err instanceof Error ? err.message : '다운로드 실패';
      setDownloadJob((prev) => (prev ? { ...prev, error: message } : prev));
      showToast(message, 'error');
    } finally {
      if (downloadAbortRef.current === controller) downloadAbortRef.current = null;
    }
  };

  const handleDownloadIncomingShare = async () => {
    if (!incomingShare) return;
    try {
      const nodeSnap = await getDoc(
        doc(db, 'workspaces', incomingShare.workspaceId, 'nodes', incomingShare.nodeId)
      );
      if (!nodeSnap.exists()) {
        showToast('원본 파일을 찾을 수 없습니다.', 'error');
        return;
      }
      const nodeData = nodeSnap.data() as NasNode;
      let gh: GitHubStorageConfig | null = null;
      if (nodeData.storageProvider === 'github') {
        const ghSnap = await getDoc(
          doc(db, 'workspaces', incomingShare.workspaceId, 'storageConfig', 'github')
        );
        gh = ghSnap.exists() ? (ghSnap.data() as GitHubStorageConfig) : null;
      }
      const { objectUrl } = await fetchFileContent(incomingShare.workspaceId, nodeData, gh);
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = nodeData.name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 10000);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '공유 파일 다운로드 실패', 'error');
    }
  };

  // 차단 안내 화면 시뮬레이션 (?preview=denied) — 로그아웃 상태에서 안내 문구만 미리 보여 줌 (데이터 접근 없음)
  const devDeniedPreview =
    new URLSearchParams(window.location.search).get('preview') === 'denied';

  // Boot loading
  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#faf8ff] flex items-center justify-center gap-2.5 text-sm text-violet-700">
        <Loader2 className="w-4 h-4 animate-spin text-violet-500" />
        밤 연결 중...
      </div>
    );
  }

  // Unauthenticated (또는 허용되지 않아 로그아웃된 계정)
  if (!user) {
    return <LoginView deniedEmail={deniedEmail ?? (devDeniedPreview ? 'other.user@gmail.com' : null)} />;
  }

  // 잠금 이중 확인 — 로그인 상태라도 허용 계정이 아니면 데이터를 전혀 읽지 않습니다.
  if (!allowedUser) {
    return (
      <div className="min-h-screen bg-[#faf8ff] flex items-center justify-center p-6">
        <div className="w-full max-w-sm bg-white border border-rose-200 rounded-2xl px-6 py-8 text-center shadow-sm">
          <ShieldAlert className="w-8 h-8 text-rose-500 mx-auto" />
          <h1 className="mt-3 text-lg font-bold text-slate-900">{BAM_DENIED_MESSAGE}</h1>
          <p className="mt-2 text-xs text-slate-600 leading-relaxed">
            밤은 도범님 계정으로만 로그인할 수 있습니다. 데이터는 불러오지 않았습니다.
          </p>
          <button
            type="button"
            onClick={() => void signOutUser()}
            className="mt-5 px-4 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg"
          >
            로그아웃
          </button>
        </div>
      </div>
    );
  }

  // 개인 저장소 준비 오류
  if (bootError) {
    return (
      <div className="min-h-screen bg-[#faf8ff] flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-white border border-rose-200 rounded-2xl px-6 py-8 text-center shadow-sm">
          <ShieldAlert className="w-8 h-8 text-rose-500 mx-auto" />
          <h1 className="mt-3 text-lg font-bold text-slate-900">밤 저장소를 준비하지 못했습니다</h1>
          <p className="mt-2 text-xs text-slate-600 break-words">{bootError}</p>
          <div className="mt-5 flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg"
            >
              다시 시도
            </button>
            <button
              type="button"
              onClick={() => void signOutUser()}
              className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
            >
              로그아웃
            </button>
          </div>
        </div>
      </div>
    );
  }

  // 개인 워크스페이스 준비 중
  if (!activeWorkspaceId) {
    return (
      <div className="min-h-screen bg-[#faf8ff] flex items-center justify-center gap-2.5 text-sm text-violet-700">
        <Loader2 className="w-4 h-4 animate-spin text-violet-500" />
        밤 저장소 준비 중...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#faf8ff] text-slate-900 flex">
      <Sidebar
        user={user}
        activeWorkspace={workspace}
        activeNav={activeNav}
        onSelectNav={handleSelectNav}
        onSignOut={() => void signOutUser()}
        counts={counts}
        storageEngine={storageEngine}
        storageUsage={storageUsage}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        storageMode={storageMode}
        onChangeStorageMode={handleChangeStorageMode}
        localHealth={localHealth}
        localStatus={localStatus}
      />

      <div className="flex-1 flex flex-col min-w-0 h-screen overflow-hidden">
        {/* Mobile Top Header */}
        <header className="lg:hidden h-14 px-4 bg-white border-b border-violet-100 flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="메뉴 열기"
            className="p-2 -ml-2 text-violet-700 hover:text-violet-950 rounded-md shrink-0"
          >
            <Menu className="w-5 h-5" />
          </button>
          <span className="min-w-0 flex-1 flex items-center justify-center gap-1.5 text-base font-extrabold text-violet-950">
            <img
              src={BAM_LOGO_URL}
              alt=""
              aria-hidden="true"
              className="w-6 h-6 rounded-md shrink-0 shadow-sm shadow-violet-200"
            />
            <span className="min-w-0 truncate">밤</span>
          </span>
          <InstallAppButton variant="mobile" />
        </header>

        {/* Mobile 저장소 모드 전환 바: ☁️ OneDrive (200GB) | 💻 내 PC (D:) + 온라인/오프라인 배지 */}
        <div className="lg:hidden px-3 py-2 bg-white border-b border-violet-100 flex items-center gap-2 shrink-0">
          <StorageModeSwitch
            mode={storageMode}
            onChange={handleChangeStorageMode}
            health={localHealth}
            compact
            className="flex-1 min-w-0"
          />
        </div>

        {/* Main Workspace Split (Content + Inspector Drawer) */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {workspace ? (
            storageMode === 'local' ? (
              localHealth === 'online' ? (
                <LocalPcExplorer
                  mode={activeNav === 'trash' ? 'trash' : 'drive'}
                  workspaceId={workspace.id}
                  serverUrl={localServerUrl}
                  getIdToken={getFirebaseIdToken}
                  onToast={showToast}
                  onStatusChange={setLocalStatus}
                  onConnectionLost={handleLocalConnectionLost}
                  onSwitchToOneDrive={handleSwitchToOneDrive}
                  onChangeServerUrl={handleChangeServerUrl}
                />
              ) : localHealth === 'offline' ? (
                <LocalPcOfflineCard
                  serverUrl={localServerUrl}
                  health={localHealth}
                  errorMessage={localHealthMessage}
                  onRecheck={handleLocalConnectionLost}
                  onSwitchToOneDrive={handleSwitchToOneDrive}
                  onSaveServerUrl={handleChangeServerUrl}
                />
              ) : (
                <div className="flex-1 flex items-center justify-center gap-2.5 text-sm text-violet-700 bg-[#faf8ff]">
                  <Loader2 className="w-4 h-4 animate-spin text-violet-500" />
                  내 PC 연결 확인 중...
                </div>
              )
            ) : (
            <>
              {(activeNav === 'drive' ||
                activeNav === 'recent' ||
                activeNav === 'starred' ||
                activeNav === 'trash') && (
                <FileExplorer
                  mode={activeNav}
                  nodes={nodes}
                  loading={nodesLoading}
                  currentFolderId={currentFolderId}
                  workspaceId={workspace.id}
                  githubConfig={githubConfig}
                  onChangeFolder={handleChangeFolder}
                  selectedNodeId={selectedNodeId}
                  onSelectNode={(node) => setSelectedNodeId(node.id)}
                  currentRole={currentRole}
                  currentUserId={user.uid}
                  githubConnected={workspace.githubConnected}
                  storageEngine={storageEngine}
                  storageUsage={storageUsage}
                  onUploadFiles={handleUploadFiles}
                  onEmptyTrash={handleEmptyTrash}
                  onCreateFolder={async (name) => {
                    const parentId = activeNav === 'drive' ? currentFolderId : 'root';
                    const folderId = await createFolder(workspace.id, parentId, name, user);
                    showToast(`'${name}' 폴더가 생성되었습니다.`);
                    return folderId;
                  }}
                  onAddExternalLink={async (name, url, desc) => {
                    await addExternalLinkNode(workspace.id, currentFolderId, name, url, desc, user);
                    showToast(`'${name}' 외부 링크가 등록되었습니다.`);
                  }}
                  onToggleStar={async (node) => {
                    await toggleStarNode(workspace.id, node.id, !node.isStarred, user);
                  }}
                  onTrashOrRestore={async (node, toTrash) => {
                    await trashOrRestoreNode(workspace.id, node, toTrash, user);
                    if (selectedNodeId === node.id) setSelectedNodeId(null);
                    if (!toTrash) {
                      showToast(`'${node.name}'을(를) 복원했습니다.`);
                      return;
                    }
                    const workspaceId = workspace.id;
                    showToast(`'${node.name}'을(를) 휴지통으로 이동했습니다.`, 'default', {
                      action: {
                        label: '취소하기',
                        onClick: async () => {
                          try {
                            await trashOrRestoreNode(workspaceId, node, false, user);
                            if (selectedNodeId === node.id) setSelectedNodeId(null);
                            showToast(`'${node.name}'을(를) 복원했습니다.`);
                          } catch (err) {
                            console.warn('Undo trash failed:', node.id, node.name, err);
                            throw new Error(
                              `'${node.name}'을(를) 복원하지 못했습니다. 잠시 후 다시 시도해 주세요.`
                            );
                          }
                        },
                      },
                    });
                  }}
                  onPermanentDelete={async (node) => {
                    try {
                      await permanentlyDeleteNode(workspace.id, node, githubConfig, user, {
                        allNodes: nodes,
                      });
                      if (selectedNodeId === node.id) setSelectedNodeId(null);
                      showToast(`'${node.name}'을(를) 영구 삭제했습니다.`);
                    } catch (err) {
                      showToast(err instanceof Error ? err.message : '영구 삭제 실패', 'error');
                    }
                  }}
                  onRenameOrMove={async (node, newName, newParentId) => {
                    await updateNasNodeMeta(
                      workspace.id,
                      node.id,
                      { name: newName, parentId: newParentId },
                      user
                    );
                    showToast('항목 정보가 수정되었습니다.');
                  }}
                  onDownloadNode={handleDownloadNode}
                  onDownloadSelection={handleDownloadSelection}
                  onBulkTrashOrRestore={handleBulkTrashOrRestore}
                  onBulkPermanentDelete={handleBulkPermanentDelete}
                  onMoveNodes={handleMoveNodes}
                  onOpenStorageSetup={() => setActiveNav('storage')}
                />
              )}

              {activeNav === 'shares' && (
                <ShareLinksView
                  workspaceId={workspace.id}
                  shares={shares}
                  currentRole={currentRole}
                  currentUserId={user.uid}
                  onToast={showToast}
                />
              )}

              {activeNav === 'storage' && (
                <StorageSettingsView
                  workspace={workspace}
                  user={user}
                  currentRole={currentRole}
                  githubConfig={githubConfig}
                  nodes={nodes}
                  activities={activities}
                  onToast={showToast}
                />
              )}

              {selectedNode &&
                (activeNav === 'drive' ||
                  activeNav === 'recent' ||
                  activeNav === 'starred' ||
                  activeNav === 'trash') && (
                  <FileInspectorDrawer
                    workspaceId={workspace.id}
                    node={selectedNode}
                    folderStats={folderStats.get(selectedNode.id)}
                    user={user}
                    currentRole={currentRole}
                    githubConfig={githubConfig}
                    onClose={handleCloseInspector}
                    onToggleStar={(n) => void toggleStarNode(workspace.id, n.id, !n.isStarred, user)}
                    onDownload={handleDownloadNode}
                    onRequestMove={(n) => setDrawerMoveTargets([n])}
                    onToast={showToast}
                  />
                )}
            </>
            )
          ) : (
            <div className="flex-1 flex items-center justify-center p-6 text-sm text-slate-500">
              밤 저장소를 불러오는 중입니다...
            </div>
          )}
        </div>
      </div>

      {/* 상세보기에서 연 「폴더 이동」 창 */}
      {drawerMoveTargets && drawerMoveTargets.length > 0 && (
        <MoveNodesModal
          nodes={nodes}
          targets={drawerMoveTargets}
          onClose={() => setDrawerMoveTargets(null)}
          onMove={async (targetParentId) => {
            await handleMoveNodes(drawerMoveTargets, targetParentId);
            setDrawerMoveTargets(null);
          }}
        />
      )}

      {/* Incoming Share Link Modal */}
      {incomingShare && (
        <SharedLinkModal
          share={incomingShare}
          canDownloadDirectly={allowedUser}
          onDownload={handleDownloadIncomingShare}
          onClose={() => {
            setIncomingShare(null);
            window.history.replaceState(window.history.state, '', window.location.pathname);
          }}
        />
      )}

      {/* 업로드 전용 진행 화면 (업로드가 시작되면 전체 화면으로 표시) */}
      {uploadTasks.length > 0 && (
        <UploadProgressOverlay
          tasks={uploadTasks}
          storageLabel={
            storageEngine === 'onedrive'
              ? 'Microsoft OneDrive'
              : storageEngine === 'r2'
                ? 'Cloudflare R2'
                : storageEngine === 'github'
                  ? 'GitHub'
                  : 'Firebase'
          }
          onClose={() => setUploadTasks([])}
        />
      )}

      {/* 파일 2개 이상 선택 시 다운로드 방식 선택 창 (하나씩 바로 받기 / ZIP으로 묶어 받기) */}
      {multiDownloadChoice && (
        <MultiDownloadChoiceModal
          targets={multiDownloadChoice}
          onDownloadIndividually={() => {
            const targets = multiDownloadChoice;
            setMultiDownloadChoice(null);
            void runMultiFileDownload(targets);
          }}
          onDownloadZip={() => {
            const targets = multiDownloadChoice;
            setMultiDownloadChoice(null);
            void runZipDownload(targets, `밤-선택파일-${todayStamp()}.zip`);
          }}
          onClose={() => setMultiDownloadChoice(null)}
        />
      )}

      {/* 다운로드 진행 화면 (단일 파일 · 여러 파일 순차 · 폴더/선택 항목 ZIP) */}
      {downloadJob && (
        <DownloadProgressOverlay
          job={downloadJob}
          onClose={() => setDownloadJob(null)}
          onCancel={handleCancelDownload}
        />
      )}

      {/* Toast Notification (선택적 액션 버튼: 휴지통 이동 취소하기) */}
      <ToastNotification
        toast={toast}
        onAction={() => void handleToastAction()}
        onDismiss={dismissToast}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <NasWorkspaceApp />
    </ErrorBoundary>
  );
}
