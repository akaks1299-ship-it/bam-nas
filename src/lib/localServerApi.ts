/**
 * 밤 로컬 PC 서버 (bam-local-server-v1) API 클라이언트
 * ------------------------------------------------------------------
 * 도범님 집 PC의 `D:\BamNAS` 폴더를 열어 주는 FastAPI 로컬 서버와 통신합니다.
 *
 * · 기본 주소: http://127.0.0.1:8765  (localStorage에 서버 주소·선택 모드 저장)
 * · 인증: 항상 `Authorization: Bearer <Firebase ID Token>`
 *   - 401 이면 `getIdToken(true)`로 한 번만 재발급해 재시도합니다.
 * · `GET /api/health` 만 인증 없이 공개 (온라인 배지 확인용)
 * · 다운로드/미리보기 파일은 토큰이 필요하므로 fetch → Blob 으로 받습니다.
 * · 서버가 주는 한글 `message`를 우선 사용하고, 없으면 코드/상태별 한글 문구로 바꿉니다.
 */

import {
  createAbortError,
  isAbortError,
  readResponseBlobWithProgress,
} from './downloadTransfer';

export const DEFAULT_LOCAL_SERVER_URL = 'http://127.0.0.1:8765';

/** localStorage 키 (같은 오리진의 다른 앱과 섞이지 않게 bam. 접두어) */
export const LOCAL_SERVER_URL_STORAGE_KEY = 'bam.localServerUrl';
export const STORAGE_MODE_STORAGE_KEY = 'bam.storageMode';

/** 저장소 모드: OneDrive(기존) | 내 PC 로컬 서버 */
export type StorageMode = 'onedrive' | 'local';

/** 내 PC 서버 연결 상태 (배지 표시용) */
export type LocalHealthState = 'unknown' | 'checking' | 'online' | 'offline';

export interface LocalHealth {
  ok: true;
  service: string;
  online: boolean;
}

export interface LocalHealthResult {
  online: boolean;
  health?: LocalHealth;
  error?: string;
}

export interface LocalDiskInfo {
  total_bytes: number;
  used_bytes: number;
  free_bytes: number;
}

export interface LocalUsageInfo {
  used_bytes: number;
  active_bytes: number;
  trash_bytes: number;
  limit_bytes: number | null;
  limit_gb: number | null;
  remaining_bytes: number | null;
  percent: number | null;
}

export interface LocalStatusCounts {
  files: number;
  folders: number;
  trashed: number;
}

export interface LocalScanStats {
  added: number;
  updated: number;
  removed: number;
  files: number;
  folders: number;
  total_bytes: number;
  duration_ms: number;
  last_scan_at: number;
}

export interface LocalStatus {
  ok: true;
  service: string;
  root_label: string;
  root_name?: string;
  drive: string;
  root_exists: boolean;
  disk: LocalDiskInfo | null;
  counts: LocalStatusCounts;
  usage: LocalUsageInfo;
  last_scan_at: number | null;
  last_scan?: LocalScanStats | null;
  scanning: boolean;
}

export type LocalItemKind = 'folder' | 'file';

export interface LocalItem {
  name: string;
  path: string;
  parent: string;
  kind: LocalItemKind;
  size: number;
  mime_type: string;
  created_at: number;
  modified_at: number;
  child_count?: number | null;
}

export interface LocalListResult {
  ok: true;
  path: string;
  parent: string;
  items: LocalItem[];
  count: number;
}

export interface LocalSearchResult {
  ok: true;
  query: string;
  items: LocalItem[];
  count: number;
}

export interface LocalTrashItem {
  id: string;
  name: string;
  kind: LocalItemKind;
  size: number;
  original_path: string;
  deleted_at: number;
  deleted_by: string;
  available?: boolean;
}

export interface LocalRescanResult extends LocalScanStats {
  ok: true;
}

export interface LocalUploadResult {
  ok: true;
  items: LocalItem[];
  count: number;
}

export interface LocalPurgeResult {
  ok: true;
  deleted: { id: string; name: string; original_path: string; size: number }[];
  freed_bytes: number;
}

export interface LocalActivityItem {
  id: number;
  ts: number;
  actor: string;
  action: string;
  target: string;
  details: string;
}

