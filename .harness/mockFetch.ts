import {
  localTree,
  localTrashSeed,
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

// ---- 상태 있는 모의 저장소 (휴지통 이동·취소·복원 확인용) -------------------
const tree: Record<string, MockLocalItem[]> = JSON.parse(JSON.stringify(localTree));

interface MockTrashItem {
  id: string;
  name: string;
  kind: 'folder' | 'file';
  size: number;
  original_path: string;
  deleted_at: number;
  deleted_by: string;
}

let trashSeq = 1;
const trashStore: MockTrashItem[] = localTrashSeed.map((t) => ({
  id: `trash-mock-${String(trashSeq++).padStart(2, '0')}`,
  name: t.name,
  kind: t.kind,
  size: t.size,
  original_path: t.original_path,
  deleted_at: t.deleted_at,
  deleted_by: 'ckehqja@gmail.com',
}));

function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}

function parentOf(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx >= 0 ? path.slice(0, idx) : '';
}

function nameOf(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx >= 0 ? path.slice(idx + 1) : path;
}

function allItems(): MockLocalItem[] {
  return Object.values(tree).flat();
}

function findItem(path: string): MockLocalItem | undefined {
  return allItems().find((it) => it.path === path);
}

function withOldServerShape(items: MockLocalItem[]): MockLocalItem[] {
  if (!isOldServer()) return items;
  return items.map((item) => (item.kind === 'folder' ? { ...item, size: 0 } : item));
}

function sortItems(items: MockLocalItem[], sort: string, order: string): MockLocalItem[] {
  const dir = order === 'desc' ? -1 : 1;
  return [...items].sort((a, b) => {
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
  const n = nowSec();
  const limit = 200 * 1024 ** 3;
  const used = MOCK_LOCAL_USED_BYTES;
  const items = allItems();
  return {
    ok: true,
    service: 'bam-local',
    root_label: 'D:\\BamNAS',
    root_name: 'BamNAS',
    drive: 'D:',
    root_exists: true,
    disk: isOldServer()
      ? null
      : { total_bytes: MOCK_DISK.total_bytes, used_bytes: MOCK_DISK.used_bytes, free_bytes: MOCK_DISK.free_bytes },
    counts: {
      files: items.filter((it) => it.kind === 'file').length,
      folders: items.filter((it) => it.kind === 'folder').length,
      trashed: trashStore.length,
    },
    usage: {
      used_bytes: used,
      active_bytes: used,
      trash_bytes: 0,
      limit_bytes: limit,
      limit_gb: 200,
      remaining_bytes: limit - used,
      percent: (used / limit) * 100,
    },
    last_scan_at: n - 30,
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
    const items = sortItems(withOldServerShape(tree[p] || []), sort, order);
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
    const items = [...trashStore]
      .sort((a, b) => b.deleted_at - a.deleted_at)
      .map((t) => ({ ...t, available: true }));
    return json(200, { ok: true, items, count: items.length });
  }
  if (path === '/api/trash' && method === 'POST') {
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    const paths: string[] = Array.isArray(body.paths)
      ? body.paths
      : body.path
        ? [body.path]
        : [];
    const created: MockTrashItem[] = [];
    for (const p of paths) {
      const parent = parentOf(p);
      const list = tree[parent];
      if (!list) continue;
      const idx = list.findIndex((it) => it.path === p);
      if (idx < 0) continue;
      const [removed] = list.splice(idx, 1);
      const entry: MockTrashItem = {
        id: `trash-mock-${String(trashSeq++).padStart(2, '0')}`,
        name: removed.name,
        kind: removed.kind,
        size: removed.size,
        original_path: p,
        deleted_at: nowSec(),
        deleted_by: 'ckehqja@gmail.com',
      };
      trashStore.push(entry);
      created.push(entry);
    }
    // 실제 서버와 달리 폴더 용량 합계는 목록에 보이는 값 그대로 둡니다(모의 데이터).
    return json(200, { ok: true, items: created, count: created.length });
  }
  if (path === '/api/restore' && method === 'POST') {
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    const ids: string[] = Array.isArray(body.ids) ? body.ids : body.id ? [body.id] : [];
    const restored: MockLocalItem[] = [];
    for (const id of ids) {
      const idx = trashStore.findIndex((t) => t.id === id);
      if (idx < 0) continue;
      const [entry] = trashStore.splice(idx, 1);
      const parent = parentOf(entry.original_path);
      if (!tree[parent]) tree[parent] = [];
      const item: MockLocalItem = {
        name: entry.name,
        path: entry.original_path,
        parent,
        kind: entry.kind,
        size: entry.size,
        mime_type: entry.name.endsWith('.mp4') ? 'video/mp4' : entry.name.endsWith('.jpg') ? 'image/jpeg' : 'text/plain',
        created_at: nowSec(),
        modified_at: nowSec(),
        child_count: entry.kind === 'folder' ? 0 : null,
      };
      tree[parent].push(item);
      restored.push(item);
    }
    return json(200, { ok: true, items: restored, count: restored.length });
  }
  if (path === '/api/trash/delete' && method === 'POST') {
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    const ids: string[] = Array.isArray(body.ids) ? body.ids : body.id ? [body.id] : [];
    let freed = 0;
    const deleted: { id: string; name: string; original_path: string; size: number }[] = [];
    for (const id of ids) {
      const idx = trashStore.findIndex((t) => t.id === id);
      if (idx < 0) continue;
      const [entry] = trashStore.splice(idx, 1);
      freed += entry.size;
      deleted.push({ id: entry.id, name: entry.name, original_path: entry.original_path, size: entry.size });
    }
    return json(200, { ok: true, deleted, freed_bytes: freed });
  }
  if (path === '/api/stream-token' && method === 'POST') {
    return json(200, { ok: true, token: 'mock-stream-token', expires_in: 7200 });
  }
  if (path === '/api/download') {
    const p = sp.get('path') || '';
    const text = p.endsWith('.txt')
      ? `모의 파일: ${p}\n이 파일은 밤(Bam-NAS) 검증용 모의 내용입니다.`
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
    const parent = body.path || '';
    const name = body.name || '새 폴더';
    const item: MockLocalItem = {
      name,
      path: parent ? `${parent}/${name}` : name,
      parent,
      kind: 'folder',
      size: 0,
      mime_type: '',
      created_at: nowSec(),
      modified_at: nowSec(),
      child_count: 0,
    };
    if (!tree[parent]) tree[parent] = [];
    tree[parent].push(item);
    tree[item.path] = tree[item.path] || [];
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
      last_scan_at: nowSec(),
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
