import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { TransactionsPage } from './TransactionsPage';
import { ToastProvider } from '../contexts/ToastContext';

const jsonResponse = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

const emptyHistory = {
  items: [],
  total: 0,
  summary: { income: '0.00', expense: '0.00' },
};

const prismFallback = {
  kind: 'expense_category',
  predicted: 'Food',
  probabilities: { Food: 0.6, Travel: 0.4 },
  confidence: 0.6,
  requires_confirmation: true,
  source: 'deterministic_fallback',
  keyword_hint: 'lunch',
  error: { code: 'invalid_api_key', message: 'Invalid Sarvam API key' },
};

describe('TransactionsPage', () => {
  beforeEach(() => vi.unstubAllGlobals());

  it('renders structured Prism fallback errors without crashing and requires confirmation', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/ai/prism/classify')) return jsonResponse(prismFallback);
      return jsonResponse(emptyHistory);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <ToastProvider>
          <TransactionsPage />
        </ToastProvider>
      </MemoryRouter>,
    );

    await userEvent.click(await screen.findByRole('button', { name: /add transaction/i }));
    await userEvent.type(screen.getByLabelText(/description/i), 'College canteen lunch');
    await userEvent.click(screen.getByRole('button', { name: /suggest category/i }));

    expect(await screen.findByText(/Invalid Sarvam API key \(invalid_api_key\)/)).toBeInTheDocument();
    expect(screen.getByText('deterministic_fallback')).toBeInTheDocument();
    expect(screen.getByText(/Confirmation required before applying/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Confirm Food' }));
    expect(screen.getByLabelText(/^category$/i)).toHaveValue('Food');
  });
});
