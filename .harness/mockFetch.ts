import {
  localTree,
  MOCK_DISK,
  MOCK_LOCAL_USED_BYTES,
  type MockLocalItem,
} from './mockData';

const realFetch = window.fetch.bind(window);
const SERVER_HOST = '127.0.0.1:8765';

function json(status: number, payload: unknown) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

/** ?old=1 이면 패치 전 구버전 로컬 서버(폴더 size=0, disk 없음)를 흉내 냅니다. */
function isOldServer(): boolean {
  return new URLSearchParams(window.location.search).get('old') === '1';
}

function allItems(): MockLocalItem[] {
  return Object.values(localTree).flat();
}

function parentOf(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx >= 0 ? path.slice(0, idx) : '';
}

function withOldServerShape(items: MockLocalItem[]): MockLocalItem[] {
  if (!isOldServer()) return items;
  return items.map((item) =>
    item.kind === 'folder' ? { ...item, size: 0 } : item
  );
}

function sortItems(items: MockLocalItem[], sort: string, order: string): MockLocalItem[] {
  const dir = order === 'desc' ? -1 : 1;
  return [...items].sort((a, b) => {
    // 실제 서버와 동일: 폴더 먼저, 그 다음 정렬 기준
    const aFolder = a.kind === 'folder' ? 0 : 1;
    const bFolder = b.kind === 'folder' ? 0 : 1;
    if (aFolder !== bFolder) return aFolder - bFolder;
    let cmp = 0;
    if (sort === 'size') cmp = a.size - b.size;
    else if (sort === 'modified') cmp = a.modified_at - b.modified_at;
    else if (sort === 'created') cmp = a.created_at - b.created_at;
    else cmp = a.name.localeCompare(b.name, 'ko', { numeric: true });
    if (cmp !== 0) return cmp * dir;
    return a.name.localeCompare(b.name, 'ko', { numeric: true });
  });
}

function statusPayload() {
  const nowSec = Math.floor(Date.now() / 1000);
  const limit = 200 * 1024 ** 3;
  const used = MOCK_LOCAL_USED_BYTES;
  return {
    ok: true,
    service: 'bam-local',
    root_label: 'D:\\BamNAS',
    root_name: 'BamNAS',
    drive: 'D:',
    root_exists: true,
    // 구버전 서버는 disk 가 null
    disk: isOldServer()
      ? null
      : { total_bytes: MOCK_DISK.total_bytes, used_bytes: MOCK_DISK.used_bytes, free_bytes: MOCK_DISK.free_bytes },
    counts: { files: 6, folders: 3, trashed: 0 },
    usage: {
      used_bytes: used,
      active_bytes: used,
      trash_bytes: 0,
      limit_bytes: limit,
      limit_gb: 200,
      remaining_bytes: limit - used,
      percent: (used / limit) * 100,
    },
    last_scan_at: nowSec - 30,
    scanning: false,
  };
}

async function handleLocal(url: URL, init?: RequestInit): Promise<Response> {
  const method = (init?.method || 'GET').toUpperCase();
  const path = url.pathname;
  const sp = url.searchParams;

  if (path === '/api/health') {
    return json(200, { ok: true, service: 'bam-local', online: true });
  }
  if (path === '/api/status') {
    return json(200, statusPayload());
  }
  if (path === '/api/list') {
    const p = sp.get('path') || '';
    const sort = sp.get('sort') || 'name';
    const order = sp.get('order') || 'asc';
    const items = sortItems(withOldServerShape(localTree[p] || []), sort, order);
    return json(200, { ok: true, path: p, parent: parentOf(p), items, count: items.length });
  }
  if (path === '/api/search') {
    const q = (sp.get('q') || '').toLowerCase();
    const items = sortItems(
      withOldServerShape(allItems().filter((it) => it.name.toLowerCase().includes(q))),
      'modified',
      'desc'
    );
    return json(200, { ok: true, query: q, items, count: items.length });
  }
  if (path === '/api/trash' && method === 'GET') {
    return json(200, { ok: true, items: [], count: 0 });
  }
  if (path === '/api/stream-token' && method === 'POST') {
    return json(200, { ok: true, token: 'mock-stream-token', expires_in: 7200 });
  }
  if (path === '/api/download') {
    const p = sp.get('path') || '';
    const text = p.endsWith('.txt')
      ? `모의 파일: ${p}\n이 파일은 밤(Bam-NAS) 폴더 용량 검증용 모의 내용입니다.`
      : 'mock file';
    const type = p.endsWith('.txt') ? 'text/plain; charset=utf-8' : 'application/octet-stream';
    const blob = new Blob([text], { type });
    const name = p.split('/').pop() || 'file';
    return new Response(blob, {
      status: 200,
      headers: {
        'Content-Type': type,
        'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(name)}`,
      },
    });
  }
  if (path === '/api/folder' && method === 'POST') {
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    const item: MockLocalItem = {
      name: body.name || '새 폴더',
      path: body.path ? `${body.path}/${body.name}` : body.name || '새 폴더',
      parent: body.path || '',
      kind: 'folder',
      size: 0,
      mime_type: '',
      created_at: Math.floor(Date.now() / 1000),
      modified_at: Math.floor(Date.now() / 1000),
      child_count: 0,
    };
    return json(200, { ok: true, item });
  }
  if (path === '/api/rescan' && method === 'POST') {
    return json(200, {
      ok: true,
      added: 0,
      updated: 0,
      removed: 0,
      files: 6,
      folders: 3,
      total_bytes: 1_205_048_780,
      duration_ms: 12,
      last_scan_at: Math.floor(Date.now() / 1000),
    });
  }
  return json(200, { ok: true, items: [], count: 0 });
}

export function installMockFetch() {
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    try {
      const u = new URL(url, window.location.href);
      if (u.host === SERVER_HOST) {
        return await handleLocal(u, init);
      }
      if (u.host.includes('workers.dev')) {
        return json(200, { ok: true, configured: true, connected: false });
      }
    } catch {
      // 아래 원래 fetch 로 넘깁니다.
    }
    return realFetch(input as RequestInfo, init);
  };
}
