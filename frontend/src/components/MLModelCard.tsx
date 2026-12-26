import { useState } from 'react';
import { BrainCircuit, RefreshCw, Trash2 } from 'lucide-react';
import { api } from '../services/api';
import { useToast } from '../contexts/ToastContext';
import { useAsync } from '../hooks/useAsync';
import type { MLModelInfo } from '../types';
import { errorMessage, percent } from '../utils/money';
import { Badge, ErrorState } from './Feedback';
import { Card } from './Card';
import { Button } from './Button';

export function MLModelCard({ onChanged }: { onChanged: () => void }) {
  const { showToast } = useToast();
  const [busy, setBusy] = useState<'train' | 'delete' | null>(null);
  const info = useAsync<MLModelInfo>(() => api.getMLModel(), []);
  const m = info.data;

  const train = async () => {
    setBusy('train');
    try {
      const result = await api.trainMLModel();
      showToast(
        result.status === 'ready'
          ? `Personal spending model trained on ${result.sample_size} expenses.`
          : result.explanation || 'Not enough expenses to train yet.',
        result.status === 'ready' ? 'success' : 'info',
      );
      await info.reload();
      onChanged();
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    setBusy('delete');
    try {
      await api.deleteMLModel();
      showToast('Personal spending model removed.', 'success');
      await info.reload();
      onChanged();
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      setBusy(null);
    }
  };

  const metrics = m?.metrics ?? {};

  return (
    <Card
      title="Personal Spending Model"
      subtitle="Trained only on this account's recorded expenses · Descriptive, not a forecast"
      icon={<BrainCircuit className="h-5 w-5" />}
      action={
        <div className="flex flex-wrap items-center gap-2">
          {m?.stale ? <Badge tone="warning">Stale · needs retraining</Badge> :
            m?.status === 'ready' ? <Badge tone="success">Ready</Badge> : <Badge tone="neutral">Not trained</Badge>}
          {m?.model_version && <Badge tone="neutral">{m.model_version}</Badge>}
        </div>
      }
    >
      {info.error && !m ? <ErrorState message={info.error} onRetry={info.reload} /> : m && (
        <div className="space-y-4">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl bg-surface/70 p-3">
              <p className="text-[11px] text-muted">Training samples</p>
              <p className="mt-0.5 text-lg font-bold tabular text-ink">{m.sample_size}</p>
            </div>
            <div className="rounded-xl bg-surface/70 p-3">
              <p className="text-[11px] text-muted">Clusters · silhouette</p>
              <p className="mt-0.5 text-lg font-bold tabular text-ink">
                {metrics.clusters_selected ?? '—'}
                {metrics.silhouette_score !== undefined && (
                  <span className="ml-1.5 text-xs font-medium text-muted">({metrics.silhouette_score.toFixed(2)})</span>
                )}
              </p>
            </div>
            <div className="rounded-xl bg-surface/70 p-3">
              <p className="text-[11px] text-muted">Trend R² · adjusted</p>
              <p className="mt-0.5 text-lg font-bold tabular text-ink">
                {metrics.trend_r2 !== undefined && metrics.trend_r2 !== null ? metrics.trend_r2.toFixed(2) : '—'}
                {metrics.trend_adjusted_r2 !== undefined && metrics.trend_adjusted_r2 !== null && (
                  <span className="ml-1.5 text-xs font-medium text-muted">({metrics.trend_adjusted_r2.toFixed(2)})</span>
                )}
              </p>
            </div>
            <div className="rounded-xl bg-surface/70 p-3">
              <p className="text-[11px] text-muted">Category suggestion accuracy</p>
              <p className="mt-0.5 text-lg font-bold tabular text-ink">
                {metrics.category_accuracy !== undefined && metrics.category_accuracy !== null
                  ? percent(metrics.category_accuracy * 100, 1)
                  : '—'}
              </p>
              <p className="text-[10px] text-muted">
                {m.category_model?.available
                  ? `${m.category_model.cv_folds}-fold cross-validation`
                  : m.category_model?.reason}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-medium text-muted">Features:</span>
            {m.features_used.map((f) => <Badge key={f} tone="neutral">{f}</Badge>)}
            {m.trained_at && <span className="text-[11px] text-muted">Trained {m.trained_at.slice(0, 16).replace('T', ' ')} UTC</span>}
          </div>

          {m.stale && (
            <p className="rounded-lg bg-warning/10 px-3 py-2 text-[11px] leading-relaxed text-warning">
              Your expenses changed since the last training run. Existing clusters and trend metrics remain visible
              for comparison; retrain to update them.
            </p>
          )}
          <p className="rounded-lg bg-warning/10 px-3 py-2 text-[11px] leading-relaxed text-warning">
            Limitations: {m.limitations}
          </p>

          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              loading={busy === 'train'}
              leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
              onClick={() => void train()}
            >
              {m.status === 'ready' ? 'Retrain model' : 'Train model'}
            </Button>
            {m.status === 'ready' && (
              <Button
                size="sm"
                variant="ghost"
                loading={busy === 'delete'}
                leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                onClick={() => void remove()}
              >
                Remove model
              </Button>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}
