import { useCallback, useMemo, useState } from 'react';
import { Copy, Download, QrCode, RefreshCw, Share2, ShieldAlert } from 'lucide-react';
import { api } from '../services/api';
import { useAsync } from '../hooks/useAsync';
import { useToast } from '../contexts/ToastContext';
import { formatDateTime, formatINR } from '../utils/money';
import { Card } from '../components/Card';
import { Button } from '../components/Button';
import { Badge, EmptyState, ErrorState, LoadingSpinner } from '../components/Feedback';

function downloadDataUrl(dataUrl: string, filename: string) {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export function MyQRPage() {
  const { showToast } = useToast();
  const qr = useAsync(() => api.getMyQR(), []);
  const [busy, setBusy] = useState<'regenerate' | 'revoke' | null>(null);

  const payload = qr.data;

  const handleCopy = useCallback(async () => {
    if (!payload?.payload) return;
    try {
      await navigator.clipboard.writeText(payload.payload);
      showToast('QR payload copied.', 'success');
    } catch {
      showToast('Could not copy to clipboard.', 'error');
    }
  }, [payload?.payload, showToast]);

  const handleDownload = useCallback(() => {
    if (!payload?.qr_data_url) return;
    downloadDataUrl(payload.qr_data_url, `kanjoos-my-qr-${Date.now()}.png`);
    showToast('QR image downloaded.', 'success');
  }, [payload?.qr_data_url, showToast]);

  const handleShare = useCallback(async () => {
    if (!payload) return;
    const text = `Pay me on Kanjoos (simulated): ${payload.payload}`;
    try {
      if (navigator.share) {
        // Share text; sharing the data URL file is not universally supported.
        await navigator.share({ title: 'My Kanjoos QR', text });
        showToast('Share sheet opened.', 'success');
        return;
      }
    } catch (err) {
      // user cancelled or not supported - fall back to clipboard
      if ((err as { name?: string })?.name === 'AbortError') return;
    }
    try {
      await navigator.clipboard.writeText(text);
      showToast('Share not available here; payload copied to clipboard.', 'info');
    } catch {
      showToast('Could not share or copy.', 'error');
    }
  }, [payload, showToast]);

  const handleRegenerate = async () => {
    setBusy('regenerate');
    try {
      await api.generateMyQR();
      showToast('QR regenerated. Previous token is no longer valid.', 'success');
      qr.reload();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not regenerate QR.', 'error');
    } finally {
      setBusy(null);
    }
  };

  const handleRevoke = async () => {
    if (!window.confirm('Revoke your current QR token? Scanning it will fail until you regenerate.')) return;
    setBusy('revoke');
    try {
      await api.revokeMyQR();
      showToast('QR token revoked.', 'success');
      qr.reload();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not revoke QR.', 'error');
    } finally {
      setBusy(null);
    }
  };

  const expired = useMemo(() => {
    if (!payload?.expires_at) return false;
    const t = Date.parse(payload.expires_at);
    return Number.isFinite(t) && t < Date.now();
  }, [payload?.expires_at]);

  if (qr.loading && !qr.data) return <LoadingSpinner label="Loading your QR..." />;
  if (qr.error && !qr.data) return <ErrorState message={qr.error} onRetry={qr.reload} />;
  if (!payload) return <EmptyState title="No QR available" description="Generate a QR to receive simulated payments." action={<Button onClick={handleRegenerate}>Generate QR</Button>} />;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink">My QR</h1>
          <p className="mt-1 text-sm text-muted">Show this QR to receive simulated money from another Kanjoos account.</p>
        </div>
        <div className="flex items-center gap-2">
          <Badge tone={payload.is_simulated ? 'warning' : 'neutral'}>{payload.is_simulated ? 'SIMULATED' : 'LIVE'}</Badge>
          {expired && <Badge tone="error">EXPIRED</Badge>}
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[420px_1fr]">
        <Card title="Receive with QR" subtitle="Signed, versioned, expiring token" icon={<QrCode className="h-5 w-5" />}>
          <div className="flex flex-col items-center gap-4">
            <div className="rounded-2xl border border-white/10 bg-white p-3">
              {payload.qr_data_url ? (
                <img
                  src={payload.qr_data_url}
                  alt="Your Kanjoos payment QR code"
                  className="h-64 w-64 rounded-lg object-contain"
                  data-testid="my-qr-image"
                />
              ) : (
                <div className="flex h-64 w-64 items-center justify-center text-sm text-gray-500">QR image unavailable</div>
              )}
            </div>
            <div className="w-full space-y-2 text-xs">
              <div className="flex justify-between gap-3"><span className="text-muted">Token version</span><span className="font-medium text-ink">v{payload.version}</span></div>
              <div className="flex justify-between gap-3"><span className="text-muted">Expires</span><span className="font-medium text-ink">{formatDateTime(payload.expires_at)}</span></div>
              <div className="flex justify-between gap-3"><span className="text-muted">Virtual balance</span><span className="font-semibold tabular text-success">{formatINR(payload.profile_balance)}</span></div>
            </div>
            <div className="grid w-full grid-cols-2 gap-2">
              <Button variant="secondary" size="sm" leftIcon={<Download className="h-4 w-4" />} onClick={handleDownload} data-testid="qr-download">
                Download
              </Button>
              <Button variant="secondary" size="sm" leftIcon={<Share2 className="h-4 w-4" />} onClick={() => void handleShare()} data-testid="qr-share">
                Share
              </Button>
              <Button variant="outline" size="sm" leftIcon={<Copy className="h-4 w-4" />} onClick={() => void handleCopy()}>
                Copy payload
              </Button>
              <Button variant="outline" size="sm" leftIcon={<RefreshCw className="h-4 w-4" />} loading={busy === 'regenerate'} onClick={() => void handleRegenerate()} data-testid="qr-regenerate">
                Regenerate
              </Button>
            </div>
            <Button variant="ghost" size="sm" fullWidth leftIcon={<ShieldAlert className="h-4 w-4" />} loading={busy === 'revoke'} onClick={() => void handleRevoke()} data-testid="qr-revoke">
              Revoke current QR
            </Button>
          </div>
        </Card>

        <Card title="How it works" subtitle="Safe, local, simulated payments">
          <div className="space-y-4 text-sm text-muted">
            <p>
              This QR contains a <span className="text-ink font-medium">signed token</span> (not raw user data). It identifies your account to another Kanjoos user in this local environment.
            </p>
            <ul className="list-disc space-y-2 pl-5">
              <li><span className="text-ink">Regenerate</span> issues a new version and invalidates old QR screenshots.</li>
              <li><span className="text-ink">Revoke</span> disables the current token immediately.</li>
              <li><span className="text-ink">Expiry</span> is enforced by the backend; expired/revoked tokens cannot be paid.</li>
              <li>No real money moves. Every transfer is labelled <span className="text-warning font-semibold">SIMULATED</span>.</li>
            </ul>
            <div className="rounded-xl border border-white/[0.06] bg-surface/60 p-3">
              <p className="text-[11px] font-medium text-muted mb-1">QR payload (for manual testing)</p>
              <p className="break-all font-mono text-[11px] text-ink/80" data-testid="qr-payload">{payload.payload}</p>
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}
