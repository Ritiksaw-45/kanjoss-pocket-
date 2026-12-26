import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MLModelCard } from './MLModelCard';
import { ToastProvider } from '../contexts/ToastContext';
import type { MLModelInfo } from '../types';

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const notTrained: MLModelInfo = {
  status: 'not_trained',
  model_version: 'spending-model-v2',
  trained_at: null,
  training_hash: null,
  sample_size: 0,
  minimum_required: 12,
  stale: false,
  needs_retraining: false,
  metrics: {},
  category_model: { available: false, reason: 'Need at least 8 described expenses across 2+ categories with 2+ samples each.' },
  features_used: ['log_amount', 'day_of_week_sin', 'day_of_week_cos', 'gap_days', 'is_weekend'],
  limitations: 'No model trained yet. Call POST /api/ml/train once enough expenses are recorded.',
};

const ready: MLModelInfo = {
  ...notTrained,
  status: 'ready',
  sample_size: 16,
  trained_at: '2026-12-26T01:00:00Z',
  training_hash: 'abc123',
  metrics: {
    clusters_selected: 3,
    silhouette_score: 0.42,
    trend_r2: 0.61,
    trend_adjusted_r2: 0.55,
    category_model_available: true,
    category_accuracy: 0.75,
  },
  category_model: { available: true, cv_folds: 3, cross_val_accuracy: 0.75, classes: ['Food', 'Travel'], limitations: 'Suggestion aid only.' },
  limitations: 'These are mathematical clusters of amount, weekday and spacing, NOT verified categories. The trend is NOT a forecast.',
};

function renderCard(onChanged = vi.fn()) {
  return render(
    <ToastProvider>
      <MLModelCard onChanged={onChanged} />
    </ToastProvider>,
  );
}

describe('MLModelCard', () => {
  beforeEach(() => vi.unstubAllGlobals());

  it('trains, shows metrics and limitations, then removes the model', async () => {
    const onChanged = vi.fn();
    let state = notTrained;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/ml/model') && (!init?.method || init.method === 'GET')) return jsonResponse(state);
      if (url.endsWith('/api/ml/train')) {
        state = ready;
        return jsonResponse(ready);
      }
      if (url.endsWith('/api/ml/model') && init?.method === 'DELETE') {
        state = notTrained;
        return jsonResponse({ ok: true, removed: true });
      }
      return jsonResponse({ detail: 'Unexpected path' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    renderCard(onChanged);

    expect(await screen.findByText('Not trained')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /train model/i }));
    expect(await screen.findByText('Ready')).toBeInTheDocument();
    expect(screen.getByText(/NOT a forecast/)).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText(/75.0%/)).toBeInTheDocument();
    expect(onChanged).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole('button', { name: /remove model/i }));
    await waitFor(() => expect(screen.getByText('Not trained')).toBeInTheDocument());
    expect(onChanged).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/api/ml/train'), expect.objectContaining({ method: 'POST' }));
  });

  it('shows a stale badge and retrain action when the model is out of date', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) =>
      jsonResponse(String(input).endsWith('/api/ml/model') ? { ...ready, stale: true, needs_retraining: true } : {}),
    ));
    renderCard();
    expect(await screen.findByText(/Stale · needs retraining/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /retrain model/i })).toBeInTheDocument();
    expect(screen.getByText(/expenses changed since the last training run/i)).toBeInTheDocument();
  });
});
