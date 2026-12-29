import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ToastProvider } from '../contexts/ToastContext';
import { api } from '../services/api';
import { ScanPayPage } from './ScanPayPage';

vi.mock('../services/api', () => ({
  api: {
    scanQR: vi.fn(),
    lookupPaymentUser: vi.fn(),
    initiatePayment: vi.fn(),
    confirmPayment: vi.fn(),
  },
}));

vi.mock('html5-qrcode', () => ({
  Html5Qrcode: vi.fn(),
  Html5QrcodeScanner: vi.fn(),
}));

const receiver = {
  id: 42,
  full_name: 'Ananya Sharma',
  verified_phone_masked: '+91 98****3210',
  payment_identity: 'ananya@kanjoos',
};

function renderPage(initialEntry = '/scan-pay') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <ToastProvider>
        <ScanPayPage />
      </ToastProvider>
    </MemoryRouter>,
  );
}

describe('ScanPayPage', () => {
  beforeEach(() => {
    vi.mocked(api.scanQR).mockResolvedValue({ valid: true, receiver, qr_token_id: 88, expires_at: '2027-01-01T10:00:00Z', is_simulated: true });
    vi.mocked(api.lookupPaymentUser).mockResolvedValue({ found: true, user: receiver });
    vi.mocked(api.initiatePayment).mockResolvedValue({
      transaction_id: 9001,
      reference: 'PAY-9001',
      receiver,
      amount: '125.00',
      description: 'Lunch',
      mode: 'qr',
      status: 'pending',
      requires_confirmation: true,
    });
    vi.mocked(api.confirmPayment).mockResolvedValue({
      transaction_id: 9001,
      reference: 'PAY-9001',
      status: 'completed',
      mode: 'qr',
      amount: '125.00',
      sender_balance_after: '1875.00',
      receiver_balance_after: '2625.00',
      linked_transaction_ids: [11, 12],
      receipt: { reference: 'PAY-9001', status: 'completed', amount: '125.00' },
    });
  });

  it('validates a manually pasted QR payload and requires an explicit confirmation step (no auto-payment)', async () => {
    renderPage();
    await userEvent.type(screen.getByTestId('manual-payload'), 'kcc://pay?token=tok_abc');
    await userEvent.click(screen.getByTestId('validate-payload'));

    expect(await screen.findByTestId('qr-valid')).toHaveTextContent('Ananya Sharma');
    expect(api.initiatePayment).not.toHaveBeenCalled();
    expect(api.confirmPayment).not.toHaveBeenCalled();

    await userEvent.click(screen.getByTestId('proceed-to-amount'));
    await userEvent.type(screen.getByTestId('pay-amount'), '125.00');
    await userEvent.click(screen.getByTestId('review-payment'));

    expect(await screen.findByTestId('confirm-step')).toHaveTextContent('₹125.00');
    expect(api.initiatePayment).toHaveBeenCalledTimes(1);
    expect(api.initiatePayment).toHaveBeenCalledWith(expect.objectContaining({ qr_token_id: 88 }));
    expect(api.confirmPayment).not.toHaveBeenCalled();

    await userEvent.click(screen.getByTestId('confirm-pay'));
    const result = await screen.findByTestId('payment-result');
    expect(result).toHaveTextContent('PAY-9001');
    expect(result).toHaveTextContent('₹1,875.00');
    expect(result).toHaveTextContent('SIMULATED');
    expect(api.confirmPayment).toHaveBeenCalledTimes(1);
  });

  it('displays the rejection reason for an expired QR and never initiates payment', async () => {
    vi.mocked(api.scanQR).mockResolvedValue({ valid: false, reason: 'expired', is_simulated: true });
    renderPage('/scan-pay?payload=kcc%3A%2F%2Fpay%3Ftoken%3Dold');

    expect(await screen.findByTestId('qr-invalid')).toHaveTextContent(/expired/i);
    expect(screen.queryByTestId('proceed-to-amount')).not.toBeInTheDocument();
    expect(api.initiatePayment).not.toHaveBeenCalled();
    expect(api.confirmPayment).not.toHaveBeenCalled();
  });
});