export type LocalSortField = 'name' | 'modified' | 'size' | 'created';
export type LocalSortOrder = 'asc' | 'desc';

/** API 호출에 필요한 값 (서버 주소 + Firebase 토큰 발급 함수 주입) */
export interface LocalApiContext {
  serverUrl: string;
  /** Firebase `user.getIdToken(forceRefresh)` — 401 이면 true로 1회 재발급합니다. */
  getIdToken: (forceRefresh?: boolean) => Promise<string>;
  signal?: AbortSignal;
}

/** 로컬 서버 오류 (서버가 준 한글 메시지 포함) */
export class LocalApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'LocalApiError';
    this.status = status;
    this.code = code;
  }

  /** 네트워크 단절(서버 꺼짐·주소 오류)로 간주되는지 */
  get isNetworkError(): boolean {
    return this.status === 0;
  }

  get isAuthError(): boolean {
    return this.status === 401 || this.status === 403;
  }
}

const ERROR_MESSAGE_BY_CODE: Record<string, string> = {
  missing_token: '로그인이 필요합니다. 다시 로그인한 뒤 시도해 주세요.',
  invalid_stream_token: '영상 스트림 토큰이 만료되었거나 올바르지 않습니다.',
  invalid_token: '로그인 정보를 확인하지 못했습니다. 다시 시도해 주세요.',
  token_expired: '로그인 세션이 만료되었습니다. 다시 시도해 주세요.',
  email_not_allowed: '허용되지 않은 계정입니다.',
  email_not_verified: '이메일 인증이 완료된 계정만 접근할 수 있습니다.',
  invalid_request: '요청 형식이 올바르지 않습니다.',
  invalid_name: '이름이 올바르지 않습니다.',
  invalid_path: '경로가 올바르지 않습니다.',
  path_traversal: '허용되지 않는 경로입니다.',
  not_found: '항목을 찾을 수 없습니다.',
  already_exists: '같은 이름의 항목이 이미 있습니다.',
  storage_limit_exceeded: '밤 저장 상한(200GB)을 넘어 업로드를 차단했습니다.',
  root_not_found: 'D:\\BamNAS 폴더를 찾을 수 없습니다. 드라이브 연결을 확인해 주세요.',
  trash_path_forbidden: '휴지통 내부에는 직접 접근할 수 없습니다.',
  invalid_trash_id: '휴지통 항목 정보가 올바르지 않습니다.',
  trash_item_missing: '휴지통에서 원본을 찾을 수 없습니다.',
  restore_conflict: '원래 위치에 같은 이름의 항목이 이미 있어 복원할 수 없습니다.',
  invalid_move: '폴더를 자신 또는 하위 폴더로 이동할 수 없습니다.',
  same_location: '이미 같은 폴더에 있습니다.',
  not_a_file: '파일이 아닙니다.',
  fs_error: 'PC 파일 시스템 작업에 실패했습니다.',
  internal_error: '내 PC 서버에 오류가 발생했습니다.',
  jwks_unavailable: 'Google 로그인 공개키를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.',
  network_error: '내 PC 서버에 연결할 수 없습니다.',
};

function fallbackMessageForStatus(status: number): string {
  if (status === 400) return '요청이 올바르지 않습니다.';
  if (status === 401) return '로그인이 필요합니다. 다시 로그인한 뒤 시도해 주세요.';
  if (status === 403) return '접근이 거부되었습니다. 허용된 계정인지 확인해 주세요.';
  if (status === 404) return '항목을 찾을 수 없습니다.';
  if (status === 409) return '같은 이름의 항목이 이미 있습니다.';
  if (status === 413) return '밤 저장 상한(200GB)을 넘어 업로드를 차단했습니다.';
  if (status === 422) return '요청 형식이 올바르지 않습니다.';
  if (status >= 500) return '내 PC 서버에 문제가 생겼습니다. 잠시 후 다시 시도해 주세요.';
  return `요청을 처리하지 못했습니다 (HTTP ${status}).`;
}

