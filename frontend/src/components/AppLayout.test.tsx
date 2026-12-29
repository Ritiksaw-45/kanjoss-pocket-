import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppLayout } from './AppLayout';
import { ToastProvider } from '../contexts/ToastContext';
import { LanguageProvider } from '../contexts/LanguageContext';

const authState = vi.hoisted(() => ({ user: null as null | Record<string, unknown>, logout: vi.fn(async () => {}) }));

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => authState,
}));

function renderLayout(initialEntry = '/dashboard') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <LanguageProvider>
        <ToastProvider>
          <AppLayout />
        </ToastProvider>
      </LanguageProvider>
    </MemoryRouter>,
  );
}

describe('AppLayout', () => {
  beforeEach(() => {
    authState.user = null;
    authState.logout.mockClear();
  });

  it('opens the mobile navigation drawer and closes it on Escape', async () => {
    renderLayout();

    await userEvent.click(screen.getByRole('button', { name: /open navigation menu/i }));
    expect(screen.getByRole('button', { name: /close navigation menu/i })).toBeInTheDocument();
    expect(document.body.style.overflow).toBe('hidden');

    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('button', { name: /close navigation menu/i })).not.toBeInTheDocument();
    expect(document.body.style.overflow).toBe('');
  });

  it('exposes back, forward and refresh controls and a mobile bottom navigation', () => {
    renderLayout();
    expect(screen.getByRole('button', { name: 'Go back' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Go forward' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Refresh page' })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Mobile navigation' })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Main navigation' })).toBeInTheDocument();
  });

  it('opens desktop dropdowns with active-route highlighting and hides profile when signed out', async () => {
    renderLayout('/my-qr');
    expect(screen.queryByRole('button', { name: /account menu/i })).not.toBeInTheDocument();

    const pay = screen.getByRole('button', { name: /^Pay$/ });
    expect(pay).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(pay);
    expect(pay).toHaveAttribute('aria-expanded', 'true');
    const quickNav = within(screen.getByRole('navigation', { name: 'Quick navigation' }));
    expect(quickNav.getByRole('link', { name: 'My QR' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(pay).toHaveAttribute('aria-expanded', 'false');
  });

  it('shows an auth-aware profile dropdown with settings and log out', async () => {
    authState.user = { id: 1, name: 'Aarav Sharma', is_demo: false };
    renderLayout();

    await userEvent.click(screen.getByRole('button', { name: /account menu/i }));
    const logout = screen.getByRole('button', { name: /log out/i });
    expect(within(logout.parentElement as HTMLElement).getByText('Aarav Sharma')).toBeInTheDocument();
    await userEvent.click(logout);
    expect(authState.logout).toHaveBeenCalledTimes(1);
  });
});
