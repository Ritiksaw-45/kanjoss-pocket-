import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import * as api from '../services/api';
import type { AuthResponse, User } from '../types';

interface AuthContextValue {
  user: User | null;
  token: string | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<User>;
  register: (name: string, email: string, password: string) => Promise<User>;
  demoLogin: () => Promise<User>;
  demoAccountLogin: (index: 0 | 1) => Promise<User>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  resetDemo: () => Promise<string>;
  deleteAccount: (password: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setTokenState] = useState<string | null>(() => api.getToken());
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState<boolean>(() => Boolean(api.getToken()));

  const applyAuth = useCallback((response: AuthResponse) => {
    api.setToken(response.access_token);
    setTokenState(response.access_token);
    setUser(response.user);
    setLoading(false);
    return response.user;
  }, []);

  const clearAuth = useCallback(() => {
    api.setToken(null);
    setTokenState(null);
    setUser(null);
    setLoading(false);
  }, []);

  useEffect(() => {
    api.setUnauthorizedHandler(clearAuth);
    return () => api.setUnauthorizedHandler(null);
  }, [clearAuth]);

  useEffect(() => {
    if (!token) {
      setLoading(false);
      return;
    }
    let active = true;
    api.api
      .me()
      .then((me) => {
        if (active) setUser(me);
      })
      .catch(() => {
        if (active) clearAuth();
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token, clearAuth]);

  const login = useCallback(
    async (email: string, password: string) => applyAuth(await api.api.login({ email, password })),
    [applyAuth],
  );
  const register = useCallback(
    async (name: string, email: string, password: string) =>
      applyAuth(await api.api.register({ name, email, password })),
    [applyAuth],
  );
  const demoLogin = useCallback(async () => applyAuth(await api.api.demoLogin()), [applyAuth]);
  const demoAccountLogin = useCallback(
    async (index: 0 | 1) => {
      const response = await api.api.createDemoPaymentAccounts();
      const account = response.accounts[index];
      if (!account) throw new Error('Fictional payment demo accounts are unavailable.');
      return login(account.email, account.password);
    },
    [login],
  );

  const logout = useCallback(async () => {
    try {
      await api.api.logout();
    } catch {
      // Clear local session even if server call fails.
    }
    clearAuth();
  }, [clearAuth]);

  const refreshUser = useCallback(async () => {
    if (api.getToken()) setUser(await api.api.me());
  }, []);

  const resetDemo = useCallback(async () => {
    const response = await api.api.resetDemo();
    setUser(response.user);
    return response.message || 'Demo data has been reset.';
  }, []);

  const deleteAccount = useCallback(async (password: string) => {
    await api.api.deleteAccount(password);
    clearAuth();
  }, [clearAuth]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      token,
      loading,
      login,
      register,
      demoLogin,
      demoAccountLogin,
      logout,
      refreshUser,
      resetDemo,
      deleteAccount,
    }),
    [user, token, loading, login, register, demoLogin, demoAccountLogin, logout, refreshUser, resetDemo, deleteAccount],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
