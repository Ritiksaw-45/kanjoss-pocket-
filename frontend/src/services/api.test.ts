import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  api,
  notificationItems,
  setToken,
  setUnauthorizedHandler,
  TOKEN_KEY,
} from './api';

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

describe('typed API service', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    localStorage.clear();
    setUnauthorizedHandler(null);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setUnauthorizedHandler(null);
  });

  it('sends Bearer token and returns parsed JSON', async () => {
    setToken('abc123');
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({
      starting_balance: '1000.00',
      total_income: '2000.00',
      total_expenses: '500.00',
      balance: '2500.00',
    }));

    const result = await api.getWallet();
    expect(result.balance).toBe('2500.00');
    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:8000/api/wallet',
      expect.objectContaining({
        method: 'GET',
        headers: expect.any(Headers),
      }),
    );
    const init = vi.mocked(fetch).mock.calls[0][1];
    expect((init?.headers as Headers).get('Authorization')).toBe('Bearer abc123');
  });

  it('serialises JSON bodies with Content-Type', async () => {
    setToken('tok');
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ id: 7, amount: '120.00', type: 'expense' }));
    await api.createTransaction({
      amount: '120.00',
      type: 'expense',
      category: 'Food',
      description: 'Lunch',
    });
    const [url, init] = vi.mocked(fetch).mock.calls[0];
    expect(url).toBe('http://localhost:8000/api/transactions');
    expect((init?.headers as Headers).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(String(init?.body))).toMatchObject({ amount: '120.00', description: 'Lunch' });
  });

  it('clears token and invokes unauthorized handler on 401', async () => {
    setToken('expired');
    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ detail: 'Could not validate credentials' }, 401));

    await expect(api.me()).rejects.toBeInstanceOf(ApiError);
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('extracts readable error messages from detail payloads', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ detail: 'Not enough balance' }, 400));
    await expect(api.whatIf({ hypothetical_expense: '999999.00' })).rejects.toThrow('Not enough balance');

    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse({ detail: [{ loc: ['body', 'amount'], msg: 'Invalid amount' }] }, 422),
    );
    await expect(api.whatIf({ hypothetical_expense: '-1' })).rejects.toThrow('body.amount: Invalid amount');
  });

  it('builds query strings and normalises notification responses', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ items: [], total: 0, summary: { income: '0.00', expense: '0.00' } }));
    await api.getWalletHistory({ q: 'lunch', type: 'expense', sort: 'amount_desc' });
    expect(vi.mocked(fetch).mock.calls[0][0]).toContain('q=lunch&type=expense&sort=amount_desc');
    expect(notificationItems({ items: [{ id: 1, title: 'Hi', message: 'Test', is_read: false, created_at: '2026-12-26' }] })).toHaveLength(1);
    expect(notificationItems(undefined)).toEqual([]);
  });
});