function parseErrorPayload(status: number, payload: unknown): LocalApiError {
  const data = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
  const code = typeof data.error === 'string' && data.error ? data.error : `http_${status}`;
  const serverMessage = typeof data.message === 'string' && data.message.trim() ? data.message.trim() : '';
  const message =
    serverMessage ||
    ERROR_MESSAGE_BY_CODE[code] ||
    fallbackMessageForStatus(status);
  return new LocalApiError(status, code, message);
}

function networkError(serverUrl: string): LocalApiError {
  const base = normalizeLocalServerUrl(serverUrl);
  return new LocalApiError(
    0,
    'network_error',
    `내 PC 서버(${base})에 연결할 수 없습니다. PC가 켜져 있고 실행.bat이 실행 중인지 확인해 주세요.`
  );
}

// ---------------------------------------------------------------------------
// 주소 · 저장 값 helpers
// ---------------------------------------------------------------------------

export interface LocalServerUrlValidation {
  ok: boolean;
  url: string;
  message?: string;
}

/**
 * 사용자가 입력한 서버 주소를 검사·정규화합니다.
 * · 비어 있으면 기본값(http://127.0.0.1:8765)
 * · 프로토콜을 빼고 쓰면 http:// 를 붙입니다. (예: 192.168.0.10:8765)
 * · http / https 만 허용하고, 끝의 `/` 는 제거합니다.
 */
export function validateLocalServerUrl(raw: string | null | undefined): LocalServerUrlValidation {
  let value = (raw || '').trim();
  if (!value) return { ok: true, url: DEFAULT_LOCAL_SERVER_URL };
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    value = `http://${value}`;
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return { ok: false, url: DEFAULT_LOCAL_SERVER_URL, message: '서버 주소 형식이 올바르지 않습니다.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, url: DEFAULT_LOCAL_SERVER_URL, message: 'http:// 또는 https:// 주소만 사용할 수 있습니다.' };
  }
  if (!parsed.hostname) {
    return { ok: false, url: DEFAULT_LOCAL_SERVER_URL, message: '서버 주소에 호스트 이름이 필요합니다.' };
  }
  const pathname = parsed.pathname.replace(/\/+$/, '');
  const normalized = `${parsed.protocol}//${parsed.host}${pathname}`;
  return { ok: true, url: normalized };
}

export function normalizeLocalServerUrl(raw: string | null | undefined): string {
  return validateLocalServerUrl(raw).url;
}

function safeLocalStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  } catch {
    // 사파리 프라이빗 모드 등 localStorage 접근 차단 시 무시
  }
  return null;
}

export function readLocalServerUrl(): string {
  const storage = safeLocalStorage();
  if (!storage) return DEFAULT_LOCAL_SERVER_URL;
  try {
    return normalizeLocalServerUrl(storage.getItem(LOCAL_SERVER_URL_STORAGE_KEY));
  } catch {
    return DEFAULT_LOCAL_SERVER_URL;
  }
}

export function saveLocalServerUrl(url: string): string {
  const normalized = normalizeLocalServerUrl(url);
  const storage = safeLocalStorage();
  if (storage) {
    try {
      storage.setItem(LOCAL_SERVER_URL_STORAGE_KEY, normalized);
    } catch {
      // 저장 실패는 무시 (이번 세션에서는 메모리 값 사용)
    }
  }
  return normalized;
}

export function readStorageMode(): StorageMode {
  const storage = safeLocalStorage();
  if (!storage) return 'onedrive';
  try {
    return storage.getItem(STORAGE_MODE_STORAGE_KEY) === 'local' ? 'local' : 'onedrive';
  } catch {
    return 'onedrive';
  }
}

export function saveStorageMode(mode: StorageMode): void {
  const storage = safeLocalStorage();
  if (!storage) return;
  try {
    storage.setItem(STORAGE_MODE_STORAGE_KEY, mode === 'local' ? 'local' : 'onedrive');
  } catch {
    // 무시
  }
}

// ---------------------------------------------------------------------------
// 공통 요청 helpers
// ---------------------------------------------------------------------------

function buildUrl(serverUrl: string, path: string): string {
  return `${normalizeLocalServerUrl(serverUrl)}${path}`;
}

