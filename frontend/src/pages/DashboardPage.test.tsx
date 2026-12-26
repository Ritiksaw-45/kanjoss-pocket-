import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { DashboardPage } from './DashboardPage';
import { ToastProvider } from '../contexts/ToastContext';
import { LanguageProvider } from '../contexts/LanguageContext';

const resetDemo = vi.fn(async () => 'Demo data restored.');

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: {
      id: 1,
      name: 'Demo Student',
      email: 'demo@pocket.local',
      is_demo: true,
      created_at: '2026-12-01T00:00:00Z',
    },
    resetDemo,
  }),
}));

const dashboardFixture = {
  wallet: {
    starting_balance: '2000.00',
    total_income: '8000.00',
    total_expenses: '4000.00',
    balance: '6000.00',
    recent_transactions: [
      {
        id: 1,
        amount: '250.00',
        type: 'expense',
        category: 'Food',
        date: '2026-12-25',
        description: 'Hostel dinner',
        payment_method: 'UPI',
        notes: null,
        created_at: '2026-12-25T10:00:00Z',
        updated_at: '2026-12-25T10:00:00Z',
      },
    ],
  },
  budget: {
    id: 1,
    period: 'monthly',
    period_start: '2026-12-01',
    period_end: '2026-12-31',
    limit: '10000.00',
    spent: '4000.00',
    remaining: '6000.00',
    utilization_pct: 40,
    configured: true,
    by_category: [{ category: 'Food', limit: '3000.00', spent: '1200.00', remaining: '1800.00' }],
  },
  remaining_money: {
    wallet_balance: '6000.00',
    unpaid_planned_payments: '1500.00',
    reserved_for_payments: '1500.00',
    remaining_budget: '6000.00',
    available_after_commitments: '4500.00',
    days_left: 15,
    daily_allowance: '300.00',
    weekly_allowance: '2100.00',
    warnings: [],
    calculation_steps: [{ label: 'Wallet balance', value: '6000.00' }],
  },
  pocket_strength: {
    score: 74,
    grade: 'Steady',
    dimensions: [
      { key: 'budget_management', label: 'Budget management', score: 80, weight: 0.25, explanation: 'Within budget.' },
    ],
    insights: ['Good tracking habit.'],
    updated_at: '2026-12-26T00:00:00Z',
  },
  spending_analytics: {
    by_category: [{ category: 'Food', amount: '1200.00', pct: 40 }],
    monthly: [{ month: '2026-12', income: '8000.00', expenses: '4000.00' }],
    transaction_count: 12,
  },
  invest_learn: {
    virtual_balance: '10000.00',
    learning_progress_pct: 20,
    completed_lessons: 1,
    total_lessons: 8,
    quiz_average: 0,
    market_sample: { symbol: 'RELIANCE', change_pct: 1.2, is_sample: true, delayed: true, data_source: 'sample' },
  },
  notifications: [],
};

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function renderDashboard() {
  return render(
    <MemoryRouter>
      <LanguageProvider>
        <ToastProvider>
          <DashboardPage />
        </ToastProvider>
      </LanguageProvider>
    </MemoryRouter>,
  );
}

describe('DashboardPage', () => {
  beforeEach(() => {
    resetDemo.mockClear();
  });

  it('renders the money notebook with wallet, budget, remaining money and demo banner', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/dashboard')) return jsonResponse(dashboardFixture);
      if (url.endsWith('/api/ai/conversations')) return jsonResponse({ items: [] });
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderDashboard();

    expect(await screen.findByText('Your Money Notebook')).toBeInTheDocument();
    expect(screen.getByText('FICTIONAL SAMPLE STUDENT ACCOUNT')).toBeInTheDocument();
    expect(screen.getAllByText('₹6,000.00').length).toBeGreaterThan(0);
    expect(screen.getByText('₹4,500.00')).toBeInTheDocument();
    expect(screen.getByText('Pocket Strength')).toBeInTheDocument();
    expect(screen.getByText('Spending Analytics')).toBeInTheDocument();
    expect(screen.getByText('Invest & Learn')).toBeInTheDocument();
    expect(screen.getByText('Mayura AI Assistant')).toBeInTheDocument();
    expect(screen.getByText('Hostel dinner')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /reset demo data/i }));
    await waitFor(() => expect(resetDemo).toHaveBeenCalledTimes(1));
  });

  it('shows an error state with retry when dashboard fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ detail: 'Server error' }, 500)));
    renderDashboard();
    expect(await screen.findByText('Server error')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });
});
