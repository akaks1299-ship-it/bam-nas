import { WS_ID } from './mockData';

export async function ensureUserProfile(_user: unknown) {}
export async function ensurePersonalBamWorkspace(_user: unknown) { return WS_ID; }
export async function fetchSharedLinkDetail(_ws: string, _shareId: string) { return null; }
export async function fetchFileContent(_ws: string, node: any) {
  const text = `미리보기: ${node?.name || '파일'}\n밤(Bam-NAS) 모의 미리보기 내용입니다.`;
  const blob = new Blob([text], { type: 'text/plain' });
  return { blob, objectUrl: URL.createObjectURL(blob), textPreview: text };
}
export async function fetchNasNodeBlob(_ws: string, node: any) {
  return new Blob(['mock'], { type: node?.mimeType || 'application/octet-stream' });
}
export async function createFolder(_ws: string, _parentId: string, _name: string, _user: unknown) { return 'mock-new-folder'; }
export async function addExternalLinkNode() {}
export async function toggleStarNode() {}
export async function trashOrRestoreNode() {}
export async function permanentlyDeleteNode() {}
export async function moveNasNodes() { return { moved: 0, failed: 0, skipped: 0 }; }
export async function emptyTrash() { return { deleted: 0, failed: 0 }; }
export async function purgeExpiredTrash() { return { deleted: 0, failed: 0 }; }
export async function updateNasNodeMeta() {}
export async function uploadNasFile() {}
export async function addFileComment() {}
export async function deleteFileComment() {}
export async function createShareLink() { return 'mock-share'; }
export async function migrateInlineNodeToGitHub() {}
export async function deleteShareLink() {}
export async function toggleShareLink() {}