async function readJsonSafe(res: Response): Promise<unknown> {
  const text = await res.text().catch(() => '');
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function getToken(ctx: LocalApiContext, forceRefresh = false): Promise<string> {
  try {
    const token = await ctx.getIdToken(forceRefresh);
    if (token) return token;
  } catch {
    // 아래 공통 오류로 처리
  }
  throw new LocalApiError(401, 'missing_token', ERROR_MESSAGE_BY_CODE.missing_token);
}

/**
 * 인증 헤더를 붙여 fetch 합니다. 401 이면 토큰을 강제 재발급(true)해 딱 한 번 재시도합니다.
 * 반환된 Response 는 아직 오류 여부를 판단하지 않은 원본입니다.
 */
async function authFetch(
  ctx: LocalApiContext,
  path: string,
  init: RequestInit = {},
  makeBody?: () => BodyInit | undefined
): Promise<Response> {
  const url = buildUrl(ctx.serverUrl, path);
  let token = await getToken(ctx, false);

  const doFetch = async (bearer: string): Promise<Response> => {
    const headers = new Headers(init.headers || {});
    headers.set('Authorization', `Bearer ${bearer}`);
    const requestInit: RequestInit = {
      ...init,
      headers,
      body: makeBody ? makeBody() : init.body,
    };
    if (!init.signal && ctx.signal) requestInit.signal = ctx.signal;
    try {
      return await fetch(url, requestInit);
    } catch (err) {
      if (isAbortError(err) || (init.signal && init.signal.aborted) || ctx.signal?.aborted) {
        throw createAbortError();
      }
      throw networkError(ctx.serverUrl);
    }
  };

  let res = await doFetch(token);
  if (res.status === 401) {
    // 만료된 토큰일 수 있으므로 한 번만 강제 재발급해서 재시도합니다.
    try {
      token = await getToken(ctx, true);
    } catch {
      throw parseErrorPayload(401, await readJsonSafe(res));
    }
    res = await doFetch(token);
  }
  return res;
}

async function requestJson<T>(
  ctx: LocalApiContext,
  path: string,
  options: { method?: string; json?: unknown; signal?: AbortSignal } = {}
): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  let body: string | undefined;
  if (options.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.json);
  }
  const res = await authFetch(
    ctx,
    path,
    { method: options.method || 'GET', headers, body, signal: options.signal },
  );
  const payload = await readJsonSafe(res);
  if (!res.ok) throw parseErrorPayload(res.status, payload);
  if (payload && typeof payload === 'object' && (payload as Record<string, unknown>).ok === false) {
    throw parseErrorPayload(res.status, payload);
  }
  return payload as T;
}

function encodeQuery(params: Record<string, string | number | boolean | undefined | null>): string {
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    sp.set(key, String(value));
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : '';
}

// ---------------------------------------------------------------------------
// 공개 health
// ---------------------------------------------------------------------------

/**
 * `GET /api/health` (인증 없음) — PC 서버가 켜져 있고 밤 로컬 서버인지 확인합니다.
 * 과도한 폴링 금지: 앱 시작/모드 전환/수동 '다시 확인' 때만 호출합니다.
 */
export async function checkLocalHealth(
  serverUrl: string,
  options: { timeoutMs?: number; signal?: AbortSignal } = {}
): Promise<LocalHealthResult> {
  const timeoutMs = options.timeoutMs ?? 4000;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onExternalAbort = () => controller.abort();
  if (options.signal) {
    if (options.signal.aborted) controller.abort();
    else options.signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const url = buildUrl(serverUrl, '/api/health');
  try {
    const res = await fetch(url, { method: 'GET', signal: controller.signal, cache: 'no-store' });
    const payload = await readJsonSafe(res);
    const data = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
    if (!res.ok) {
      return {
        online: false,
        error: `내 PC 서버가 응답했지만 상태가 정상이 아닙니다 (HTTP ${res.status}).`,
      };
    }
    if (data.ok !== true || data.service !== 'bam-local' || data.online !== true) {
      return {
        online: false,
        error: '이 주소의 서버가 밤 로컬 서버(bam-local-server)가 아닙니다.',
      };
    }
    return {
      online: true,
      health: {
        ok: true,
        service: String(data.service),
        online: true,
      },
    };
  } catch (err) {
    if (options.signal?.aborted) {
      return { online: false, error: '연결 확인이 취소되었습니다.' };
    }
    if (timedOut) {
      return {
        online: false,
        error: '내 PC 서버 응답이 없습니다. PC가 꺼져 있거나 실행.bat이 실행되지 않았을 수 있어요.',
      };
    }
    const message = err instanceof Error ? err.message : '';
    return {
      online: false,
      error: message ? `내 PC 서버에 연결할 수 없습니다. (${message})` : '내 PC 서버에 연결할 수 없습니다.',
    };
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onExternalAbort);
  }
}

