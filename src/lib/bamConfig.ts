import type { User } from 'firebase/auth';

/**
 * 밤 (Bam-NAS) — 도범님 단독 사용 개인용 NAS 설정
 * ------------------------------------------------------------------
 * · 허용 계정 : ckehqja@gmail.com 하나뿐. (클라이언트 + Firestore 규칙 + Worker 3중 잠금)
 * · 저장 위치 : 개인 OneDrive 의 `Bam-NAS` 폴더 (기존 경남회관 NAS 의 `TeamVault-NAS` 와 완전 분리)
 * · 저장 상한 : 400GB
 * · 워크스페이스 : 고정 개인 워크스페이스 ID 하나만 사용 (기존 경남회관 NAS 데이터와 섞이지 않음)
 */

/** 로그인을 허용하는 유일한 Google 계정 */
export const BAM_ALLOWED_EMAIL = 'ckehqja@gmail.com';

/** 개인 전용 고정 워크스페이스 ID (경남회관 NAS 의 임의 ws_… 워크스페이스와 겹치지 않음) */
export const BAM_WORKSPACE_ID = 'bam_personal_chadobeom';
export const BAM_WORKSPACE_NAME = '밤';
export const BAM_WORKSPACE_DESCRIPTION = '도범님 개인 전용 저장소';

/** OneDrive 루트 아래 밤 전용 폴더 (기존 TeamVault-NAS 폴더는 건드리지 않음) */
export const BAM_ONEDRIVE_ROOT_FOLDER = 'Bam-NAS';

/** 밤 전용 Cloudflare Worker (ONEDRIVE_ROOT_FOLDER=Bam-NAS, ckehqja@gmail.com 토큰만 허용) */
export const BAM_ONEDRIVE_WORKER_URL = 'https://bam-nas-r2.akaks1299.workers.dev';

/** 밤 저장 상한 — 400GB */
export const BAM_STORAGE_LIMIT_BYTES = 400 * 1024 * 1024 * 1024;

/**
 * 밤에 로그인할 수 있는 계정인지 검사합니다.
 * 이메일이 ckehqja@gmail.com 이고, 이메일 미인증(false)이 아니어야 합니다.
 */
export function isAllowedBamAccount(user: Pick<User, 'email' | 'emailVerified'> | null | undefined): boolean {
  if (!user) return false;
  const email = (user.email || '').trim().toLowerCase();
  if (email !== BAM_ALLOWED_EMAIL) return false;
  if (user.emailVerified === false) return false;
  return true;
}

export const BAM_DENIED_MESSAGE = '허용되지 않은 계정입니다.';
export const BAM_DENIED_DETAIL = `밤은 도범님 계정(${BAM_ALLOWED_EMAIL})으로만 로그인할 수 있습니다.`;
