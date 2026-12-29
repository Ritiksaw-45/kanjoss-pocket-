import { useCallback, useMemo } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowRight, Copy, MessageCircle, RefreshCw, ShieldCheck, XCircle } from 'lucide-react';
import { api } from '../services/api';
import { useAsync } from '../hooks/useAsync';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { formatDateTime } from '../utils/money';
import { Brand } from '../components/AppLayout';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { Badge, LoadingSpinner } from '../components/Feedback';

function reasonMessage(reason?: string): string {
  switch ((reason || '').toLowerCase()) {
    case 'expired': return 'This QR link has expired. Ask the receiver to generate a fresh QR.';
    case 'revoked': return 'This QR link was revoked by its owner.';
    case 'self_payment': return 'This is your own QR link. Sign in with another account to pay it.';
    case 'unknown_token':
    case 'invalid_format':
    default: return 'This QR link is not valid or is no longer active.';
  }
}

/** Public resolution page for a scanned or WhatsApp-shared /pay/{token} QR. Works logged out. */
export function PublicPayPage() {
  const { token = '' } = useParams<{ token: string }>();
  const { user, loading: authLoading } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const resolution = useAsync(() => api.resolvePublicQR(token), [token]);

  const directUrl = useMemo(
    () => (typeof window !== 'undefined' ? `${window.location.origin}/pay/${encodeURIComponent(token)}` : ''),
    [token],
  );
  const payPath = useMemo(
    () => `/scan-pay?payload=${encodeURIComponent(directUrl)}`,
    [directUrl],
  );
  const loginPath = useMemo(
    () => `/login?next=${encodeURIComponent(payPath)}`,
    [payPath],
  );

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(directUrl);
      showToast('Payment link copied.', 'success');
    } catch {
      showToast('Could not copy to clipboard.', 'error');
    }
  }, [directUrl, showToast]);

  const result = resolution.data;

  return (
    <div className="min-h-screen bg-background px-4 py-6 text-ink sm:px-6">
      <div className="mx-auto max-w-xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Brand />
          <Badge tone="warning">SIMULATED — NO REAL MONEY</Badge>
        </div>

        <Card title="Kanjoos payment link" subtitle="Review the receiver before you sign in to pay" icon={<ShieldCheck className="h-5 w-5" />}>
          {(resolution.loading || authLoading) && !result ? (
            <LoadingSpinner label="Checking payment link…" />
          ) : resolution.error ? (
            <div className="space-y-3" role="alert">
              <p className="flex items-center gap-2 text-sm font-medium text-error"><XCircle className="h-4 w-4" /> Could not load link</p>
              <p className="text-xs text-muted">{resolution.error}</p>
              <Button size="sm" variant="outline" leftIcon={<RefreshCw className="h-4 w-4" />} onClick={resolution.reload}>Retry</Button>
            </div>
          ) : !result?.valid || !result.receiver ? (
            <div className="space-y-3" role="alert" data-testid="qr-invalid">
              <p className="flex items-center gap-2 text-sm font-medium text-error"><XCircle className="h-4 w-4" /> Link unavailable</p>
              <p className="text-xs text-muted">{reasonMessage(result?.reason)}</p>
              <Button size="sm" variant="outline" leftIcon={<RefreshCw className="h-4 w-4" />} onClick={resolution.reload}>Refresh</Button>
            </div>
          ) : (
            <div className="space-y-5" data-testid="public-qr-valid">
              <div className="rounded-2xl border border-line bg-gradient-to-br from-brand-50 to-white p-5">
                <p className="text-xs font-medium text-muted">You are paying</p>
                <p className="mt-1 text-2xl font-bold text-ink" data-testid="public-qr-name">{result.receiver.full_name}</p>
                {result.receiver.verified_phone_masked && (
                  <p className="mt-1 text-sm text-muted">Verified contact: {result.receiver.verified_phone_masked}</p>
                )}
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Badge tone="warning">SIMULATED</Badge>
                  <span className="text-[11px] text-muted">Expires {result.expires_at ? formatDateTime(result.expires_at) : '—'}</span>
                </div>
              </div>

              <div className="space-y-2">
                {user ? (
                  <Button fullWidth rightIcon={<ArrowRight className="h-4 w-4" />} onClick={() => navigate(payPath)} data-testid="public-qr-pay">
                    Continue to payment
                  </Button>
                ) : (
                  <Button fullWidth rightIcon={<ArrowRight className="h-4 w-4" />} onClick={() => navigate(loginPath)} data-testid="public-qr-login">
                    Sign in to pay
                  </Button>
                )}
                <p className="text-center text-[11px] text-muted">
                  No payment is made from this page. You choose the amount after signing in.
                </p>
              </div>

              <div className="flex flex-wrap gap-2 border-t border-line pt-4">
                <Button size="sm" variant="outline" leftIcon={<Copy className="h-4 w-4" />} onClick={() => void handleCopy()}>Copy link</Button>
                <Button
                  size="sm"
                  variant="outline"
                  leftIcon={<MessageCircle className="h-4 w-4" />}
                  onClick={() => window.open(`https://wa.me/?text=${encodeURIComponent(directUrl)}`, '_blank', 'noopener,noreferrer')}
                >
                  Share on WhatsApp
                </Button>
                <Button size="sm" variant="ghost" leftIcon={<RefreshCw className="h-4 w-4" />} onClick={resolution.reload}>Refresh</Button>
              </div>
            </div>
          )}
        </Card>

        <p className="text-center text-xs text-muted">
          Virtual balances inside Kanjoos Pocket AI only · No UPI or bank settlement occurs.
        </p>
      </div>
    </div>
  );
}