// ---------------------------------------------------------------------------
// 상태 · 스캔
// ---------------------------------------------------------------------------

export async function fetchLocalStatus(ctx: LocalApiContext): Promise<LocalStatus> {
  return requestJson<LocalStatus>(ctx, '/api/status');
}

export async function rescanLocal(ctx: LocalApiContext): Promise<LocalRescanResult> {
  return requestJson<LocalRescanResult>(ctx, '/api/rescan', { method: 'POST' });
}

// ---------------------------------------------------------------------------
// 목록 · 검색
// ---------------------------------------------------------------------------

export async function listLocal(
  ctx: LocalApiContext,
  path = '',
  sort: LocalSortField = 'name',
  order: LocalSortOrder = 'asc'
): Promise<LocalListResult> {
  const qs = encodeQuery({ path, sort, order });
  return requestJson<LocalListResult>(ctx, `/api/list${qs}`);
}

export async function searchLocal(
  ctx: LocalApiContext,
  query: string,
  limit = 50
): Promise<LocalSearchResult> {
  const qs = encodeQuery({ q: query, limit });
  return requestJson<LocalSearchResult>(ctx, `/api/search${qs}`);
}

// ---------------------------------------------------------------------------
// 폴더 · 업로드
// ---------------------------------------------------------------------------

export async function createLocalFolder(
  ctx: LocalApiContext,
  path: string,
  name: string
): Promise<LocalItem> {
  const res = await requestJson<{ ok: true; item: LocalItem }>(ctx, '/api/folder', {
    method: 'POST',
    json: { path, name },
  });
  return res.item;
}

export async function renameLocal(
  ctx: LocalApiContext,
  path: string,
  newName: string
): Promise<LocalItem> {
  const res = await requestJson<{ ok: true; item: LocalItem }>(ctx, '/api/rename', {
    method: 'POST',
    json: { path, new_name: newName },
  });
  return res.item;
}

export async function moveLocal(
  ctx: LocalApiContext,
  paths: string[],
  dest: string
): Promise<LocalItem[]> {
  const res = await requestJson<{ ok: true; items: LocalItem[]; count: number }>(ctx, '/api/move', {
    method: 'POST',
    json: { paths, dest },
  });
  return res.items || [];
}

export async function trashLocal(ctx: LocalApiContext, paths: string[]): Promise<LocalTrashItem[]> {
  const res = await requestJson<{ ok: true; items: LocalTrashItem[]; count: number }>(ctx, '/api/trash', {
    method: 'POST',
    json: { paths },
  });
  return res.items || [];
}

export async function listLocalTrash(ctx: LocalApiContext): Promise<LocalTrashItem[]> {
  const res = await requestJson<{ ok: true; items: LocalTrashItem[]; count: number }>(ctx, '/api/trash');
  return res.items || [];
}

export async function restoreLocal(ctx: LocalApiContext, ids: string[]): Promise<LocalItem[]> {
  const res = await requestJson<{ ok: true; items: LocalItem[]; count: number }>(ctx, '/api/restore', {
    method: 'POST',
    json: { ids },
  });
  return res.items || [];
}

export async function deleteLocalTrash(ctx: LocalApiContext, ids: string[]): Promise<LocalPurgeResult> {
  return requestJson<LocalPurgeResult>(ctx, '/api/trash/delete', {
    method: 'POST',
    json: { ids },
  });
}

