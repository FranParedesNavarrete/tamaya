import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { fetchProviders, fetchSession, logoutRequest, type Providers, type WebUser } from '../api/auth';

type AuthState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'anon'; providers: Providers }
  | { status: 'authed'; user: WebUser };

interface AuthContextValue {
  state: AuthState;
  reload: () => void;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading' });

  const load = useCallback(async () => {
    setState({ status: 'loading' });
    try {
      const user = await fetchSession();
      if (user) return setState({ status: 'authed', user });
      const providers = await fetchProviders().catch(() => ({ google: false, github: false }));
      setState({ status: 'anon', providers });
    } catch {
      setState({ status: 'error' });
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const logout = useCallback(async () => {
    await logoutRequest().catch(() => undefined);
    await load();
  }, [load]);

  const value = useMemo(() => ({ state, reload: () => void load(), logout }), [state, load, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth fuera de <AuthProvider>');
  return ctx;
}
