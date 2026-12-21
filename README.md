# 밤 (Bam-NAS) — 도범님 개인 전용 저장소

기존 `경남회관 NAS`(`akaks1299-ship-it/nas`)를 복제해 **도범님 단독 사용**으로 만든 개인용 파일 저장소입니다.

- 라이브 주소: **https://akaks1299-ship-it.github.io/bam-nas/**
- 저장 위치: 개인 OneDrive(`ckehqja@gmail.com`) 루트의 **`Bam-NAS`** 폴더 (기존 경남회관 NAS의 `TeamVault-NAS` 폴더와 완전 분리)
- 저장 상한: **200GB** (`200 × 1024³` bytes, 초과 업로드 자동 차단 · 80% 이상이면 상단 용량 배너)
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
| 상한 | 100GB | 200GB |
| 로그인 | 경남회관 초대 코드 | `ckehqja@gmail.com` 단독 |
| Firebase 앱 이름 | `[DEFAULT]` (기본 앱) | `bam-personal` (Auth 세션 키 분리) |
| SW 캐시 | `gyeongnam-nas-*` | `bam-nas-bam-v8` (`scope: /bam-nas/`) |
| 테마 | 앰버/골드 | 연보라(라벤더) `#d8b4fe → #a78bfa` |

Firebase 앱 인스턴스를 **`bam-personal`** 로 분리해, Auth 세션 키(`firebase:authUser:<apiKey>:bam-personal`)가 경남회관 NAS(`[DEFAULT]`)와 공유되지 않습니다. 그래서 `밤` 탭이 허용되지 않은 계정을 감지해 즉시 `signOut()` 해도 `경남회관 NAS`의 로그인은 유지되고, 두 앱에 서로 다른 계정으로 동시에 로그인해 쓸 수 있습니다.

## 저장소 모드 두 가지 — ☁️ OneDrive(기본) | 💻 내 PC (D:\BamNAS)

사이드바와 모바일 상단 헤더의 탭으로 언제든 전환할 수 있어요. 선택한 모드와 내 PC 서버 주소는 `localStorage`(`bam.storageMode`, `bam.localServerUrl`)에 저장됩니다.

- **☁️ OneDrive (Bam-NAS · 200GB)** — 기존 그대로. 밖에서 / 집 PC가 꺼져 있을 때 사용합니다.
- **💻 내 PC (D:\BamNAS)** — 집 PC의 `bam-local-server-v1`(기본 `http://127.0.0.1:8765`)과 연결합니다.
  - `GET /api/health` 로 연결 상태(온라인/오프라인 배지)를 앱 시작·모드 전환·수동 `다시 확인` 때만 1회 확인합니다(주기 폴링 없음).
  - 오프라인이면 “내 PC가 꺼져 있거나 `실행.bat`이 실행되지 않았어요.” 안내 카드에서 `다시 확인` · `OneDrive로 전환` · `서버 주소 설정`(기본 `http://127.0.0.1:8765`, `cloudflared` HTTPS 터널 주소도 입력 가능)을 제공합니다.
  - 모든 인증 요청은 `Authorization: Bearer <Firebase ID Token>` 을 보내고, 401이면 `getIdToken(true)` 로 한 번만 재발급해 재시도합니다.
  - 기능: 폴더 탐색/브레드크럼/뒤로가기, 검색, `↻ D:\ 재스캔`(`POST /api/rescan`), 새 폴더, 다중 파일 업로드(같은 이름 덮어쓰기 확인), `📝 텍스트 작성`, 다운로드, 이름 변경, 이동(폴더 선택), 휴지통 보기/복원/영구 삭제, 이미지·텍스트·PDF·영상 미리보기(영상은 `POST /api/stream-token` 단기 토큰으로 `<video>` Range 스트리밍·이미지/PDF는 Blob URL 생성·해제), **실제 D: 드라이브 사용량/전체·남은 여유 기준 용량 바**(`localStatus.disk`, 구버전 서버는 200GB 상한 표시로 폴백), **폴더 용량(하위 전체 파일 합계)·크기순 정렬**, 목록/격자 보기 전환.
  - 구현 파일: `src/lib/localServerApi.ts`, `src/components/LocalPcExplorer.tsx`, `src/components/StorageModeSwitch.tsx`.

## 기능 (기존 경남회관 NAS 최신 기능 유지)

- 목록(☰) 기본 보기 · 격자 보기 · `전체 · 문서 · 이미지` 필터
- 텍스트 파일 직접 작성(`📝 텍스트 파일 만들기`)
- 사진 자동 압축 & `원본 화질로 올리기` 체크 & 여러 사진 새 폴더 모달
- `⋮⋮` 핸들 전용 드래그 이동(터치 10px 임계) · 320ms 본문 롱프레스 선택 모드 · PC 단축키/우클릭
- 폴더 ZIP 다운로드 · 단일/다중 다운로드 진행률·취소
- 검색 결과에서 폴더 진입 시 검색어 초기화(`enterFolder`)
- 휴지통 30일 자동 삭제(`updatedAt` 기준) · 폴더 합계 크기 · 이동 모달
- 폴더 용량(하위 파일 전체 합계) 표시 및 크기순 정렬 — 내 PC(로컬 서버 `entries` 재귀 집계)·OneDrive(`nodes` 트리 집계) 공통, 빈 폴더는 `0 B`, 구버전 로컬 서버는 `N개 항목`으로 폴백
- 필터 탭 `전체 · 문서 · 이미지 · 동영상` 4탭 — OneDrive·내 PC 공통, `이미지`/`동영상` 탭 전환 시 그리드 보기 자동 전환(같은 탭 안 수동 토글 유지)
- 휴지통 이동 토스트 `↩ 취소하기` (7초 유지) — OneDrive·내 PC 단건·다건 공통, 누르면 방금 옮긴 항목만 즉시 복원 (영구 삭제·휴지통 비우기는 제외)
- 휴지통 기본 정렬 수정(삭제)일 내림차순 — 최근 항목이 맨 위, 일반 폴더 복귀 시 이름 오름차순, 컬럼 헤더 클릭 정렬 유지
- 길게 누르기(롱프레스) 다중 선택 · 선택 액션 바(전체 선택/해제·이동·휴지통·취소) · `⋮⋮` 드래그 핸들로 폴더 이동(데스크톱 drag & 모바일 touch) — OneDrive·내 PC 공통, 선택 모드와 이동 모달 뒤로 가기 연동
- 뒤로 가기(`popstate`) 연동 — 미리보기·모달·드로어 → 상위 폴더 → 루트 순서로 한 단계씩 되돌아가고, X·취소로 닫으면 기록을 `history.back()`으로 정리해 유령 뒤로 가기가 없습니다. (내 PC·OneDrive 공통, 상태는 `src/lib/appHistory.ts`·`src/lib/historyOverlay.ts`)
- 사이드바 맨 아래 `버전 bam-v8` 표시 (`src/lib/version.ts`, `public/sw.js` `CACHE_VERSION`과 동기화)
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
