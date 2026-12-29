import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import * as api from '../services/api';
import type {
  AuthResponse,
  PhoneOtpChallenge,
  PhoneOtpPurpose,
  RecoveryStartResponse,
  SessionScope,
  StepUpFactor,
  StepUpStartResponse,
  User,
} from '../types';
import { AUTH_EVENT_KEY } from '../utils/constants';

interface AuthContextValue {
  user: User | null;
  /** CSRF token for the active cookie session (never an access token). */
  token: string | null;
  loading: boolean;
  sessionScope: SessionScope | null;
  login: (email: string, password: string, mfaCode?: string) => Promise<User>;
  register: (name: string, email: string, password: string) => Promise<User>;
  demoLogin: () => Promise<User>;
  demoAccountLogin: (index: 0 | 1) => Promise<User>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  resetDemo: () => Promise<string>;
  deleteAccount: (password: string) => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<number>;
  requestPhoneOtp: (
    phone: { phone_number: string; country_code: string },
    purpose: PhoneOtpPurpose,
  ) => Promise<PhoneOtpChallenge>;
  resendPhoneOtp: (challengeRef: string) => Promise<PhoneOtpChallenge>;
  verifyPhoneOtp: (body: {
    challenge_ref: string;
    code: string;
    name?: string;
    accept_terms?: boolean;
    accept_privacy?: boolean;
    email?: string;
  }) => Promise<User>;
  startRecovery: (email?: string) => Promise<RecoveryStartResponse>;
  verifyRecovery: (challengeRef: string, code: string) => Promise<User>;
  startStepUp: (factor: StepUpFactor) => Promise<StepUpStartResponse>;
  verifyStepUp: (body: {
    code: string;
    factor?: StepUpFactor;
    challenge_ref?: string;
  }) => Promise<User>;
  logoutAll: () => Promise<number>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [token, setTokenState] = useState<string | null>(() => api.getCsrfToken());
  const [sessionScope, setSessionScope] = useState<SessionScope | null>(() => api.getSessionScope());
  const [loading, setLoading] = useState(true);

  const applyAuth = useCallback((response: AuthResponse | { user: User; csrf_token?: string; session_scope?: SessionScope }) => {
    const csrf = response.csrf_token ?? api.getCsrfToken();
    api.clearLegacyToken();
    const scope = response.session_scope ?? 'full';
    api.setSessionScope(scope);
    setTokenState(csrf);
    setSessionScope(scope);
    setUser(response.user);
    setLoading(false);
    api.broadcastAuthEvent('login');
    return response.user;
  }, []);

  const clearAuth = useCallback((broadcast = false) => {
    api.clearLegacyToken();
    api.setSessionScope(null);
    setTokenState(null);
    setSessionScope(null);
    setUser(null);
    setLoading(false);
    if (broadcast) api.broadcastAuthEvent('logout');
  }, []);

  // Bootstrap from HttpOnly session cookies (refresh-on-401 happens inside api.request).
  useEffect(() => {
    let active = true;
    api.clearLegacyToken();
    api.api
      .me()
      .then((me) => {
        if (!active) return;
        setUser(me);
        setTokenState(api.getCsrfToken());
        setSessionScope(api.getSessionScope());
      })
      .catch(() => {
        if (active) clearAuth(false);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [clearAuth]);

  useEffect(() => {
    api.setUnauthorizedHandler(() => clearAuth(true));
    const syncFromServer = () => {
      api.api
        .me()
        .then((me) => {
          setUser(me);
          setTokenState(api.getCsrfToken());
          setSessionScope(api.getSessionScope());
        })
        .catch(() => clearAuth(false));
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === AUTH_EVENT_KEY && event.newValue) {
        try {
          const parsed = JSON.parse(event.newValue) as { type?: string };
          if (parsed.type === 'logout') clearAuth(false);
          else if (parsed.type === 'login' || parsed.type === 'session_promoted') syncFromServer();
        } catch {
          // ignore malformed events
        }
      }
      if (event.key === api.TOKEN_KEY && !event.newValue) clearAuth(false);
    };
    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        channel = new BroadcastChannel(AUTH_EVENT_KEY);
        channel.onmessage = (event: MessageEvent<{ type?: string }>) => {
          if (event.data?.type === 'logout') clearAuth(false);
          else if (event.data?.type === 'login' || event.data?.type === 'session_promoted') syncFromServer();
        };
      } catch {
        channel = null;
      }
    }
    window.addEventListener('storage', onStorage);
    return () => {
      api.setUnauthorizedHandler(null);
      window.removeEventListener('storage', onStorage);
      channel?.close();
    };
  }, [clearAuth]);

