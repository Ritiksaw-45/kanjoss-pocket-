import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ToastProvider } from '../contexts/ToastContext';
import { api } from '../services/api';
import { MyQRPage } from './MyQRPage';

vi.mock('../services/api', () => ({
  api: {
    getMyQR: vi.fn(),
    generateMyQR: vi.fn(),
    revokeMyQR: vi.fn(),
  },
}));

const qrFixture = {
  token: 'tok_abc',
  version: 2,
  expires_at: '2027-01-01T10:00:00Z',
  payload: 'kanjoos-pocket-ai://v1/pay?token=tok_abc',
  public_path: '/pay/tok_abc',
  share_url: 'http://localhost:5173/pay/tok_abc',
  qr_data_url: 'data:image/png;base64,iVBORw0KGgo=',
  is_simulated: true,
  profile_balance: '2500.50',
};

function renderPage() {
  return render(
    <MemoryRouter>
      <ToastProvider>
        <MyQRPage />
      </ToastProvider>
    </MemoryRouter>,
  );
}

describe('MyQRPage', () => {
  beforeEach(() => {
    vi.mocked(api.getMyQR).mockResolvedValue(qrFixture);
    vi.mocked(api.generateMyQR).mockResolvedValue({ ...qrFixture, version: 3 });
    vi.mocked(api.revokeMyQR).mockResolvedValue({ revoked: true });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
  });

  it('renders the QR image, balance and SIMULATED badge', async () => {
    renderPage();
    const img = await screen.findByTestId('my-qr-image');
    expect(img).toHaveAttribute('src', qrFixture.qr_data_url);
    expect(screen.getAllByText('SIMULATED').length).toBeGreaterThan(0);
    expect(screen.getByText('₹2,500.50')).toBeInTheDocument();
    expect(screen.getByTestId('qr-payload')).toHaveTextContent(qrFixture.share_url);
  });

  it('offers a WhatsApp share link and copies the direct payment URL', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const writeSpy = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: writeSpy }, configurable: true });
    renderPage();
    await screen.findByTestId('my-qr-image');
    await userEvent.click(screen.getByTestId('qr-whatsapp'));
    expect(openSpy).toHaveBeenCalledWith(expect.stringContaining('wa.me/?text='), '_blank', 'noopener,noreferrer');
    await userEvent.click(screen.getByRole('button', { name: /copy link/i }));
    expect(writeSpy).toHaveBeenCalledWith(qrFixture.share_url);
    openSpy.mockRestore();
  });

  it('downloads the QR image via an anchor download', async () => {
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    renderPage();
    await screen.findByTestId('my-qr-image');
    await userEvent.click(screen.getByTestId('qr-download'));
    expect(clickSpy).toHaveBeenCalledTimes(1);
    clickSpy.mockRestore();
  });

  it('revokes the current QR token and reloads', async () => {
    renderPage();
    await screen.findByTestId('my-qr-image');
    await userEvent.click(screen.getByTestId('qr-revoke'));
    await waitFor(() => expect(api.revokeMyQR).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(api.getMyQR).toHaveBeenCalledTimes(2));
  });

  it('regenerates the QR token', async () => {
    renderPage();
    await screen.findByTestId('my-qr-image');
    await userEvent.click(screen.getByTestId('qr-regenerate'));
    await waitFor(() => expect(api.generateMyQR).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(api.getMyQR).toHaveBeenCalledTimes(2));
  });
});
