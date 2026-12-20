# 밤 (Bam-NAS) — 도범님 개인 전용 저장소

기존 `경남회관 NAS`(`akaks1299-ship-it/nas`)를 복제해 **도범님 단독 사용**으로 만든 개인용 파일 저장소입니다.

- 라이브 주소: **https://akaks1299-ship-it.github.io/bam-nas/**
- 저장 위치: 개인 OneDrive(`ckehqja@gmail.com`) 루트의 **`Bam-NAS`** 폴더 (기존 경남회관 NAS의 `TeamVault-NAS` 폴더와 완전 분리)
- 저장 상한: **400GB** (`400 × 1024³` bytes, 초과 업로드 자동 차단 · 80% 이상이면 상단 용량 배너)
- 로그인 허용 계정: **`ckehqja@gmail.com` 단독**

## 무엇이 들어 있나

- Vite + React + TypeScript, 엔트리 `app.html` → `npm run build:root` 로 `index.html` · `assets/` · PWA 자산을 `main` 루트에 배포
- Firebase 프로젝트 `brave-gate-dlhpf` 공유 (승인 도메인 `akaks1299-ship-it.github.io` 기존 등록됨)
- Cloudflare Worker **`bam-nas-r2`** (`https://bam-nas-r2.akaks1299.workers.dev`) — 기존 `teamvault-nas-r2`와 별도 Worker
  - `ONEDRIVE_ROOT_FOLDER = "Bam-NAS"` (OneDrive 루트 바로 아래 `Bam-NAS` 폴더에만 저장)
  - 기존 Worker와 같은 KV(`teamvault-onedrive-kv`)를 바인딩해 이미 승인된 Microsoft refresh token을 재사용 (새 OAuth 동의 불필요)
  - `worker.js` 의 `BAM_ALLOWED_EMAIL` 검사로 `ckehqja@gmail.com` Firebase ID 토큰만 통과 (다른 계정은 `403 email_not_allowed`)
- 고정 개인 워크스페이스 ID **`bam_personal_chadobeom`** — 경남회관 NAS 의 `ws_…` 워크스페이스·데이터와 섞이지 않음
  - 첫 로그인 시 워크스페이스 · 소유자 멤버 · 멤버십 색인 · OneDrive 저장 설정(`Bam-NAS` / 밤 전용 Worker)을 자동 생성

## 계정 단독 잠금 (3중)

1. **앱 코드 (`src/App.tsx`, `src/lib/bamConfig.ts`)**
   - 로그인 직후 `email.toLowerCase() === 'ckehqja@gmail.com'` 이고 `emailVerified !== false` 인지 검사
   - 다르면 즉시 `signOut()` 하고 "허용되지 않은 계정입니다." 안내 화면만 표시 (데이터 구독·로드는 실행하지 않음)
   - 로그인 상태에서도 허용 계정이 아니면 워크스페이스/노드 구독을 시작하지 않음
2. **Worker (`worker/worker.js`)**
   - Firebase ID 토큰의 `email` 이 `ckehqja@gmail.com` 이 아니면 모든 `/onedrive/*` 요청을 `403` 으로 거부
3. **Firestore 규칙 (`firestore.rules`) — 서버 측 잠금**
   - 이 저장소의 `firestore.rules` 는 **기존 경남회관 NAS 규칙 + 밤 규칙 병합본**입니다.
   - 일반 `workspaces/{workspaceId}` 규칙 전체에 `workspaceId != 'bam_personal_chadobeom'` 가드를 추가해 앱 관리자(`akaks1299@gmail.com`)를 포함한 다른 계정이 밤 워크스페이스에 접근하지 못하게 했고, 별도 블록에서 `request.auth.token.email == 'ckehqja@gmail.com' && request.auth.token.email_verified == true` 를 요구합니다.

### Firestore 규칙 배포 (아직 콘솔에 반영 전이면 이 한 단계가 필요)

Firebase 콘솔 → 프로젝트 `brave-gate-dlhpf` → Firestore Database → **규칙** 탭에서 이 저장소의 `firestore.rules` 전체 내용을 붙여넣고 **게시**합니다.
(기존 경남회관 NAS 규칙을 포함한 병합본이므로 그대로 덮어써도 경남회관 NAS 동작은 유지됩니다.)

## 기존 경남회관 NAS와의 분리

| 항목 | 경남회관 NAS (`/nas/`) | 밤 (`/bam-nas/`) |
| --- | --- | --- |
| 저장소 | `akaks1299-ship-it/nas` | `akaks1299-ship-it/bam-nas` |
| 워크스페이스 | `ws_…` 임의 | `bam_personal_chadobeom` 고정 |
| OneDrive 폴더 | `TeamVault-NAS` | `Bam-NAS` |
| Worker | `teamvault-nas-r2` | `bam-nas-r2` |
| 상한 | 100GB | 400GB |
| 로그인 | 경남회관 초대 코드 | `ckehqja@gmail.com` 단독 |
| SW 캐시 | `gyeongnam-nas-*` | `bam-nas-bam-v1` (`scope: /bam-nas/`) |
| 테마 | 앰버/골드 | 연보라(라벤더) `#d8b4fe → #a78bfa` |

## 기능 (기존 경남회관 NAS 최신 기능 유지)

- 목록(☰) 기본 보기 · 격자 보기 · `전체 · 문서 · 이미지` 필터
- 텍스트 파일 직접 작성(`📝 텍스트 파일 만들기`)
- 사진 자동 압축 & `원본 화질로 올리기` 체크 & 여러 사진 새 폴더 모달
- `⋮⋮` 핸들 전용 드래그 이동(터치 10px 임계) · 320ms 본문 롱프레스 선택 모드 · PC 단축키/우클릭
- 폴더 ZIP 다운로드 · 단일/다중 다운로드 진행률·취소
- 검색 결과에서 폴더 진입 시 검색어 초기화(`enterFolder`)
- 휴지통 30일 자동 삭제(`updatedAt` 기준) · 폴더 합계 크기 · 이동 모달
- PWA(`manifest.webmanifest`, `sw.js`, `📲 앱 설치`) — 이름 `밤`, `scope: /bam-nas/`

## 빌드 · 배포

```bash
npm install
npm run lint        # tsc --noEmit
npm run build:root  # vite build + 루트(index.html·assets·PWA 자산) 동기화
```

`main` 루트에 커밋·푸시하면 GitHub Pages(`main` / root)가 `/bam-nas/` 로 서빙합니다.

## Worker 배포 (변경 시)

```bash
cd worker
CLOUDFLARE_API_TOKEN=... npx wrangler deploy --config wrangler.toml
CLOUDFLARE_API_TOKEN=... npx wrangler secret put MS_CLIENT_SECRET --config wrangler.toml
```

- `wrangler.toml`: Worker 이름 `bam-nas-r2`, `ONEDRIVE_ROOT_FOLDER = "Bam-NAS"`, KV `ONEDRIVE_KV` = 기존 `teamvault-onedrive-kv` 공유
- 시크릿 값(클라이언트 시크릿·토큰)은 저장소에 넣지 않습니다.
