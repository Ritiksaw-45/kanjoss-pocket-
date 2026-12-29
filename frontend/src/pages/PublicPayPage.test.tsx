import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ToastProvider } from '../contexts/ToastContext';
import { api } from '../services/api';
import { PublicPayPage } from './PublicPayPage';

vi.mock('../services/api', () => ({
  api: { resolvePublicQR: vi.fn() },
}));

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: null, loading: false }),
}));

function renderPage() {
  return render(
    <ToastProvider>
        <MemoryRouter initialEntries={['/pay/tok_abc123']}>
          <Routes>
            <Route path="/pay/:token" element={<PublicPayPage />} />
            <Route path="/login" element={<div>Login page</div>} />
            <Route path="/scan-pay" element={<div>Scan and pay page</div>} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>,
  );
}

describe('PublicPayPage', () => {
  beforeEach(() => {
    vi.mocked(api.resolvePublicQR).mockResolvedValue({
      valid: true,
      receiver: {
        id: 7,
        full_name: 'Asha Sharma',
        verified_phone_masked: '+91******3210',
        payment_identity: 'kjp000007@simulated',
      },
      expires_at: '2027-01-01T10:00:00Z',
      is_simulated: true,
    });
  });

  it('resolves a QR link while logged out and routes to sign-in with a return path', async () => {
    renderPage();
    expect(await screen.findByTestId('public-qr-name')).toHaveTextContent('Asha Sharma');
    expect(api.resolvePublicQR).toHaveBeenCalledWith('tok_abc123');
    expect(screen.getByText(/Verified contact: \+91\*\*\*\*\*\*3210/)).toBeInTheDocument();
    expect(screen.getAllByText('SIMULATED').length).toBeGreaterThan(0);

    await userEvent.click(screen.getByTestId('public-qr-login'));
    expect(await screen.findByText('Login page')).toBeInTheDocument();
  });

  it('shows a clear reason and supports refresh for revoked QR links', async () => {
    vi.mocked(api.resolvePublicQR).mockResolvedValueOnce({ valid: false, reason: 'revoked', is_simulated: true });
    renderPage();
    expect(await screen.findByTestId('qr-invalid')).toHaveTextContent(/revoked/i);

    await userEvent.click(screen.getByRole('button', { name: /refresh/i }));
    expect(await screen.findByTestId('public-qr-name')).toHaveTextContent('Asha Sharma');
    expect(api.resolvePublicQR).toHaveBeenCalledTimes(2);
  });
});
