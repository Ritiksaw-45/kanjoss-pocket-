import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDownLeft, CheckCircle2, Copy, QrCode, RefreshCw, Send } from 'lucide-react';
import { api } from '../services/api';
import { useAsync } from '../hooks/useAsync';
import { useToast } from '../contexts/ToastContext';
import { formatDateTime, formatINR } from '../utils/money';
import type { PaymentHistoryItem, PaymentRequestListItem } from '../types';
import { Card } from '../components/Card';
import { Button } from '../components/Button';
import { Input } from '../components/FormFields';
import { Badge, EmptyState, ErrorState, LoadingSpinner } from '../components/Feedback';

export function ReceiveMoneyPage() {
  const { showToast } = useToast();
  const profile = useAsync(() => api.getPaymentProfile(), []);
  const qr = useAsync(() => api.getMyQR(), []);
  const history = useAsync(() => api.getPaymentHistory(), []);
  const requests = useAsync(() => api.getPaymentRequests('pending'), []);
  const [requestId, setRequestId] = useState('');
  const [acceptingId, setAcceptingId] = useState<string | null>(null);

  const pendingIncoming = (requests.data?.items ?? []).filter((r) => r.direction === 'incoming');

  const incoming = useMemo(() => {
    return (history.data?.items ?? []).filter((i) => i.direction === 'received' || (i.status || '').toLowerCase() === 'requested');
  }, [history.data]);

  const copyIdentity = async () => {
    const text = profile.data?.payment_identity;
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      showToast('Payment identity copied.', 'success');
    } catch {
      showToast('Could not copy.', 'error');
    }
  };

  const acceptRequest = async (rawId: string) => {
    const id = rawId.trim();
    if (!id) {
      showToast('Enter a request/payment ID to accept.', 'error');
      return;
    }
    setAcceptingId(id);
    try {
      await api.acceptPaymentRequest(id);
      showToast('Payment request accepted (simulated).', 'success');
      setRequestId('');
      history.reload();
      requests.reload();
      profile.reload();
      qr.reload();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not accept request.', 'error');
    } finally {
      setAcceptingId(null);
    }
  };

  const loading = (profile.loading && !profile.data) || (qr.loading && !qr.data);
  if (loading) return <LoadingSpinner label="Loading receive options..." />;
  if (profile.error && !profile.data && qr.error && !qr.data) {
    return <ErrorState message={profile.error || qr.error || 'Could not load.'} onRetry={() => { profile.reload(); qr.reload(); history.reload(); }} />;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink">Receive Money</h1>
          <p className="mt-1 text-sm text-muted">Share your QR or payment identity. Accept incoming simulated requests.</p>
        </div>
        <Badge tone="warning">SIMULATED</Badge>
      </div>

      <div className="grid gap-5 lg:grid-cols-[380px_1fr]">
        <Card title="Your receive identity" subtitle="Share with another Kanjoos user" icon={<QrCode className="h-5 w-5" />}>
          <div className="space-y-4">
            {qr.data?.qr_data_url ? (
              <div className="flex justify-center rounded-2xl border border-white/10 bg-white p-3">
                <img src={qr.data.qr_data_url} alt="Your receive QR code" className="h-52 w-52 rounded-lg object-contain" />
              </div>
            ) : (
              <EmptyState title="No QR yet" description="Generate your QR so others can scan and pay you." />
            )}
            <dl className="space-y-2 text-xs">
              <div className="flex justify-between gap-3"><dt className="text-muted">Payment identity</dt><dd className="font-medium text-ink break-all text-right">{profile.data?.payment_identity || '—'}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-muted">Virtual balance</dt><dd className="font-semibold tabular text-success">{formatINR(profile.data?.virtual_balance ?? qr.data?.profile_balance ?? '0.00')}</dd></div>
            </dl>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" leftIcon={<Copy className="h-4 w-4" />} onClick={() => void copyIdentity()} disabled={!profile.data?.payment_identity}>Copy identity</Button>
              <Link to="/my-qr"><Button variant="outline" size="sm" leftIcon={<QrCode className="h-4 w-4" />}>Open My QR</Button></Link>
              <Button variant="ghost" size="sm" leftIcon={<RefreshCw className="h-4 w-4" />} onClick={() => { profile.reload(); qr.reload(); history.reload(); requests.reload(); }}>Refresh</Button>
            </div>
          </div>
        </Card>

        <div className="space-y-5">
          <Card title="Pending payment requests" subtitle="Incoming simulated requests waiting for your approval" icon={<CheckCircle2 className="h-5 w-5" />}>
            {requests.loading && !requests.data ? <LoadingSpinner label="Loading requests..." /> : null}
            {requests.error && !requests.data ? <ErrorState message={requests.error} onRetry={requests.reload} /> : null}
            {!requests.loading && pendingIncoming.length === 0 ? (
              <p className="text-sm text-muted">No pending incoming requests.</p>
            ) : (
              <ul className="space-y-3">
                {pendingIncoming.map((item: PaymentRequestListItem) => (
                  <li key={String(item.id)} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-surface/40 px-3 py-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-ink">{item.counterparty_name || `Requester #${item.requester_id}`}</p>
                      <p className="text-[11px] text-muted">Request #{item.id} · {formatDateTime(item.created_at)}</p>
                      {item.description && <p className="text-[11px] text-muted truncate">{item.description}</p>}
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-sm font-semibold tabular text-success">{formatINR(item.amount)}</span>
                      <Button size="sm" onClick={() => void acceptRequest(String(item.id))} loading={acceptingId === String(item.id)}>
                        Accept
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-4 border-t border-white/[0.06] pt-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <div className="flex-1">
                  <Input label="Or enter a request ID" placeholder="Enter payment request id" value={requestId} onChange={(e) => setRequestId(e.target.value)} data-testid="accept-request-id" />
                </div>
                <Button onClick={() => void acceptRequest(requestId)} loading={acceptingId === requestId.trim()} leftIcon={<Send className="h-4 w-4" />} data-testid="accept-request-btn">
                  Accept request
                </Button>
              </div>
              <p className="mt-3 text-[11px] text-muted">Accepting uses the simulated payment confirm flow. You'll see the result in history.</p>
            </div>
          </Card>

          <Card title="Incoming & received payments" subtitle="Recent received/requested items" icon={<ArrowDownLeft className="h-5 w-5" />}
            action={<Link to="/payment-history" className="text-xs font-medium text-primary hover:underline">Full history →</Link>}>
            {history.loading && !history.data ? <LoadingSpinner label="Loading..." /> : null}
            {history.error && !history.data ? <ErrorState message={history.error} onRetry={history.reload} /> : null}
            {!history.loading && incoming.length === 0 ? (
              <EmptyState title="No incoming payments yet" description="When someone pays your QR or you receive a request, it will show here." />
            ) : (
              <ul className="space-y-3">
                {incoming.slice(0, 8).map((item: PaymentHistoryItem) => (
                  <li key={String(item.id)} className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-surface/40 px-3 py-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-ink">{item.counterparty_name || 'Payment'}</p>
                      <p className="text-[11px] text-muted">{item.reference} · {formatDateTime(item.created_at)}</p>
                      {item.description && <p className="text-[11px] text-muted truncate">{item.description}</p>}
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-sm font-semibold tabular text-success">+{formatINR(item.amount)}</p>
                      <Badge tone={item.status === 'completed' ? 'success' : item.status === 'requested' ? 'warning' : 'neutral'}>{item.status}</Badge>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
