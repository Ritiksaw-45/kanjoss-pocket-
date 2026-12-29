import { useCallback, useMemo, useState } from 'react';
import { Copy, Download, ExternalLink, MessageCircle, QrCode, RefreshCw, Share2, ShieldAlert } from 'lucide-react';
import { api } from '../services/api';
import { useAsync } from '../hooks/useAsync';
import { useToast } from '../contexts/ToastContext';
import { formatDateTime, formatINR } from '../utils/money';
import { Card } from '../components/Card';
import { Button } from '../components/Button';
import { Badge, EmptyState, ErrorState, LoadingSpinner } from '../components/Feedback';
import { KanjoosMascot } from '../components/KanjoosMascot';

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
  const shareUrl = useMemo(() => {
    if (!payload) return '';
    if (payload.share_url) return payload.share_url;
    if (payload.public_path && typeof window !== 'undefined') {
      return `${window.location.origin}${payload.public_path}`;
    }
    return payload.payload;
  }, [payload]);

  const handleCopy = useCallback(async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      showToast('Payment link copied.', 'success');
    } catch {
      showToast('Could not copy to clipboard.', 'error');
    }
  }, [shareUrl, showToast]);

  const handleDownload = useCallback(() => {
    if (!payload?.qr_data_url) return;
    downloadDataUrl(payload.qr_data_url, `kanjoos-my-qr-${Date.now()}.png`);
    showToast('QR image downloaded.', 'success');
  }, [payload?.qr_data_url, showToast]);

  const handleShare = useCallback(async () => {
    if (!shareUrl) return;
    const text = `Pay me on Kanjoos Pocket (SIMULATED — no real money moves): ${shareUrl}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: 'My Kanjoos QR', text, url: shareUrl });
        showToast('Share sheet opened.', 'success');
        return;
      }
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
    }
    try {
      await navigator.clipboard.writeText(text);
      showToast('Share not available here; payment link copied to clipboard.', 'info');
    } catch {
      showToast('Could not share or copy.', 'error');
    }
  }, [shareUrl, showToast]);

  const handleWhatsApp = useCallback(() => {
    if (!shareUrl) return;
    const text = `Pay me on Kanjoos Pocket (SIMULATED — virtual balances only): ${shareUrl}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
  }, [shareUrl]);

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
        <div className="flex items-center gap-3">
          <KanjoosMascot size="sm" mood="saving" />
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-ink">My QR</h1>
            <p className="mt-1 text-sm text-muted">Your personal QR link works even when the receiver is signed out. Simulated transfers only.</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Badge tone={payload.is_simulated ? 'warning' : 'neutral'}>{payload.is_simulated ? 'SIMULATED' : 'LIVE'}</Badge>
          {expired && <Badge tone="error">EXPIRED</Badge>}
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[420px_1fr]">
        <Card title="Receive with QR" subtitle="Unique to your account · revocable · no personal data encoded" icon={<QrCode className="h-5 w-5" />}>
          <div className="flex flex-col items-center gap-4">
            <div className="rounded-2xl border border-line bg-white p-3 shadow-sm">
              {payload.qr_data_url ? (
                <img
                  src={payload.qr_data_url}
                  alt="Your Kanjoos payment QR code"
                  className="h-64 w-64 rounded-lg object-contain"
                  data-testid="my-qr-image"
                />
              ) : (
                <div className="flex h-64 w-64 items-center justify-center text-sm text-muted">QR image unavailable</div>
              )}
            </div>
            <div className="w-full space-y-2 text-xs">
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
              <Button variant="outline" size="sm" leftIcon={<MessageCircle className="h-4 w-4" />} onClick={handleWhatsApp} data-testid="qr-whatsapp">
                WhatsApp
              </Button>
              <Button variant="outline" size="sm" leftIcon={<Copy className="h-4 w-4" />} onClick={() => void handleCopy()}>
                Copy link
              </Button>
              <Button variant="outline" size="sm" leftIcon={<RefreshCw className="h-4 w-4" />} loading={busy === 'regenerate'} onClick={() => void handleRegenerate()} data-testid="qr-regenerate">
                Regenerate
              </Button>
              <Button variant="outline" size="sm" leftIcon={<ExternalLink className="h-4 w-4" />} onClick={() => window.open(shareUrl, '_blank', 'noopener,noreferrer')}>
                Open link
              </Button>
            </div>
            <Button variant="ghost" size="sm" fullWidth leftIcon={<ShieldAlert className="h-4 w-4" />} loading={busy === 'revoke'} onClick={() => void handleRevoke()} data-testid="qr-revoke">
              Revoke current QR
            </Button>
          </div>
        </Card>

        <Card title="Share &amp; receive safely" subtitle="Works logged out · viewer-friendly link">
          <div className="space-y-4 text-sm text-muted">
            <p>
              This QR contains only a random one-time-useable handle — <span className="text-ink font-medium">never your phone number, email or balance</span>. Anyone with the link can see your name and masked contact to start a payment, but must sign in to send.
            </p>
            <ul className="list-disc space-y-2 pl-5">
              <li><span className="text-ink">Download</span> saves the QR image for printing or sharing in chats.</li>
              <li><span className="text-ink">WhatsApp / Share</span> sends your direct payment link; opening it shows who the QR belongs to even when logged out.</li>
              <li><span className="text-ink">Regenerate</span> issues a new handle and invalidates old QR screenshots.</li>
              <li><span className="text-ink">Revoke</span> disables the link immediately.</li>
              <li>No real money moves. Every transfer is labelled <span className="text-warning font-semibold">SIMULATED</span>.</li>
            </ul>
            <div className="rounded-xl border border-line bg-surface/60 p-3">
              <p className="mb-1 text-[11px] font-medium text-muted">Your direct payment link</p>
              <p className="break-all text-xs font-mono text-ink" data-testid="qr-payload">{shareUrl}</p>
            </div>
            {payload.payload && payload.payload !== shareUrl && (
              <div className="rounded-xl border border-line bg-surface/40 p-3">
                <p className="mb-1 text-[11px] font-medium text-muted">App scheme (compatible with in-app scanner)</p>
                <p className="break-all font-mono text-[11px] text-muted">{payload.payload}</p>
              </div>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
