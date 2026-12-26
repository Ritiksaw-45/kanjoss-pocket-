import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import { CHART_PALETTE, colorForCategory } from '../utils/constants';
import { formatINR } from '../utils/money';

const AXIS = { fill: '#A5AEC5', fontSize: 11 };
const GRID = '#A5AEC520';

export interface DonutDatum {
  name: string;
  value: number;
}

export function DonutChart({
  data,
  centerLabel,
  centerValue,
  height = 230,
  money = true,
}: {
  data: DonutDatum[];
  centerLabel?: string;
  centerValue?: string;
  height?: number;
  money?: boolean;
}) {
  if (data.length === 0) return null;
  return (
    <div className="relative" style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie
            data={data}
            dataKey="value"
            nameKey="name"
            innerRadius="58%"
            outerRadius="82%"
            paddingAngle={2}
            stroke="none"
          >
            {data.map((entry, index) => (
              <Cell key={`${entry.name}-${index}`} fill={colorForCategory(entry.name, index)} />
            ))}
          </Pie>
          <Tooltip
            formatter={(value: number | string) =>
              money ? formatINR(Number(value)) : String(value)
            }
            contentStyle={{ background: '#191F38', border: '1px solid rgba(255,255,255,0.12)', borderRadius: 10 }}
          />
        </PieChart>
      </ResponsiveContainer>
      {centerValue && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="text-[11px] text-muted">{centerLabel}</span>
          <span className="mt-0.5 text-lg font-bold tabular text-ink">{centerValue}</span>
        </div>
      )}
    </div>
  );
}

