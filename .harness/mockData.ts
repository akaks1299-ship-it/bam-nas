export const WS_ID = 'bam_personal_chadobeom';
export const MOCK_UID = 'mock-uid';

export function ts(ms: number) {
  return { toMillis: () => ms, seconds: Math.floor(ms / 1000), nanoseconds: 0 };
}

const NOW = Date.now();

export const workspaceData = {
  id: WS_ID,
  name: '밤',
  description: '도범님 개인 전용 저장소',
  ownerId: MOCK_UID,
  storageMode: 'github',
  githubConnected: true,
  githubRepoLabel: 'Bam-NAS',
  totalFiles: 1,
  totalBytes: 120,
  createdAt: ts(NOW - 86400000),
  updatedAt: ts(NOW),
};

export const memberData = {
  uid: MOCK_UID,
  workspaceId: WS_ID,
  displayName: '도범님',
  photoURL: '',
  department: '',
  role: 'owner',
  inviteCodeUsed: 'bam',
  joinedAt: ts(NOW - 86400000),
  updatedAt: ts(NOW),
};

export const oneDriveConfigData = {
  provider: 'github',
  owner: '__onedrive__',
  repo: 'Bam-NAS',
  branch: 'auto',
  basePath: 'ws',
  accessToken: 'https://bam-nas-r2.akaks1299.workers.dev',
  repoPrivate: true,
  repoSizeKb: 0,
  updatedBy: MOCK_UID,
  createdAt: ts(NOW - 86400000),
  updatedAt: ts(NOW),
};

function baseNode(over: Record<string, unknown>) {
  return {
    workspaceId: WS_ID,
    type: 'file',
    parentId: 'root',
    mimeType: '',
    size: 0,
    storageProvider: 'none',
    githubPath: '',
    githubSha: '',
    githubRepo: '',
    externalUrl: '',
    description: '',
    tags: [],
    isStarred: false,
    isTrashed: false,
    createdBy: MOCK_UID,
    createdByName: '도범님',
    updatedBy: MOCK_UID,
    updatedByName: '도범님',
    createdAt: ts(NOW - 3600000),
    updatedAt: ts(NOW),
    ...over,
  };
}

export const oneDriveNodes = [
  baseNode({ id: 'od-folder-a', name: '작업 폴더 A', type: 'folder', parentId: 'root' }),
  baseNode({ id: 'od-folder-b', name: '하위 폴더 B', type: 'folder', parentId: 'od-folder-a' }),
  baseNode({
    id: 'od-file-note',
    name: '메모.txt',
    type: 'file',
    parentId: 'od-folder-a',
    mimeType: 'text/plain',
    size: 120,
    storageProvider: 'github',
    githubPath: 'onedrive://item-note',
    githubSha: 'etag-note',
    githubRepo: 'Bam-NAS',
  }),
  baseNode({
    id: 'od-file-photo',
    name: '바다 사진.jpg',
    type: 'file',
    parentId: 'od-folder-b',
    mimeType: 'image/jpeg',
    size: 2048,
    storageProvider: 'github',
    githubPath: 'onedrive://item-photo',
    githubSha: 'etag-photo',
    githubRepo: 'Bam-NAS',
  }),
];

export interface MockLocalItem {
  name: string;
  path: string;
  parent: string;
  kind: 'folder' | 'file';
  size: number;
  mime_type: string;
  created_at: number;
  modified_at: number;
  child_count?: number | null;
}

const nowSec = Math.floor(NOW / 1000);

export const localTree: Record<string, MockLocalItem[]> = {
  '': [
    { name: '여행 사진', path: '여행 사진', parent: '', kind: 'folder', size: 0, mime_type: '', created_at: nowSec - 3600, modified_at: nowSec - 100, child_count: 2 },
    { name: '메모.txt', path: '메모.txt', parent: '', kind: 'file', size: 120, mime_type: 'text/plain', created_at: nowSec - 3600, modified_at: nowSec - 50 },
  ],
  '여행 사진': [
    { name: '제주 2026', path: '여행 사진/제주 2026', parent: '여행 사진', kind: 'folder', size: 0, mime_type: '', created_at: nowSec - 3000, modified_at: nowSec - 90, child_count: 2 },
    { name: '안내.txt', path: '여행 사진/안내.txt', parent: '여행 사진', kind: 'file', size: 60, mime_type: 'text/plain', created_at: nowSec - 3000, modified_at: nowSec - 80 },
  ],
  '여행 사진/제주 2026': [
    { name: '아웅 산책.mp4', path: '여행 사진/제주 2026/아웅 산책.mp4', parent: '여행 사진/제주 2026', kind: 'file', size: 25212, mime_type: 'video/mp4', created_at: nowSec - 2000, modified_at: nowSec - 70 },
    { name: '바다 사진.jpg', path: '여행 사진/제주 2026/바다 사진.jpg', parent: '여행 사진/제주 2026', kind: 'file', size: 2048, mime_type: 'image/jpeg', created_at: nowSec - 2000, modified_at: nowSec - 60 },
  ],
};
