import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { InvestLearnPage } from './InvestLearnPage';
import { AuthProvider } from '../contexts/AuthContext';
import { ToastProvider } from '../contexts/ToastContext';

const demoUser = {
  id: 1,
  public_id: 'public-uuid-1',
  name: 'Demo Student',
  phone_masked: '+91******3210',
  phone_verified: true,
  email_masked: 'd***@pocket.local',
  email_verified: true,
  is_demo: true,
  created_at: '2026-12-01T00:00:00Z',
  primary_method: 'phone_otp' as const,
};

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

type Handler = (init?: RequestInit) => Response | Promise<Response>;

function makeFetchMock(overrides: Record<string, Handler>) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    for (const [suffix, handler] of Object.entries(overrides)) {
      if (url.endsWith(suffix)) return handler(init);
    }
    if (url.endsWith('/api/auth/me')) return jsonResponse(demoUser);
    if (url.endsWith('/api/auth/refresh')) return jsonResponse({ detail: 'Refresh expired' }, 401);
    return jsonResponse({});
  });
}

const baseData: Record<string, unknown> = {
  '/api/game/account': { is_virtual: true, initialized: true, current_plan_amount: 10000, acknowledged_plan_version: 1, plan_changed: false },
  '/api/game/expense-plan-check': { plan_changed: false, expense_plan_version: 1 },
  '/api/game/portfolio/extended': {
    cash: '10000.00', starting_balance: '10000.00', total_value: '10000.00', total_invested: '0.00',
    cash_available: '10000.00', unrealized_pnl: '0.00', realized_pnl: '0.00', total_pnl: '0.00',
    total_pnl_pct: 0, holdings: [], recent_trades: [], is_virtual: true,
  },
  '/api/game/holdings': [],
  '/api/game/trades?limit=50': [],
  '/api/game/watchlist': [],
  '/api/game/market/symbols': [],
  '/api/game/market/quotes': [],
  '/api/game/lessons': { lessons: [] },
  '/api/game/market?symbol=RELIANCE&range=1mo': {
    symbol: 'RELIANCE', name: 'Reliance', currency: 'INR', delayed: true, is_sample: false,
    data_source: 'sample', data_error: null, points: [],
  },
};

function renderPage(initialUrl: string) {
  return render(
    <AuthProvider>
      <ToastProvider>
        <MemoryRouter initialEntries={[initialUrl]}>
          <InvestLearnPage />
        </MemoryRouter>
      </ToastProvider>
    </AuthProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('InvestLearnPage ported Alchemy curriculum and guided assistant', () => {
  it('renders the Alchemy curriculum and submits a lesson quiz', async () => {
    let completed = false;
    const curriculum = {
      caution: 'Educational only; past patterns never guarantee future prices.',
      levels: [{
        level: 1, title: 'Foundations', description: 'Basics', unlocked: true, completed,
        lessons: [{
          id: 'alchemy-1-stock', title: 'What is a stock?', summary: 'Ownership share.',
          concept: 'Equity', example: 'Example', caution: 'No guarantees.',
          quiz: {
            question: 'What does a stock represent?',
            options: ['Ownership in a company', 'A fixed deposit'],
            correct_index: 0, explanation: 'A stock represents partial ownership.',
          },
          completed, score: null,
        }],
      }],
    };
    const fetchMock = makeFetchMock({
      ...Object.fromEntries(Object.entries(baseData).map(([k, v]) => [k, () => jsonResponse(v)])),
      '/api/game/alchemy': () => jsonResponse({
        ...curriculum,
        levels: [{ ...curriculum.levels[0], completed, lessons: [{ ...curriculum.levels[0].lessons[0], completed }] }],
      }),
      '/api/game/alchemy/alchemy-1-stock/quiz': () => {
        completed = true;
        return jsonResponse({ correct: true, correct_index: 0, explanation: 'A stock represents partial ownership.', lesson_id: 'alchemy-1-stock' });
      },
    });
    vi.stubGlobal('fetch', fetchMock);

    renderPage('/invest-learn?tab=alchemy');
    await screen.findByText('What does a stock represent?');
    await userEvent.click(screen.getByRole('button', { name: 'Ownership in a company' }));
    await userEvent.click(screen.getByRole('button', { name: 'Submit answer' }));

    await waitFor(() => expect(screen.getByText('Correct!')).toBeTruthy());
    expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith('/api/game/alchemy/alchemy-1-stock/quiz'))).toBe(true);
  });

  it('loads guided decision-tree nodes and options from the AI Assistant tab', async () => {
    const fetchMock = makeFetchMock({
      ...Object.fromEntries(Object.entries(baseData).map(([k, v]) => [k, () => jsonResponse(v)])),
      '/api/game/chat': (init) => {
        const body = JSON.parse(String(init?.body ?? '{}'));
        if (body.node_id === 'candlesticks') {
          return jsonResponse({
            mode: 'decision_tree', node_id: 'candlesticks', term: null,
            reply: 'What part of candlesticks would you like to explore?',
            translated_reply: null, target_language: 'en-IN', translation_error: null,
            options: [{ id: 'ohlc', label: 'Open, High, Low & Close (OHLC)' }],
            recommended_lesson: null, safety_note: 'Educational only.',
          });
        }
        return jsonResponse({
          mode: 'decision_tree', node_id: 'root', term: null,
          reply: 'What would you like to understand in the stock market today?',
          translated_reply: null, target_language: 'en-IN', translation_error: null,
          options: [{ id: 'candlesticks', label: 'Candlestick charts' }],
          recommended_lesson: null, safety_note: 'Educational only.',
        });
      },
    });
    vi.stubGlobal('fetch', fetchMock);

    renderPage('/invest-learn?tab=chat');
    await userEvent.click(await screen.findByRole('button', { name: 'Guided path' }));
    await screen.findByText('What would you like to understand in the stock market today?');
    await userEvent.click(screen.getByRole('button', { name: 'Candlestick charts' }));
    await screen.findByText('What part of candlesticks would you like to explore?');
    expect(screen.getByText('Node: candlesticks')).toBeTruthy();
  });
});
