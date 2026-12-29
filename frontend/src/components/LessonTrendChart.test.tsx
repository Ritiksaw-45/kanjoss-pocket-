import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { LessonTrendChart, normalizeTrendPoints, trendDirection } from './LessonTrendChart';

describe('LessonTrendChart', () => {
  it('normalizes numeric lesson series and date/close market series', () => {
    expect(normalizeTrendPoints([100, 105, 110])).toEqual([
      { date: 'Day 1', value: 100 },
      { date: 'Day 2', value: 105 },
      { date: 'Day 3', value: 110 },
    ]);
    expect(normalizeTrendPoints([{ date: '2026-01-01', close: '142.5' }, { close: 145 }])).toEqual([
      { date: '2026-01-01', value: 142.5 },
      { date: 'Day 2', value: 145 },
    ]);
    expect(normalizeTrendPoints([{ date: '2026-01-01', close: 'bad' }, 90])).toEqual([
      { date: 'Day 2', value: 90 },
    ]);
  });

  it('classifies uptrend, downtrend and sideways series', () => {
    expect(trendDirection([100, 110, 120]).label).toBe('Uptrend');
    expect(trendDirection([120, 110, 100]).label).toBe('Downtrend');
    expect(trendDirection([100, 101, 99, 100]).label).toBe('Sideways');
  });

  it('draws a real SVG line path for numeric lesson chart_points', () => {
    const { container, getByText } = render(
      <LessonTrendChart points={[100, 103, 102, 107, 110, 108, 114, 118, 116, 122]} />,
    );
    const line = container.querySelector('path.recharts-line-curve');
    expect(line).toBeTruthy();
    expect(line?.getAttribute('d')).toMatch(/^M/);
    expect(getByText(/Uptrend/)).toBeTruthy();
  });

  it('renders nothing when fewer than two valid points exist', () => {
    const { container } = render(<LessonTrendChart points={[]} />);
    expect(container.querySelector('svg')).toBeNull();
  });
});
