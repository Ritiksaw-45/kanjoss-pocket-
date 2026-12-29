import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';
import { SimpleLineChart } from './Charts';
import { Badge } from './Feedback';

export type TrendPoint = number | { date?: string; close?: number | string };

export interface NormalizedTrendPoint {
  date: string;
  value: number;
}

/**
 * Backend lesson charts are plain numeric close series, while market charts use
 * {date, close} objects. Normalize both shapes so learning trends are always drawn.
 */
export function normalizeTrendPoints(points: TrendPoint[] | undefined | null): NormalizedTrendPoint[] {
  return (points ?? [])
    .map((point, index) => {
      if (typeof point === 'number') return { date: `Day ${index + 1}`, value: point };
      return { date: point.date || `Day ${index + 1}`, value: Number(point.close) };
    })
    .filter((p): p is NormalizedTrendPoint => Number.isFinite(p.value));
}

export function trendDirection(values: number[]): {
  label: string;
  changePct: number;
  tone: 'success' | 'error' | 'neutral';
  color: string;
} {
  const first = values[0];
  const last = values[values.length - 1];
  const changePct = first ? ((last - first) / first) * 100 : 0;
  if (changePct >= 2) return { label: 'Uptrend', changePct, tone: 'success', color: '#0D9488' };
  if (changePct <= -2) return { label: 'Downtrend', changePct, tone: 'error', color: '#E11D48' };
  return { label: 'Sideways', changePct, tone: 'neutral', color: '#0891B2' };
}

export function LessonTrendChart({
  points,
  label = 'Illustrative close',
  height = 220,
  money = true,
  title = 'Historical example trend',
}: {
  points: TrendPoint[] | undefined | null;
  label?: string;
  height?: number;
  money?: boolean;
  title?: string;
}) {
  const data = normalizeTrendPoints(points);
  if (data.length < 2) return null;

  const direction = trendDirection(data.map((p) => p.value));
  const Icon = direction.tone === 'success' ? ArrowUpRight : direction.tone === 'error' ? ArrowDownRight : Minus;
  const sign = direction.changePct > 0 ? '+' : '';

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] font-medium text-muted">{title}</p>
        <Badge tone={direction.tone}>
          <Icon className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
          {direction.label} ({sign}{direction.changePct.toFixed(1)}%)
        </Badge>
      </div>
      <SimpleLineChart
        data={data}
        label={label}
        money={money}
        height={height}
        color={direction.color}
        referenceLine={data[0].value}
      />
      <p className="mt-1 text-[10px] text-muted">
        Illustrative historical series for learning — not a live quote or a prediction of future prices.
      </p>
    </div>
  );
}
