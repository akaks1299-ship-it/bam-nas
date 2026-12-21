export interface MockUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  displayName: string;
  photoURL: string | null;
  getIdToken: (forceRefresh?: boolean) => Promise<string>;
}

export const mockUser: MockUser = {
  uid: 'mock-uid',
  email: 'ckehqja@gmail.com',
  emailVerified: true,
  displayName: '도범님',
  photoURL: null,
  getIdToken: async () => 'mock-id-token',
};

export function onAuthStateChanged(_auth: unknown, next: (user: MockUser | null) => void) {
  const timer = setTimeout(() => next(mockUser), 0);
  return () => clearTimeout(timer);
}
export function getAuth() { return {}; }
export function getRedirectResult() { return Promise.resolve(null); }
export function signOut() { return Promise.resolve(); }
export function signInWithPopup() { return Promise.resolve({}); }
export function signInWithRedirect() { return Promise.resolve(); }
export class GoogleAuthProvider { setCustomParameters() {} }
