import { useMemo, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Download, Eye, Filter, Search } from 'lucide-react';
import { api } from '../services/api';
import { useAsync } from '../hooks/useAsync';
import { useToast } from '../contexts/ToastContext';
import { formatDateTime, formatINR } from '../utils/money';
import type { PaymentHistoryItem, PaymentReceipt } from '../types';
import { Card } from '../components/Card';
import { Button } from '../components/Button';
import { Input, Select } from '../components/FormFields';
import { Badge, EmptyState, ErrorState, LoadingSpinner } from '../components/Feedback';
import { Modal } from '../components/Modal';

function statusTone(status: string): 'success' | 'warning' | 'error' | 'neutral' | 'info' {
  const s = status.toLowerCase();
  if (s === 'completed' || s === 'accepted') return 'success';
  if (s === 'pending' || s === 'requested') return 'warning';
  if (s === 'failed' || s === 'cancelled' || s === 'expired' || s === 'rejected') return 'error';
  return 'neutral';
}

function downloadCsv(rows: PaymentHistoryItem[]) {
  const header = ['reference', 'direction', 'counterparty', 'amount', 'status', 'mode', 'description', 'created_at'];
  const escape = (v: unknown) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [header.join(',')].concat(
    rows.map((r) => [r.reference, r.direction, r.counterparty_name, r.amount, r.status, r.mode, r.description ?? '', r.created_at].map(escape).join(',')),
  );
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `kanjoos-payment-history-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function PaymentHistoryPage() {
  const { showToast } = useToast();
  const history = useAsync(() => api.getPaymentHistory(), []);
  const [q, setQ] = useState('');
  const [direction, setDirection] = useState<'all' | 'sent' | 'received'>('all');
  const [status, setStatus] = useState('all');
  const [mode, setMode] = useState('all');
  const [selected, setSelected] = useState<PaymentHistoryItem | null>(null);
  const [receipt, setReceipt] = useState<PaymentReceipt | null>(null);
  const [receiptLoading, setReceiptLoading] = useState(false);
  const [receiptError, setReceiptError] = useState<string | null>(null);

  const items = history.data?.items ?? [];

  const statusOptions = useMemo(() => {
    const uniq = Array.from(new Set(items.map((i) => i.status).filter(Boolean)));
    return [{ value: 'all', label: 'All statuses' }, ...uniq.map((s) => ({ value: s, label: s }))];
  }, [items]);
  const modeOptions = useMemo(() => {
    const uniq = Array.from(new Set(items.map((i) => i.mode).filter(Boolean)));
    return [{ value: 'all', label: 'All modes' }, ...uniq.map((m) => ({ value: m, label: m }))];
  }, [items]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return items.filter((i) => {
      if (direction !== 'all' && i.direction !== direction) return false;
      if (status !== 'all' && i.status !== status) return false;
      if (mode !== 'all' && i.mode !== mode) return false;
      if (!needle) return true;
      return [i.reference, i.counterparty_name, i.description ?? '', i.status, i.mode, i.amount]
        .some((v) => String(v).toLowerCase().includes(needle));
    });
  }, [items, q, direction, status, mode]);

  const openReceipt = async (item: PaymentHistoryItem) => {
    setSelected(item);
    setReceipt(null);
    setReceiptError(null);
    setReceiptLoading(true);
    try {
      const r = await api.getPaymentReceipt(item.id);
      setReceipt(r);
    } catch (err) {
      setReceiptError(err instanceof Error ? err.message : 'Could not load receipt.');
    } finally {
      setReceiptLoading(false);
    }
  };

  const exportCsv = () => {
    if (!filtered.length) {
      showToast('No rows to export.', 'info');
      return;
    }
    downloadCsv(filtered);
    showToast(`Exported ${filtered.length} row(s).`, 'success');
  };

  if (history.loading && !history.data) return <LoadingSpinner label="Loading payment history..." />;
  if (history.error && !history.data) return <ErrorState message={history.error} onRetry={history.reload} />;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink">Payment History</h1>
          <p className="mt-1 text-sm text-muted">Sent and received simulated payments, with receipts and export.</p>
        </div>
        <div className="flex items-center gap-2">
          <Badge tone="warning">SIMULATED</Badge>
          <Button variant="secondary" size="sm" leftIcon={<Download className="h-4 w-4" />} onClick={exportCsv} data-testid="export-history">
            Export CSV
          </Button>
        </div>
      </div>

      <Card title="Filters" icon={<Filter className="h-5 w-5" />}>
        <div className="grid gap-3 md:grid-cols-4">
          <div className="relative md:col-span-1">
            <Search className="pointer-events-none absolute left-3.5 top-9 h-4 w-4 text-muted" />
            <Input label="Search" placeholder="Reference, name, description..." value={q} onChange={(e) => setQ(e.target.value)} className="pl-10" />
          </div>
          <Select label="Direction" value={direction} onChange={(e) => setDirection(e.target.value as typeof direction)} options={[
            { value: 'all', label: 'Sent & received' },
            { value: 'sent', label: 'Sent' },
            { value: 'received', label: 'Received' },
          ]} />
          <Select label="Status" value={status} onChange={(e) => setStatus(e.target.value)} options={statusOptions} />
          <Select label="Mode" value={mode} onChange={(e) => setMode(e.target.value)} options={modeOptions} />
        </div>
      </Card>

      <Card title="Transactions" subtitle={`${filtered.length} of ${items.length} shown`}>
        {filtered.length === 0 ? (
          <EmptyState title="No payments found" description="Payments you send or receive will appear here." />
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="border-b border-white/[0.06] text-left text-[11px] uppercase tracking-wider text-muted">
                  <th className="px-3 py-2 font-medium">Direction</th>
                  <th className="px-3 py-2 font-medium">Counterparty</th>
                  <th className="px-3 py-2 font-medium">Amount</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium">Mode</th>
                  <th className="px-3 py-2 font-medium">Date</th>
                  <th className="px-3 py-2 font-medium">Reference</th>
                  <th className="px-3 py-2 font-medium"></th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((item) => (
                  <tr key={String(item.id)} className="border-b border-white/[0.04] hover:bg-white/[0.02]">
                    <td className="px-3 py-3">
                      <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${item.direction === 'received' ? 'text-success' : 'text-primary-soft'}`}>
                        {item.direction === 'received' ? <ArrowDownLeft className="h-3.5 w-3.5" /> : <ArrowUpRight className="h-3.5 w-3.5" />}
                        {item.direction}
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      <p className="font-medium text-ink">{item.counterparty_name}</p>
                      {item.description && <p className="text-[11px] text-muted">{item.description}</p>}
                    </td>
                    <td className={`px-3 py-3 font-semibold tabular ${item.direction === 'received' ? 'text-success' : 'text-ink'}`}>
                      {item.direction === 'received' ? '+' : '-'}{formatINR(item.amount)}
                    </td>
                    <td className="px-3 py-3"><Badge tone={statusTone(item.status)}>{item.status}</Badge></td>
                    <td className="px-3 py-3 text-xs text-muted">{item.mode}</td>
                    <td className="px-3 py-3 text-xs text-muted whitespace-nowrap">{formatDateTime(item.created_at)}</td>
                    <td className="px-3 py-3 font-mono text-[11px] text-muted">{item.reference}</td>
                    <td className="px-3 py-3">
                      <Button variant="ghost" size="sm" aria-label={`View receipt ${item.reference}`} onClick={() => void openReceipt(item)} data-testid={`receipt-${item.id}`}>
                        <Eye className="h-4 w-4" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal
        open={Boolean(selected)}
        onClose={() => { setSelected(null); setReceipt(null); setReceiptError(null); }}
        title="Payment receipt"
        subtitle={selected ? `Reference ${selected.reference}` : undefined}
      >
        {receiptLoading && <LoadingSpinner label="Loading receipt..." />}
        {receiptError && <ErrorState message={receiptError} onRetry={selected ? () => void openReceipt(selected) : undefined} />}
        {receipt && (
          <div className="space-y-4" data-testid="receipt-detail">
            <div className="flex items-center gap-2">
              <Badge tone={statusTone(String(receipt.status))}>{String(receipt.status)}</Badge>
              <Badge tone="warning">SIMULATED</Badge>
              {receipt.mode && <Badge tone="neutral">{String(receipt.mode)}</Badge>}
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
              <div><dt className="text-[11px] text-muted">Reference</dt><dd className="font-mono text-xs text-ink">{receipt.reference}</dd></div>
              <div><dt className="text-[11px] text-muted">Amount</dt><dd className="font-semibold tabular text-ink">{formatINR(receipt.amount)}</dd></div>
              <div><dt className="text-[11px] text-muted">Sender</dt><dd className="text-ink">{receipt.sender_name || '—'} {receipt.sender_phone_masked ? <span className="text-muted">({receipt.sender_phone_masked})</span> : null}</dd></div>
              <div><dt className="text-[11px] text-muted">Receiver</dt><dd className="text-ink">{receipt.receiver_name || '—'} {receipt.receiver_phone_masked ? <span className="text-muted">({receipt.receiver_phone_masked})</span> : null}</dd></div>
              <div><dt className="text-[11px] text-muted">Date / time</dt><dd className="text-ink">{formatDateTime(String(receipt.created_at || receipt.date_time || selected?.created_at || ''))}</dd></div>
              <div><dt className="text-[11px] text-muted">Description</dt><dd className="text-ink">{receipt.description || '—'}</dd></div>
              <div><dt className="text-[11px] text-muted">Sender balance after</dt><dd className="tabular text-ink">{receipt.sender_balance_after ? formatINR(receipt.sender_balance_after) : '—'}</dd></div>
              <div><dt className="text-[11px] text-muted">Receiver balance after</dt><dd className="tabular text-ink">{receipt.receiver_balance_after ? formatINR(receipt.receiver_balance_after) : '—'}</dd></div>
            </dl>
            {Array.isArray(receipt.linked_transaction_ids) && receipt.linked_transaction_ids.length > 0 && (
              <p className="text-[11px] text-muted">Linked transaction IDs: {receipt.linked_transaction_ids.join(', ')}</p>
            )}
          </div>
        )}
        {!receiptLoading && !receipt && !receiptError && selected && (
          <div className="text-sm text-muted" data-testid="receipt-fallback">
            <p>Receipt details were not returned by the server. Showing local record.</p>
            <dl className="mt-3 grid grid-cols-2 gap-3 text-xs">
              <div><dt className="text-muted">Reference</dt><dd className="text-ink font-mono">{selected.reference}</dd></div>
              <div><dt className="text-muted">Amount</dt><dd className="text-ink">{formatINR(selected.amount)}</dd></div>
              <div><dt className="text-muted">Counterparty</dt><dd className="text-ink">{selected.counterparty_name}</dd></div>
              <div><dt className="text-muted">Status</dt><dd className="text-ink">{selected.status}</dd></div>
            </dl>
          </div>
        )}
      </Modal>
    </div>
  );
}
