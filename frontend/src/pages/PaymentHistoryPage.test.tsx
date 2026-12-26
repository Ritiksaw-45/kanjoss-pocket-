import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ToastProvider } from '../contexts/ToastContext';
import { api } from '../services/api';
import type { PaymentHistoryResponse, PaymentReceipt } from '../types';
import { PaymentHistoryPage } from './PaymentHistoryPage';

vi.mock('../services/api', () => ({
  api: {
    getPaymentHistory: vi.fn(),
    getPaymentReceipt: vi.fn(),
  },
}));

const historyFixture: PaymentHistoryResponse = {
  total: 2,
  items: [
    {
      id: 5001,
      reference: 'PAY-5001',
      direction: 'sent',
      counterparty_name: 'Ananya Sharma',
      amount: '250.00',
      description: 'Books',
      status: 'completed',
      mode: 'qr',
      created_at: '2026-12-24T12:30:00Z',
    },
    {
      id: 5002,
      reference: 'PAY-5002',
      direction: 'received',
      counterparty_name: 'Rohan Mehta',
      amount: '100.00',
      description: 'Snacks',
      status: 'completed',
      mode: 'phone',
      created_at: '2026-12-25T09:15:00Z',
    },
  ],
};

const receiptFixture: PaymentReceipt = {
  transaction_id: 5001,
  reference: 'PAY-5001',
  status: 'completed',
  mode: 'qr',
  amount: '250.00',
  description: 'Books',
  sender_name: 'Demo Student',
  receiver_name: 'Ananya Sharma',
  sender_balance_after: '1750.00',
  receiver_balance_after: '3250.00',
  created_at: '2026-12-24T12:30:00Z',
  linked_transaction_ids: [101, 102],
};

function renderPage() {
  return render(
    <MemoryRouter>
      <ToastProvider>
        <PaymentHistoryPage />
      </ToastProvider>
    </MemoryRouter>,
  );
}

describe('PaymentHistoryPage', () => {
  beforeEach(() => {
    vi.mocked(api.getPaymentHistory).mockResolvedValue(historyFixture);
    vi.mocked(api.getPaymentReceipt).mockResolvedValue(receiptFixture);
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:mock') });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
  });

  it('renders sent and received rows and opens the receipt detail modal', async () => {
    renderPage();
    expect(await screen.findByText('Ananya Sharma')).toBeInTheDocument();
    expect(screen.getByText('Rohan Mehta')).toBeInTheDocument();

    await userEvent.click(screen.getByTestId('receipt-5001'));
    const detail = await screen.findByTestId('receipt-detail');
    expect(detail).toHaveTextContent('PAY-5001');
    expect(detail).toHaveTextContent('Demo Student');
    expect(detail).toHaveTextContent('Ananya Sharma');
    expect(detail).toHaveTextContent('₹250.00');
    expect(detail).toHaveTextContent('₹1,750.00');
    expect(detail).toHaveTextContent('₹3,250.00');
    expect(detail).toHaveTextContent('SIMULATED');
  });

  it('filters by direction and exports visible rows as CSV', async () => {
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    renderPage();
    expect(await screen.findByText('Ananya Sharma')).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText('Direction'), 'received');
    expect(screen.queryByText('Ananya Sharma')).not.toBeInTheDocument();
    expect(screen.getByText('Rohan Mehta')).toBeInTheDocument();

    await userEvent.click(screen.getByTestId('export-history'));
    expect(clickSpy).toHaveBeenCalledTimes(1);
    clickSpy.mockRestore();
  });
});