export function CategoryDonutWithLegend({
  data,
  total,
  centerLabel = 'Total spent',
}: {
  data: DonutDatum[];
  total?: string;
  centerLabel?: string;
}) {
  return (
    <div className="grid items-center gap-4 sm:grid-cols-[1fr_1fr]">
      <DonutChart data={data} centerLabel={centerLabel} centerValue={total} />
      <ul className="space-y-2.5">
        {data.map((item, index) => {
          const pct = data.reduce((acc, d) => acc + d.value, 0)
            ? (item.value / data.reduce((acc, d) => acc + d.value, 0)) * 100
            : 0;
          return (
            <li key={item.name} className="flex items-center justify-between gap-2 text-xs">
              <span className="flex items-center gap-2 truncate text-muted">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: colorForCategory(item.name, index) }}
                />
                <span className="truncate">{item.name}</span>
              </span>
              <span className="shrink-0 font-medium tabular text-ink">
                {formatINR(item.value)} <span className="ml-1 text-muted">({pct.toFixed(0)}%)</span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function MonthlyBarChart({
  data,
  height = 250,
}: {
  data: Array<{ month: string; income: string | number; expenses: string | number }>;
  height?: number;
}) {
  if (data.length === 0) return null;
  const chartData = data.map((d) => ({
    month: d.month.slice(5),
    Income: Number(d.income),
    Expenses: Number(d.expenses),
  }));
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={chartData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }} barGap={4}>
          <CartesianGrid strokeDasharray="3 3" stroke={GRID} vertical={false} />
          <XAxis dataKey="month" tick={AXIS} axisLine={false} tickLine={false} />
          <YAxis tick={AXIS} axisLine={false} tickLine={false} tickFormatter={(v: number) => `₹${v >= 1000 ? `${(v / 1000).toFixed(0)}k` : v}`} />
          <Tooltip
            formatter={(value: number | string, name: string) => [formatINR(Number(value)), name]}
            contentStyle={{ background: '#191F38', border: '1px solid rgba(255,255,255,0.12)', borderRadius: 10 }}
          />
          <Legend wrapperStyle={{ fontSize: 12, color: '#A5AEC5' }} />
          <Bar dataKey="Income" fill="#20B879" radius={[5, 5, 0, 0]} maxBarSize={24} />
          <Bar dataKey="Expenses" fill="#FF8737" radius={[5, 5, 0, 0]} maxBarSize={24} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function SimpleLineChart({
  data,
  dataKey = 'value',
  xKey = 'date',
  height = 230,
  color = '#FF8737',
  label = 'Value',
  money = false,
  referenceLine,
}: {
  data: Array<Record<string, unknown>>;
  dataKey?: string;
  xKey?: string;
  height?: number;
  color?: string;
  label?: string;
  money?: boolean;
  referenceLine?: number;
}) {
  if (data.length === 0) return null;
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 10, left: -10, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke={GRID} vertical={false} />
          <XAxis
            dataKey={xKey}
            tick={AXIS}
            axisLine={false}
            tickLine={false}
            minTickGap={24}
            tickFormatter={(v: string) => (v?.length > 10 ? v.slice(5, 10) : v)}
          />
          <YAxis
            tick={AXIS}
            axisLine={false}
            tickLine={false}
            width={56}
            tickFormatter={(v: number) =>
              money ? `₹${v >= 1000 ? `${(v / 1000).toFixed(0)}k` : v}` : String(v)
            }
          />
          <Tooltip
            formatter={(value: number | string) =>
              money ? [formatINR(Number(value)), label] : [String(value), label]
            }
            contentStyle={{ background: '#191F38', border: '1px solid rgba(255,255,255,0.12)', borderRadius: 10 }}
          />
          {referenceLine !== undefined && (
            <ReferenceLine y={referenceLine} stroke="#A5AEC5" strokeDasharray="4 4" />
          )}
          <Line
            type="monotone"
            dataKey={dataKey}
            name={label}
            stroke={color}
            strokeWidth={2.5}
            dot={data.length <= 14 ? { r: 3, fill: color } : false}
            activeDot={{ r: 5 }}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function OHLCChart({
  points,
  height = 300,
}: {
  points: Array<{ date: string; high: number; low: number; close: number }>;
  height?: number;
}) {
  if (points.length === 0) return null;
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={points} margin={{ top: 8, right: 10, left: -8, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke={GRID} vertical={false} />
          <XAxis dataKey="date" tick={AXIS} axisLine={false} tickLine={false} minTickGap={28} tickFormatter={(v: string) => (v?.length > 10 ? v.slice(5, 10) : v)} />
          <YAxis tick={AXIS} axisLine={false} tickLine={false} width={58} tickFormatter={(v: number) => `₹${v}`} />
          <Tooltip
            contentStyle={{ background: '#191F38', border: '1px solid rgba(255,255,255,0.12)', borderRadius: 10 }}
            formatter={(value: number | string, name: string) => [formatINR(Number(value)), name]}
          />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Line type="monotone" dataKey="high" name="High" stroke="#20B879" strokeWidth={1.5} dot={false} isAnimationActive={false} />
          <Line type="monotone" dataKey="low" name="Low" stroke="#E76C6C" strokeWidth={1.5} dot={false} isAnimationActive={false} />
          <Line type="monotone" dataKey="close" name="Close" stroke="#FF8737" strokeWidth={2.5} dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function TrendScatterChart({
  points,
  height = 260,
}: {
  points: Array<{ date: string; spent: string | number; best_fit?: string | number }>;
  height?: number;
}) {
  if (points.length === 0) return null;
  const data = points.map((p, index) => ({ x: index + 1, y: Number(p.spent), date: p.date }));
  // Use the persisted OLS best-fit computed over actual calendar days. A slope alone
  // cannot reconstruct the intercept from irregularly spaced dates, so never fake a line.
  const hasBestFit = points.every((p) => p.best_fit !== undefined && p.best_fit !== null);
  const line = hasBestFit
    ? points.map((p, index) => ({ x: index + 1, y: Number(p.best_fit) }))
    : [];
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <ScatterChart margin={{ top: 10, right: 12, left: -8, bottom: 4 }}>
          <CartesianGrid strokeDasharray="3 3" stroke={GRID} />
          <XAxis type="number" dataKey="x" name="Day" tick={AXIS} axisLine={false} tickLine={false} />
          <YAxis type="number" dataKey="y" name="Spent" tick={AXIS} axisLine={false} tickLine={false} width={56} tickFormatter={(v: number) => `₹${v}`} />
          <ZAxis range={[45, 45]} />
          <Tooltip
            cursor={{ strokeDasharray: '3 3' }}
            formatter={(value: number | string, name: string) =>
              name === 'Spent' ? [formatINR(Number(value)), name] : [String(value), name]
            }
            contentStyle={{ background: '#191F38', border: '1px solid rgba(255,255,255,0.12)', borderRadius: 10 }}
          />
          <Scatter name="Spent" data={data} fill="#FFAA63" />
          {line.length === 2 && (
            <ReferenceLine
              segment={[{ x: line[0].x, y: line[0].y }, { x: line[1].x, y: line[1].y }]}
              stroke="#FF8737"
              strokeWidth={2.5}
              ifOverflow="extendDomain"
            />
          )}
        </ScatterChart>
      </ResponsiveContainer>
    </div>
  );
}

export function ClusterScatterChart({
  points,
  height = 260,
}: {
  points: Array<{ amount: string | number; gap_days: number | null; cluster: number | string; description: string }>;
  height?: number;
}) {
  const plotted = points.filter((p) => p.gap_days !== null && p.gap_days !== undefined);
  if (plotted.length === 0) return null;
  const groups = Array.from(new Set(plotted.map((p) => String(p.cluster))));
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <ScatterChart margin={{ top: 10, right: 12, left: -8, bottom: 4 }}>
          <CartesianGrid strokeDasharray="3 3" stroke={GRID} />
          <XAxis type="number" dataKey="gap_days" name="Days since previous" tick={AXIS} axisLine={false} tickLine={false} />
          <YAxis type="number" dataKey="amount" name="Amount" tick={AXIS} axisLine={false} tickLine={false} width={56} tickFormatter={(v: number) => `₹${v}`} />
          <ZAxis range={[50, 50]} />
          <Tooltip
            cursor={{ strokeDasharray: '3 3' }}
            formatter={(value: number | string, name: string) =>
              name === 'Amount' ? [formatINR(Number(value)), name] : [String(value), name]
            }
            contentStyle={{ background: '#191F38', border: '1px solid rgba(255,255,255,0.12)', borderRadius: 10 }}
          />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          {groups.map((group, index) => (
            <Scatter
              key={group}
              name={group}
              data={plotted.filter((p) => String(p.cluster) === group).map((p) => ({ ...p, amount: Number(p.amount) }))}
              fill={CHART_PALETTE[index % CHART_PALETTE.length]}
            />
          ))}
        </ScatterChart>
      </ResponsiveContainer>
    </div>
  );
}