export async function fetchLocalActivity(
  ctx: LocalApiContext,
  limit = 50
): Promise<LocalActivityItem[]> {
  const qs = encodeQuery({ limit });
  const res = await requestJson<{ ok: true; items: LocalActivityItem[]; count: number }>(
    ctx,
    `/api/activity${qs}`
  );
  return res.items || [];
}

interface UploadAttemptResult {
  status: number;
  payload: unknown;
}

/** 브라우저에서는 XMLHttpRequest 로 업로드 진행률(%)을 받습니다. */
function uploadWithXhr(
  url: string,
  token: string,
  makeForm: () => FormData,
  signal: AbortSignal | undefined,
  onProgress?: (percent: number) => void
): Promise<UploadAttemptResult> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url, true);
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        onProgress?.(Math.min(99, Math.round((event.loaded / event.total) * 100)));
      }
    };
    xhr.onload = () => {
      let payload: unknown = null;
      try {
        payload = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        payload = null;
      }
      resolve({ status: xhr.status, payload });
    };
    xhr.onerror = () => reject(new Error('xhr_network_error'));
    xhr.ontimeout = () => reject(new Error('xhr_timeout'));
    xhr.onabort = () => reject(createAbortError());
    if (signal) {
      if (signal.aborted) {
        reject(createAbortError());
        return;
      }
      signal.addEventListener('abort', () => xhr.abort(), { once: true });
    }
    xhr.send(makeForm());
  });
}

/** XMLHttpRequest 가 없는 환경(Node 테스트 등)용 fetch 업로드 */
async function uploadWithFetch(
  url: string,
  token: string,
  makeForm: () => FormData,
  signal: AbortSignal | undefined,
  onProgress?: (percent: number) => void
): Promise<UploadAttemptResult> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      body: makeForm(),
      signal,
    });
  } catch (err) {
    if (isAbortError(err) || signal?.aborted) throw createAbortError();
    throw new Error('fetch_network_error');
  }
  onProgress?.(90);
  const payload = await readJsonSafe(res);
  return { status: res.status, payload };
}

/**
 * 파일 하나를 `POST /api/upload` 로 업로드합니다. (필요하면 overwrite=true 로 덮어쓰기)
 * 401 이면 토큰을 한 번 재발급해 재시도합니다.
 */
export async function uploadLocalFile(
  ctx: LocalApiContext,
  path: string,
  file: File,
  overwrite = false,
  onProgress?: (percent: number) => void
): Promise<LocalItem> {
  const url = buildUrl(ctx.serverUrl, '/api/upload');
  const makeForm = (): FormData => {
    const form = new FormData();
    form.append('path', path);
    form.append('overwrite', overwrite ? 'true' : 'false');
    form.append('file', file, file.name);
    return form;
  };
  const run = (token: string): Promise<UploadAttemptResult> => {
    const factory = makeForm;
    if (typeof XMLHttpRequest !== 'undefined') {
      return uploadWithXhr(url, token, factory, ctx.signal, onProgress);
    }
    return uploadWithFetch(url, token, factory, ctx.signal, onProgress);
  };

  let token = await getToken(ctx, false);
  let result: UploadAttemptResult;
  try {
    result = await run(token);
  } catch (err) {
    if (isAbortError(err) || ctx.signal?.aborted) throw createAbortError();
    throw networkError(ctx.serverUrl);
  }
  if (result.status === 401) {
    try {
      token = await getToken(ctx, true);
    } catch {
      throw parseErrorPayload(401, result.payload);
    }
    try {
      result = await run(token);
    } catch (err) {
      if (isAbortError(err) || ctx.signal?.aborted) throw createAbortError();
      throw networkError(ctx.serverUrl);
    }
  }
  if (result.status < 200 || result.status >= 300) {
    throw parseErrorPayload(result.status, result.payload);
  }
  const data = (result.payload && typeof result.payload === 'object' ? result.payload : {}) as {
    ok?: boolean;
    items?: LocalItem[];
    message?: string;
    error?: string;
  };
  if (data.ok !== true || !Array.isArray(data.items) || data.items.length === 0) {
    throw parseErrorPayload(result.status, result.payload);
  }
  onProgress?.(100);
  return data.items[0];
}

// ---------------------------------------------------------------------------
// 다운로드 · 미리보기 (토큰 필요 → fetch → Blob)
// ---------------------------------------------------------------------------

