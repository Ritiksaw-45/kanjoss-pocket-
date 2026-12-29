import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ReportsPage } from './ReportsPage';
import { ToastProvider } from '../contexts/ToastContext';

const jsonResponse = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

const monthly = {
  month: '2026-12',
  income: '1000.00',
  expenses: '450.00',
  net: '550.00',
  utilization_pct: 45,
  budget_limit: '1000.00',
  category_breakdown: [{ category: 'Food', amount: '450.00' }],
  insights: ['You spent most on Food.'],
  payment_summary: {},
};

// Intentionally includes technical ML fields in the API payload to verify they never leak into the UI.
const analytics = {
  spending_analytics: {},
  monthly_comparison: [],
  pocket_strength: {},
  clusters: {
    status: 'ready',
    sample_size: 16,
    clusters: [{
      id: 0,
      label: 'Smaller / frequent spending',
      count: 10,
      avg_amount: '45.00',
      dominant_recorded_category: 'Food',
      features: { avg_amount: 45, share_pct: 62.5 },
    }],
    points: [{ amount: '45.00', gap_days: 1, cluster: 0, description: 'Tea', date: '2026-12-01' }],
    silhouette_score: 0.42,
    model_version: 'spending-model-v2',
    stale: true,
    explanation: 'Persisted spending-model-v2 assigned 16 expenses (silhouette = 0.42).',
    limitations: 'Mathematical clusters are NOT verified categories.',
  },
  trend: {
    status: 'ready',
    points: [{ date: '2026-12-01', spent: '45.00', best_fit: '46.00' }],
    slope: 1.25,
    direction: 'increasing',
    r2: 0.61,
    adjusted_r2: 0.55,
    model_version: 'spending-model-v2',
    explanation: 'OLS best-fit trend has R² = 0.61.',
    limitations: 'The trend is NOT a forecast.',
  },
  savings_progress: {},
};

describe('ReportsPage (Part 3: no user-facing ML technical details)', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/reports/monthly')) return jsonResponse(monthly);
      if (url.includes('/api/dashboard/analytics')) return jsonResponse(analytics);
      return new Response('{}', { status: 404 });
    }));
  });

  it('shows plain-language insights without ML names, accuracy, metrics or feature importance', async () => {
    render(
      <MemoryRouter>
        <ToastProvider>
          <ReportsPage />
        </ToastProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Spending patterns')).toBeInTheDocument();
    expect(screen.getByText('Daily spending direction')).toBeInTheDocument();
    expect(screen.getByText('Smaller / frequent spending')).toBeInTheDocument();
    expect(screen.getByText('Trending upward')).toBeInTheDocument();
    expect(screen.getByText('Your recorded daily spending has been edging up lately.')).toBeInTheDocument();
    expect(screen.getByText(/not a forecast/)).toBeInTheDocument();

    const text = document.body.textContent ?? '';
    for (const forbidden of [
      'ML', 'Silhouette', '0.42', 'R²', 'Slope', 'Adjusted', 'spending-model-v2',
      'Limitations:', 'NOT verified categories', 'sample', 'Train model', 'Remove model', 'retrain',
    ]) {
      expect(text.toLowerCase()).not.toContain(forbidden.toLowerCase());
    }
  });
});
