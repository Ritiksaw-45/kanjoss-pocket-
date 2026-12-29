interface ProgressBarProps {
  value: number;
  color?: string;
  height?: 'sm' | 'md' | 'lg';
  showLabel?: boolean;
  label?: string;
  ariaLabel?: string;
}

const HEIGHTS = { sm: 'h-1.5', md: 'h-2.5', lg: 'h-3.5' };

export function ProgressBar({
  value,
  color,
  height = 'md',
  showLabel = false,
  label,
  ariaLabel,
}: ProgressBarProps) {
  const clamped = Math.min(100, Math.max(0, Number.isFinite(value) ? value : 0));
  const barColor =
    color ?? (clamped >= 90 ? '#E11D48' : clamped >= 75 ? '#D97706' : '#0891B2');

  return (
    <div className="w-full">
      {(showLabel || label) && (
        <div className="mb-1.5 flex items-center justify-between text-xs">
          <span className="text-muted">{label ?? 'Progress'}</span>
          <span className="font-semibold tabular text-ink">{clamped.toFixed(1)}%</span>
        </div>
      )}
      <div
        role="progressbar"
        aria-valuenow={clamped}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={ariaLabel ?? label ?? 'Progress'}
        className={`w-full overflow-hidden rounded-full bg-white/[0.08] ${HEIGHTS[height]}`}
      >
        <div
          className="h-full rounded-full transition-all duration-500 ease-out"
          style={{ width: `${clamped}%`, backgroundColor: barColor }}
        />
      </div>
    </div>
  );
}
