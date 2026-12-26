import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AuthPage } from './AuthPage';
import { AuthProvider } from '../contexts/AuthContext';
import { LanguageProvider } from '../contexts/LanguageContext';
import { ToastProvider } from '../contexts/ToastContext';

const demoUser = {
  id: 1,
  name: 'Demo Student',
  email: 'demo@pocket.local',
  is_demo: true,
  created_at: '2026-12-01T00:00:00Z',
};

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function renderAuth() {
  return render(
    <AuthProvider>
      <LanguageProvider>
        <ToastProvider>
          <MemoryRouter initialEntries={['/login']}>
            <Routes>
              <Route path="/login" element={<AuthPage />} />
              <Route path="/dashboard" element={<div>DASHBOARD HOME</div>} />
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </LanguageProvider>
    </AuthProvider>,
  );
}

describe('AuthPage', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('logs in with email and password and redirects to dashboard', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/auth/login')) {
        return jsonResponse({ access_token: 'login-token', token_type: 'bearer', user: { ...demoUser, is_demo: false } });
      }
      if (url.endsWith('/api/auth/me')) return jsonResponse({ ...demoUser, is_demo: false });
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderAuth();
    await userEvent.type(screen.getByLabelText(/email/i), 'student@example.com');
    await userEvent.type(screen.getByLabelText(/password/i), 'password123');
    await userEvent.click(screen.getAllByRole('button', { name: /log in/i })[1]);

    await waitFor(() => expect(screen.getByText('DASHBOARD HOME')).toBeInTheDocument());
    const loginCall = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/api/auth/login'));
    expect(loginCall).toBeDefined();
    expect(JSON.parse(String(loginCall?.[1]?.body))).toEqual({ email: 'student@example.com', password: 'password123' });
  });

  it('explores the fictional demo account via POST /api/auth/demo', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/auth/demo')) return jsonResponse({ access_token: 'demo-token', token_type: 'bearer', user: demoUser });
      if (url.endsWith('/api/auth/me')) return jsonResponse(demoUser);
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderAuth();
    await userEvent.click(screen.getByRole('button', { name: /explore fictional demo account/i }));

    await waitFor(() => expect(screen.getByText('DASHBOARD HOME')).toBeInTheDocument());
    const demoCall = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/api/auth/demo'));
    expect(demoCall?.[1]?.method).toBe('POST');
    expect(localStorage.getItem('kanjoos_access_token')).toBe('demo-token');
  });

  it('shows API error on invalid credentials', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ detail: 'Invalid email or password' }, 401)));
    renderAuth();
    await userEvent.type(screen.getByLabelText(/email/i), 'wrong@example.com');
    await userEvent.type(screen.getByLabelText(/password/i), 'wrongpass');
    await userEvent.click(screen.getAllByRole('button', { name: /log in/i })[1]);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Invalid email or password'));
  });
});
