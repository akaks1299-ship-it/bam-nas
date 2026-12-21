import { WS_ID, workspaceData, memberData, oneDriveConfigData, oneDriveNodes } from './mockData';

function docSnap(obj: any) {
  return { exists: () => true, data: () => obj, metadata: { fromCache: false }, id: obj?.id ?? 'doc' };
}
function querySnap(list: any[]) {
  return {
    docs: list.map((obj) => ({ id: obj.id, data: () => obj })),
    metadata: { fromCache: false },
    size: list.length,
  };
}

export function collection(_db: unknown, ...segments: string[]) {
  return { __type: 'collection', path: segments.join('/') };
}
export function doc(_db: unknown, ...segments: string[]) {
  return { __type: 'doc', path: segments.join('/') };
}
export function query(ref: any, ..._constraints: unknown[]) {
  return { ...ref, __type: 'query' };
}
export function where(_field: string, _op: string, _value: unknown) { return { __where: true }; }
export function limit(_n: number) { return { __limit: true }; }
export function getDoc(ref: any) {
  return Promise.resolve(docSnap(ref?.path === `workspaces/${WS_ID}` ? workspaceData : {}));
}
export function getDocFromServer() { return Promise.resolve(docSnap({})); }
export function getFirestore() { return {}; }

export function onSnapshot(ref: any, cb: (snap: any) => void) {
  const path = String(ref?.path || '');
  const timer = setTimeout(() => {
    if (path === `workspaces/${WS_ID}`) cb(docSnap(workspaceData));
    else if (path === `workspaces/${WS_ID}/storageConfig/github`) cb(docSnap(oneDriveConfigData));
    else if (path === `workspaces/${WS_ID}/members`) cb(querySnap([memberData]));
    else if (path === `workspaces/${WS_ID}/nodes`) cb(querySnap(oneDriveNodes));
    else if (path === `workspaces/${WS_ID}/shares`) cb(querySnap([]));
    else if (path === `workspaces/${WS_ID}/activities`) cb(querySnap([]));
    else if (path.endsWith('/comments')) cb(querySnap([]));
    else cb(querySnap([]));
  }, 5);
  return () => clearTimeout(timer);
}
