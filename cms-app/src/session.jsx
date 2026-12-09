import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import * as authApi from './api/auth.js';

const CMS_PERMISSIONS = ['content', 'content_publish'];

/**
 * Who may use this app. Mirrors server/src/services/cmsAccess.js; the server
 * is the real gate, this only decides what to render. Root is admitted by
 * role: its token carries a stale permission list without the website ones.
 */
export function canUseCms(user) {
  if (!user) return false;
  if (user.role === 'root') return true;
  return (user.permissions || []).some((p) => CMS_PERMISSIONS.includes(p));
}

const SIGNED_OUT = { status: 'signed-out', user: null };
const SessionContext = createContext(null);

export function SessionProvider({ children }) {
  const [state, setState] = useState({ status: 'loading', user: null });

  const refresh = useCallback(async () => {
    try {
      const { user } = await authApi.me();
      // The rb_auth cookie is shared with the dashboard, so a restaurant
      // owner's session can arrive here. It is not a CMS session.
      setState(canUseCms(user) ? { status: 'signed-in', user } : SIGNED_OUT);
    } catch {
      setState(SIGNED_OUT);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  const signOut = useCallback(async () => {
    try {
      await authApi.logout();
    } finally {
      setState(SIGNED_OUT);
    }
  }, []);

  return (
    <SessionContext.Provider value={{ ...state, refresh, signOut }}>
      {children}
    </SessionContext.Provider>
  );
}

export function useSession() {
  return useContext(SessionContext);
}