function parseContentDispositionFilename(header: string | null): string | null {
  if (!header) return null;
  // filename*=UTF-8''%EC%82%AC%EB%B3%B8.txt 우선
  const star = /filename\*\s*=\s*(?:UTF-8''|utf-8'')([^;]+)/i.exec(header);
  if (star && star[1]) {
    try {
      return decodeURIComponent(star[1].trim().replace(/^"|"$/g, ''));
    } catch {
      // 아래 일반 filename 으로 폴백
    }
  }
  const plain = /filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;]+)/i.exec(header);
  if (plain) {
    const raw = (plain[1] || plain[2] || '').trim();
    if (raw) return raw;
  }
  return null;
}

export interface LocalDownloadResult {
  blob: Blob;
  fileName: string | null;
  contentType: string;
}

/**
 * 파일을 내려받습니다. `inline=1` 이면 브라우저 미리보기용(Content-Disposition: inline).
 * 응답 본문은 Blob 으로 받고, 호출한 쪽에서 `URL.createObjectURL(blob)` 후 필요 없을 때 해제합니다.
 */
export async function downloadLocalFile(
  ctx: LocalApiContext,
  path: string,
  options: {
    inline?: boolean;
    signal?: AbortSignal;
    onProgress?: (loaded: number, total: number) => void;
  } = {}
): Promise<LocalDownloadResult> {
  const qs = encodeQuery({ path, inline: options.inline ? 1 : 0 });
  const res = await authFetch(ctx, `/api/download${qs}`, {
    method: 'GET',
    signal: options.signal,
  });
  if (!res.ok) {
    const payload = await readJsonSafe(res);
    throw parseErrorPayload(res.status, payload);
  }
  const contentType = res.headers.get('Content-Type') || 'application/octet-stream';
  const fileName = parseContentDispositionFilename(res.headers.get('Content-Disposition'));
  const blob = await readResponseBlobWithProgress(res, contentType, {
    signal: options.signal,
    onProgress: options.onProgress,
  });
  return { blob, fileName, contentType };
}

// ---------------------------------------------------------------------------
// 영상 스트리밍 (<video> 용 단기 토큰)
// ---------------------------------------------------------------------------

export interface LocalStreamTokenResult {
  ok: true;
  token: string;
  expires_in: number;
}

/**
 * `POST /api/stream-token` — `<video src>` 는 Authorization 헤더를 붙일 수 없어서,
 * 파일 경로 하나에 묶인 단기 토큰(서버 기본 2시간)을 발급받습니다.
 * (Bearer 인증 필요 · 401 이면 토큰을 1회 재발급해 재시도)
 */
export async function createStreamToken(
  serverUrl: string,
  getIdToken: (forceRefresh?: boolean) => Promise<string>,
  path: string,
  signal?: AbortSignal
): Promise<LocalStreamTokenResult> {
  const ctx: LocalApiContext = { serverUrl, getIdToken, signal };
  return requestJson<LocalStreamTokenResult>(ctx, '/api/stream-token', {
    method: 'POST',
    json: { path },
    signal,
  });
}

/**
 * `<video src>` 에 바로 넣는 스트리밍 주소 — `GET /api/download?path=...&inline=1&st=<token>`.
 * 요청이 Authorization 헤더 없이 가므로, 미리 발급받은 `token` 이 정확히 같은 `path` 에만 유효합니다.
 */
export function buildStreamUrl(serverUrl: string, path: string, token: string): string {
  const qs = encodeQuery({ path, inline: 1, st: token });
  return buildUrl(serverUrl, `/api/download${qs}`);
}

/** 로컬 서버 오류에서 화면에 보여 줄 한글 메시지를 꺼냅니다. */
export function localErrorMessage(err: unknown, fallback = '내 PC 서버 요청에 실패했습니다.'): string {
  if (err instanceof LocalApiError) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

/** 네트워크 단절(서버 꺼짐) 오류인지 판별 — 화면을 오프라인 안내로 바꿀 때 사용 */
export function isLocalNetworkError(err: unknown): boolean {
  return err instanceof LocalApiError && err.isNetworkError;
}
