import { useState } from 'react';
import { MoonStar, ShieldAlert } from 'lucide-react';
import { signInWithGooglePopup, signInWithGoogleRedirect } from '../lib/firebase';
import { BAM_ALLOWED_EMAIL, BAM_DENIED_DETAIL, BAM_DENIED_MESSAGE } from '../lib/bamConfig';

// 앱 아이콘(public/icon-192.png) — 안드로이드 앱 아이콘·브라우저 탭 파비콘과 같은 이미지
const BAM_LOGO_URL = `${import.meta.env.BASE_URL}icon-192.png`;

interface LoginViewProps {
  /** 로그인 직후 차단된(허용되지 않은) 계정 이메일. 있으면 차단 안내를 보여 줍니다. */
  deniedEmail?: string | null;
}

export function LoginView({ deniedEmail }: LoginViewProps) {
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleLogin = async () => {
    setError(null);
    setSigningIn(true);
    try {
      await signInWithGooglePopup();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '로그인에 실패했습니다.';
      const code = (err as { code?: string } | null)?.code || '';
      if (code === 'auth/unauthorized-domain') {
        setError(
          '이 도메인이 Firebase 승인 도메인에 없어 Google 로그인을 할 수 없습니다. Firebase 콘솔 → Authentication → Settings → 승인된 도메인에 현재 주소를 추가해 주세요. (' +
            window.location.hostname +
            ')'
        );
      } else if (code === 'auth/popup-blocked') {
        setError('브라우저가 로그인 팝업을 차단했습니다. 다시 시도하거나 팝업 차단을 해제해 주세요.');
      } else if (!msg.includes('popup-closed-by-user')) {
        setError(
          `Google 로그인 팝업이 차단되었거나 인증에 실패했습니다. 다시 시도해 주세요.${code ? ` (${code})` : ''}`
        );
      }
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="min-h-screen bg-[radial-gradient(circle_at_50%_0%,#ede9fe_0%,#f5f3ff_42%,#ffffff_100%)] text-slate-900 flex flex-col items-center justify-center px-5 py-10">
      <main className="w-full max-w-sm bg-white/95 border border-violet-200 rounded-3xl shadow-[0_22px_60px_-28px_rgba(109,40,217,0.5)] px-6 py-9 sm:px-8 flex flex-col items-center text-center">
        <div className="relative">
          <span className="absolute -top-2 -right-2 text-violet-300" aria-hidden="true">
            <MoonStar className="w-5 h-5" />
          </span>
          <img
            src={BAM_LOGO_URL}
            alt="밤 앱 아이콘"
            className="w-20 h-20 rounded-[22px] shadow-md shadow-violet-300/60 ring-1 ring-violet-200"
          />
        </div>
        <h1 className="mt-5 text-3xl font-extrabold tracking-tight text-violet-950">밤</h1>
        <span className="mt-2 inline-flex items-center px-3 py-1 rounded-full text-[11px] font-semibold text-violet-700 bg-violet-50 border border-violet-200">
          도범님 개인 전용 저장소
        </span>
        <p className="mt-4 text-sm text-slate-600 leading-relaxed break-keep" style={{ textWrap: 'pretty' }}>
          밤은 도범님만 사용하는 개인 파일 저장소입니다. Google 계정으로 로그인하면 바로 시작됩니다.
        </p>
        <p className="mt-2 text-[11px] text-violet-700/80 font-medium">
          허용 계정 · {BAM_ALLOWED_EMAIL}
        </p>

        {deniedEmail !== undefined && deniedEmail !== null && (
          <div
            role="alert"
            className="mt-5 w-full text-left text-xs bg-rose-50 border border-rose-200 rounded-xl px-3.5 py-3 text-rose-800 space-y-1"
          >
            <p className="flex items-center gap-1.5 font-semibold text-rose-900">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              {BAM_DENIED_MESSAGE}
            </p>
            {deniedEmail && (
              <p className="text-rose-700 break-all">방금 시도한 계정: {deniedEmail}</p>
            )}
            <p className="text-rose-700/90 break-keep">{BAM_DENIED_DETAIL}</p>
            <p className="text-rose-700/80">자동으로 로그아웃했습니다.</p>
          </div>
        )}

        <button
          type="button"
          onClick={handleLogin}
          disabled={signingIn}
          className="mt-7 w-full inline-flex items-center justify-center gap-2.5 px-4 py-3 text-sm font-semibold text-violet-950 bg-white border border-violet-300 hover:bg-violet-50 disabled:opacity-60 rounded-xl shadow-sm transition-colors whitespace-nowrap"
        >
          <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="#EA4335"
              d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
            />
            <path
              fill="#4285F4"
              d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
            />
            <path
              fill="#FBBC05"
              d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
            />
            <path
              fill="#34A853"
              d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.86-3c-.98.66-2.23 1.06-3.42 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
            />
          </svg>
          {signingIn ? 'Google 로그인 중...' : 'Google 계정으로 로그인'}
        </button>

        {error && (
          <p className="w-full text-sm text-rose-600 mt-3 text-left" role="alert">
            {error}
          </p>
        )}

        <button
          type="button"
          onClick={() => {
            setError(null);
            setSigningIn(true);
            void signInWithGoogleRedirect();
          }}
          disabled={signingIn}
          className="mt-4 text-xs font-medium text-violet-500 hover:text-violet-800 underline disabled:opacity-60"
        >
          팝업이 뜨지 않으면 같은 화면 이동 방식으로 로그인
        </button>
      </main>

      <footer className="mt-6 text-xs text-violet-400">밤 · 도범님만을 위한 개인 저장소</footer>
    </div>
  );
}
