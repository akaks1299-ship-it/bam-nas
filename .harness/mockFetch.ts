import { localTree, type MockLocalItem } from './mockData';

const realFetch = window.fetch.bind(window);
const SERVER_HOST = '127.0.0.1:8765';

function json(status: number, payload: unknown) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function allItems(): MockLocalItem[] {
  return Object.values(localTree).flat();
}

let tinyMp4Promise: Promise<Blob> | null = null;
function getTinyMp4(): Promise<Blob> {
  if (!tinyMp4Promise) {
    tinyMp4Promise = realFetch(new URL('./tiny.mp4', window.location.href).toString())
      .then((res) => res.blob())
      .catch(() => new Blob([], { type: 'video/mp4' }));
  }
  return tinyMp4Promise;
}

function parentOf(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx >= 0 ? path.slice(0, idx) : '';
}

function statusPayload() {
  const nowSec = Math.floor(Date.now() / 1000);
  const limit = 200 * 1024 * 1024 * 1024;
  const used = 25212 + 120 + 60 + 2048;
  return {
    ok: true,
    service: 'bam-local',
    root_label: 'D:\\BamNAS',
    root_name: 'BamNAS',
    drive: 'D:',
    root_exists: true,
    disk: { total_bytes: 1000 * 1024 ** 3, used_bytes: 500 * 1024 ** 3, free_bytes: 500 * 1024 ** 3 },
    counts: { files: 4, folders: 2, trashed: 0 },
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
    const items = [...(localTree[p] || [])];
    const sort = sp.get('sort') || 'name';
    const order = sp.get('order') || 'asc';
    items.sort((a, b) => {
      if (sort === 'size') return order === 'asc' ? a.size - b.size : b.size - a.size;
      if (sort === 'modified') return order === 'asc' ? a.modified_at - b.modified_at : b.modified_at - a.modified_at;
      return a.name.localeCompare(b.name, 'ko', { numeric: true });
    });
    return json(200, { ok: true, path: p, parent: parentOf(p), items, count: items.length });
  }
  if (path === '/api/search') {
    const q = (sp.get('q') || '').toLowerCase();
    const items = allItems().filter((it) => it.name.toLowerCase().includes(q));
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
    if (p.endsWith('.mp4')) {
      const blob = await getTinyMp4();
      const name = p.split('/').pop() || 'video.mp4';
      return new Response(blob, {
        status: 200,
        headers: {
          'Content-Type': 'video/mp4',
          'Content-Length': String(blob.size),
          'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(name)}`,
        },
      });
    }
    const text = p.endsWith('.txt') ? `모의 파일: ${p}\n이 파일은 밤(Bam-NAS) 미리보기 검증용 모의 내용입니다.` : 'mock file';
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
    return json(200, { ok: true, added: 0, updated: 0, removed: 0, files: 4, folders: 2, total_bytes: 27440, duration_ms: 12, last_scan_at: Math.floor(Date.now() / 1000) });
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