  const login = useCallback(
    async (email: string, password: string, mfaCode?: string) =>
      applyAuth(await api.api.login({ email, password, ...(mfaCode ? { mfa_code: mfaCode } : {}) })),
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

  const requestPhoneOtp = useCallback(
    (phone: { phone_number: string; country_code: string }, purpose: PhoneOtpPurpose) =>
      api.api.phoneRequestOtp({
        phone_number: phone.phone_number,
        ...(phone.country_code ? { country_code: phone.country_code } : {}),
        purpose,
      }),
    [],
  );
  const resendPhoneOtp = useCallback(
    (challengeRef: string) => api.api.phoneResend({ challenge_ref: challengeRef }),
    [],
  );
  const verifyPhoneOtp = useCallback(
    async (body: {
      challenge_ref: string;
      code: string;
      name?: string;
      accept_terms?: boolean;
      accept_privacy?: boolean;
      email?: string;
    }) => applyAuth(await api.api.phoneVerify(body)),
    [applyAuth],
  );

  const startRecovery = useCallback((email?: string) => api.api.recoveryStart({ email }), []);
  const verifyRecovery = useCallback(
    async (challengeRef: string, code: string) =>
      applyAuth(await api.api.recoveryVerify({ challenge_ref: challengeRef, code })),
    [applyAuth],
  );
  const startStepUp = useCallback((factor: StepUpFactor) => api.api.recoveryStepUp({ factor }), []);
  const verifyStepUp = useCallback(
    async (body: { code: string; factor?: StepUpFactor; challenge_ref?: string }) => {
      const response = await api.api.recoveryStepUpVerify(body);
      api.setSessionScope('full');
      setSessionScope('full');
      setUser(response.user);
      setTokenState(api.getCsrfToken());
      api.broadcastAuthEvent('session_promoted');
      return response.user;
    },
    [],
  );

  const logoutAll = useCallback(async () => {
    const response = await api.api.logoutAll();
    clearAuth(true);
    return response.revoked_sessions;
  }, [clearAuth]);

  const logout = useCallback(async () => {
    try {
      await api.api.logout();
    } catch {
      // Clear local session even if server call fails.
    }
    clearAuth(true);
  }, [clearAuth]);

  const refreshUser = useCallback(async () => {
    const me = await api.api.me();
    setUser(me);
    setTokenState(api.getCsrfToken());
    setSessionScope(api.getSessionScope());
  }, []);

  const resetDemo = useCallback(async () => {
    const response = await api.api.resetDemo();
    setUser(response.user);
    return response.message || 'Demo data has been reset.';
  }, []);

  const deleteAccount = useCallback(async (password: string) => {
    await api.api.deleteAccount(password);
    clearAuth(true);
  }, [clearAuth]);

  const changePassword = useCallback(
    async (currentPassword: string, newPassword: string) => {
      const response = await api.api.changePassword({
        current_password: currentPassword,
        new_password: newPassword,
      });
      // Server revokes all other sessions and issues a fresh cookie session for this browser.
      applyAuth(response);
      return response.revoked_sessions;
    },
    [applyAuth],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      token,
      loading,
      sessionScope,
      login,
      register,
      demoLogin,
      demoAccountLogin,
      logout,
      refreshUser,
      resetDemo,
      deleteAccount,
      changePassword,
      requestPhoneOtp,
      resendPhoneOtp,
      verifyPhoneOtp,
      startRecovery,
      verifyRecovery,
      startStepUp,
      verifyStepUp,
      logoutAll,
    }),
    [
      user,
      token,
      loading,
      sessionScope,
      login,
      register,
      demoLogin,
      demoAccountLogin,
      logout,
      refreshUser,
      resetDemo,
      deleteAccount,
      changePassword,
      requestPhoneOtp,
      resendPhoneOtp,
      verifyPhoneOtp,
      startRecovery,
      verifyRecovery,
      startStepUp,
      verifyStepUp,
      logoutAll,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
