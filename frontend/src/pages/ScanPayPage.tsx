import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { Camera, CheckCircle2, Phone, ScanLine, ShieldCheck, XCircle } from 'lucide-react';
import { Html5Qrcode } from 'html5-qrcode';
import { api, ApiError } from '../services/api';
import { useToast } from '../contexts/ToastContext';
import { formatDateTime, formatINR } from '../utils/money';
import type { PaymentConfirmResponse, PaymentInitiateResponse, PaymentLookupResponse, QRScanResponse } from '../types';
import { Card } from '../components/Card';
import { Button } from '../components/Button';
import { Input, Textarea } from '../components/FormFields';
import { Badge } from '../components/Feedback';

const amountSchema = z.object({
  amount: z.string().regex(/^\d+(\.\d{1,2})?$/, 'Enter a valid amount (e.g. 150.00)'),
  description: z.string().max(120, 'Keep description under 120 characters').optional().or(z.literal('')),
});
type AmountValues = z.infer<typeof amountSchema>;

const lookupSchema = z.object({
  country_code: z.string().regex(/^\+?\d{1,4}$/, 'Use a country code like +91'),
  phone_number: z.string().regex(/^\d{6,15}$/, 'Enter a valid phone number'),
});
type LookupValues = z.infer<typeof lookupSchema>;

type ScanState =
  | { kind: 'idle' }
  | { kind: 'validating' }
  | { kind: 'invalid'; reason: string }
  | { kind: 'valid'; scan: QRScanResponse };

type FlowStep = 'scan' | 'amount' | 'confirm' | 'result';

function reasonMessage(reason?: string): string {
  switch ((reason || '').toLowerCase()) {
    case 'expired': return 'This QR has expired. Ask the receiver to regenerate their QR.';
    case 'revoked': return 'This QR was revoked by the receiver. Ask them to share a fresh QR.';
    case 'invalid_signature':
    case 'invalid': return 'This QR is not a valid Kanjoos payment QR.';
    case 'not_found': return 'No matching receiver was found for this QR.';
    case 'self_payment': return 'You cannot pay your own QR.';
    default: return reason ? `QR could not be used: ${reason}` : 'QR could not be validated.';
  }
}

function newIdempotencyKey() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `pay_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

export function ScanPayPage() {
  const { showToast } = useToast();
  const [params] = useSearchParams();
  const [step, setStep] = useState<FlowStep>('scan');
  const [scanState, setScanState] = useState<ScanState>({ kind: 'idle' });
  const [manualPayload, setManualPayload] = useState('');
  const [deepLinkReceiverId, setDeepLinkReceiverId] = useState<string | null>(null);
  const [lookupResult, setLookupResult] = useState<PaymentLookupResponse | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookupBusy, setLookupBusy] = useState(false);

  const [initiate, setInitiate] = useState<PaymentInitiateResponse | null>(null);
  const [confirmResult, setConfirmResult] = useState<PaymentConfirmResponse | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(newIdempotencyKey);

  // camera
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const regionId = 'kanjoos-qr-reader';
  const [cameras, setCameras] = useState<Array<{ id: string; label: string }>>([]);
  const [cameraId, setCameraId] = useState<string>('');
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const lastScannedRef = useRef<string>('');

  const amountForm = useForm<AmountValues>({
    resolver: zodResolver(amountSchema),
    defaultValues: { amount: '', description: '' },
    mode: 'onBlur',
  });

  const lookupForm = useForm<LookupValues>({
    resolver: zodResolver(lookupSchema),
    defaultValues: { country_code: '+91', phone_number: '' },
    mode: 'onBlur',
  });

  const receiver = useMemo(() => {
    if (scanState.kind === 'valid') return scanState.scan.receiver ?? null;
    if (lookupResult?.found && lookupResult.user) return lookupResult.user;
    if (deepLinkReceiverId) {
      return {
        id: deepLinkReceiverId,
        full_name: `Receiver #${deepLinkReceiverId}`,
        verified_phone_masked: 'Verify with QR or phone lookup',
      };
    }
    return null;
  }, [scanState, lookupResult, deepLinkReceiverId]);

  const stopCamera = useCallback(async () => {
    const scanner = scannerRef.current;
    if (scanner) {
      try {
        const state = scanner.getState();
        // 2 = SCANNING, 3 = PAUSED
        if (state === 2 || state === 3) await scanner.stop();
      } catch {
        // ignore stop errors (often already stopped)
      }
      try { await scanner.clear(); } catch { /* ignore */ }
      scannerRef.current = null;
    }
    setCameraOn(false);
  }, []);

  useEffect(() => {
    return () => { void stopCamera(); };
  }, [stopCamera]);

  const validatePayload = useCallback(async (payload: string) => {
    const trimmed = payload.trim();
    if (!trimmed) return;
    if (trimmed === lastScannedRef.current && scanState.kind === 'validating') return;
    lastScannedRef.current = trimmed;
    setScanState({ kind: 'validating' });
    setActionError(null);
    setInitiate(null);
    setConfirmResult(null);
    try {
      const res = await api.scanQR({ qr_payload: trimmed });
      if (res.valid && res.receiver) {
        setScanState({ kind: 'valid', scan: res });
        setLookupResult(null);
        showToast('QR validated. Review receiver before paying.', 'success');
      } else {
        setScanState({ kind: 'invalid', reason: res.reason || 'invalid' });
      }
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : (err instanceof Error ? err.message : 'Could not validate QR.');
      setScanState({ kind: 'invalid', reason: msg });
    }
  }, [scanState.kind, showToast]);

  // Deep-link support: ?payload= or ?to=
  useEffect(() => {
    const payloadParam = params.get('payload');
    const toParam = params.get('to');
    if (payloadParam) {
      setManualPayload(payloadParam);
      void validatePayload(payloadParam);
      return;
    }
    if (toParam) {
      setDeepLinkReceiverId(toParam);
      setStep('amount');
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startCamera = async (requestedCameraId?: string) => {
    setCameraError(null);
    try {
      const devices = await Html5Qrcode.getCameras();
      const list = (devices || []).map((d) => ({ id: d.id, label: d.label || `Camera ${d.id.slice(0, 6)}` }));
      setCameras(list);
      if (!list.length) {
        setCameraError('No camera found. Use the manual QR payload input below.');
        return;
      }
      // Prefer back/environment camera when labels give us a hint.
      const preferred = list.find((c) => /back|rear|environment/i.test(c.label))?.id || list[0].id;
      const desired = requestedCameraId ?? cameraId;
      const chosen = desired && list.some((c) => c.id === desired) ? desired : preferred;
      setCameraId(chosen);
      await stopCamera();
      const scanner = new Html5Qrcode(regionId, { verbose: false });
      scannerRef.current = scanner;
      await scanner.start(
        chosen,
        { fps: 8, qrbox: { width: 240, height: 240 }, aspectRatio: 1.0 },
        (decodedText) => {
          if (!decodedText || decodedText === lastScannedRef.current) return;
          setManualPayload(decodedText);
          void validatePayload(decodedText);
        },
        () => { /* ignore scan misses */ },
      );
      setCameraOn(true);
    } catch (err) {
      const msg = (err as { message?: string })?.message || String(err);
      if (/permission|denied|NotAllowed/i.test(msg)) {
        setCameraError('Camera permission was denied. Allow camera access or use the manual QR payload input.');
      } else if (/not found|no camera/i.test(msg)) {
        setCameraError('No camera device was found. Use the manual QR payload input.');
      } else {
        setCameraError(`Could not start camera: ${msg}`);
      }
      setCameraOn(false);
      try { await stopCamera(); } catch { /* ignore */ }
    }
  };

  const switchCamera = async (nextId: string) => {
    setCameraId(nextId);
    if (cameraOn) {
      await stopCamera();
      await startCamera(nextId);
    }
  };

  const onLookup = lookupForm.handleSubmit(async (values) => {
    setLookupBusy(true);
    setLookupError(null);
    setLookupResult(null);
    setScanState({ kind: 'idle' });
    setInitiate(null);
    setConfirmResult(null);
    try {
      const res = await api.lookupPaymentUser({
        phone_number: values.phone_number,
        country_code: values.country_code,
      });
      setLookupResult(res);
      if (!res.found) setLookupError('No Kanjoos user found for this phone number.');
      else showToast('Receiver found. Review details before paying.', 'success');
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : 'Lookup failed.');
    } finally {
      setLookupBusy(false);
    }
  });

  const proceedToAmount = () => {
    if (!receiver?.id) {
      showToast('Select a valid receiver first.', 'error');
      return;
    }
    setActionError(null);
    setStep('amount');
  };

  const submitAmount = amountForm.handleSubmit(async (values) => {
    if (!receiver?.id) return;
    setActionBusy(true);
    setActionError(null);
    try {
      const res = await api.initiatePayment({
        receiver_id: receiver.id,
        amount: values.amount,
        description: values.description?.trim() || undefined,
        idempotency_key: idempotencyKey,
        qr_token_id: scanState.kind === 'valid' ? scanState.scan.qr_token_id ?? scanState.scan.token : undefined,
      });
      setInitiate(res);
      setStep('confirm');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not initiate payment.');
    } finally {
      setActionBusy(false);
    }
  });

  const confirmPay = async () => {
    if (!initiate) return;
    setActionBusy(true);
    setActionError(null);
    try {
      const res = await api.confirmPayment({ transaction_id: initiate.transaction_id, idempotency_key: idempotencyKey });
      setConfirmResult(res);
      setStep('result');
      showToast('Payment completed (simulated).', 'success');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Payment confirmation failed.');
    } finally {
      setActionBusy(false);
    }
  };

  const resetFlow = () => {
    setStep('scan');
    setScanState({ kind: 'idle' });
    setManualPayload('');
    lastScannedRef.current = '';
    setDeepLinkReceiverId(null);
    setLookupResult(null);
    setLookupError(null);
    setInitiate(null);
    setConfirmResult(null);
    setActionError(null);
    setIdempotencyKey(newIdempotencyKey());
    amountForm.reset({ amount: '', description: '' });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink">Scan &amp; Pay</h1>
          <p className="mt-1 text-sm text-muted">Scan a Kanjoos QR or find a user by phone. Review receiver and amount before confirming.</p>
        </div>
        <Badge tone="warning">SIMULATED PAYMENTS</Badge>
      </div>

      <div className="grid gap-5 xl:grid-cols-[1.1fr_0.9fr]">
        <Card title="1. Identify receiver" subtitle="Camera scan or manual QR payload" icon={<ScanLine className="h-5 w-5" />}>
          <div className="space-y-4">
            <div className="rounded-2xl border border-white/[0.08] bg-surface/50 p-3">
              <div id={regionId} className="mx-auto aspect-square w-full max-w-[340px] overflow-hidden rounded-xl bg-black/30" data-testid="qr-reader" />
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {!cameraOn ? (
                  <Button size="sm" leftIcon={<Camera className="h-4 w-4" />} onClick={() => void startCamera()} data-testid="start-camera">
                    Start camera
                  </Button>
                ) : (
                  <Button size="sm" variant="secondary" onClick={() => void stopCamera()} data-testid="stop-camera">Stop camera</Button>
                )}
                {cameras.length > 1 && (
                  <select
                    aria-label="Select camera"
                    className="input-base max-w-[260px] py-2 text-xs"
                    value={cameraId}
                    onChange={(e) => void switchCamera(e.target.value)}
                  >
                    {cameras.map((c) => <option key={c.id} value={c.id}>{c.label || c.id}</option>)}
                  </select>
                )}
                <span className="text-[11px] text-muted">Scanner stops automatically when you leave this page.</span>
              </div>
              {cameraError && <p className="mt-2 text-xs text-warning" role="alert">{cameraError}</p>}
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-medium text-muted">Manual QR payload (fallback)</label>
              <textarea
                className="input-base min-h-[84px] font-mono text-[11px]"
                placeholder="Paste QR payload here if camera is unavailable"
                value={manualPayload}
                onChange={(e) => setManualPayload(e.target.value)}
                data-testid="manual-payload"
              />
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" onClick={() => void validatePayload(manualPayload)} loading={scanState.kind === 'validating'} data-testid="validate-payload">
                  Validate payload
                </Button>
                <Button size="sm" variant="ghost" onClick={() => { setManualPayload(''); lastScannedRef.current = ''; setScanState({ kind: 'idle' }); }}>
                  Clear
                </Button>
              </div>
            </div>

            {scanState.kind === 'validating' && <p className="text-sm text-muted">Validating QR...</p>}
            {scanState.kind === 'invalid' && (
              <div className="rounded-xl border border-error/30 bg-error/10 px-4 py-3 text-sm text-error" role="alert" data-testid="qr-invalid">
                <div className="flex items-center gap-2 font-medium"><XCircle className="h-4 w-4" /> Invalid QR</div>
                <p className="mt-1 text-xs text-error/90">{reasonMessage(scanState.reason)}</p>
              </div>
            )}
            {scanState.kind === 'valid' && scanState.scan.receiver && (
              <div className="rounded-xl border border-success/30 bg-success/10 px-4 py-3" data-testid="qr-valid">
                <div className="flex items-center gap-2 text-sm font-medium text-success"><CheckCircle2 className="h-4 w-4" /> Receiver verified</div>
                <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                  <dt className="text-muted">Name</dt><dd className="font-medium text-ink">{scanState.scan.receiver.full_name}</dd>
                  <dt className="text-muted">Phone</dt><dd className="font-medium text-ink">{scanState.scan.receiver.verified_phone_masked}</dd>
                  <dt className="text-muted">Expires</dt><dd className="text-ink">{scanState.scan.expires_at ? formatDateTime(scanState.scan.expires_at) : '—'}</dd>
                  <dt className="text-muted">Mode</dt><dd><Badge tone="warning">SIMULATED</Badge></dd>
                </dl>
              </div>
            )}
          </div>
        </Card>

        <Card title="Find by phone number" subtitle="Lookup a registered Kanjoos user" icon={<Phone className="h-5 w-5" />}>
          <form className="space-y-3" onSubmit={onLookup}>
            <div className="grid grid-cols-[110px_1fr] gap-3">
              <Input label="Country" {...lookupForm.register('country_code')} error={lookupForm.formState.errors.country_code?.message} placeholder="+91" />
              <Input label="Phone number" {...lookupForm.register('phone_number')} error={lookupForm.formState.errors.phone_number?.message} placeholder="9876543210" />
            </div>
            {lookupError && <p className="text-xs text-error" role="alert">{lookupError}</p>}
            {lookupResult?.found && lookupResult.user && (
              <div className="rounded-xl border border-success/30 bg-success/10 px-4 py-3 text-xs" data-testid="lookup-found">
                <p className="font-medium text-success">User found</p>
                <p className="mt-1 text-ink">{lookupResult.user.full_name} · {lookupResult.user.verified_phone_masked}</p>
              </div>
            )}
            <div className="flex gap-2">
              <Button type="submit" size="sm" variant="secondary" loading={lookupBusy} data-testid="lookup-user">Lookup user</Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => { lookupForm.reset(); setLookupResult(null); setLookupError(null); }}>Clear</Button>
            </div>
          </form>

          <div className="mt-6 border-t border-white/[0.06] pt-4">
            <p className="text-xs font-medium text-muted mb-2">Selected receiver</p>
            {receiver ? (
              <div className="rounded-xl bg-surface/70 p-3 text-sm">
                <p className="font-semibold text-ink">{receiver.full_name}</p>
                <p className="text-xs text-muted">{receiver.verified_phone_masked}</p>
                {step === 'scan' && (
                  <Button className="mt-3" size="sm" onClick={proceedToAmount} data-testid="proceed-to-amount">
                    Continue to amount
                  </Button>
                )}
              </div>
            ) : (
              <p className="text-xs text-muted">No receiver selected yet. Scan a QR or look up a phone number.</p>
            )}
          </div>
        </Card>
      </div>

      {receiver && (step === 'amount' || step === 'confirm' || step === 'result') && (
        <Card title="2. Amount & confirmation" subtitle="Money moves only after explicit confirmation" icon={<ShieldCheck className="h-5 w-5" />}>
          <div className="grid gap-5 lg:grid-cols-2">
            <form className="space-y-4" onSubmit={submitAmount}>
              <div className="rounded-xl border border-white/[0.06] bg-surface/50 p-3 text-xs">
                <p className="text-muted">Paying</p>
                <p className="mt-0.5 text-sm font-semibold text-ink">{receiver.full_name} <span className="font-normal text-muted">({receiver.verified_phone_masked})</span></p>
              </div>
              <Input
                label="Amount (INR)"
                placeholder="0.00"
                {...amountForm.register('amount')}
                error={amountForm.formState.errors.amount?.message}
                disabled={step !== 'amount'}
                data-testid="pay-amount"
              />
              <Textarea
                label="Description (optional)"
                placeholder="What's this for?"
                rows={2}
                {...amountForm.register('description')}
                error={amountForm.formState.errors.description?.message}
                disabled={step !== 'amount'}
              />
              {actionError && <p className="text-xs text-error" role="alert">{actionError}</p>}
              {step === 'amount' && (
                <div className="flex gap-2">
                  <Button type="submit" loading={actionBusy} data-testid="review-payment">Review payment</Button>
                  <Button type="button" variant="ghost" onClick={resetFlow}>Cancel</Button>
                </div>
              )}
            </form>

            <div className="space-y-4">
              {step === 'confirm' && initiate && (
                <div className="rounded-xl border border-primary/30 bg-primary/10 p-4" data-testid="confirm-step">
                  <p className="text-sm font-semibold text-ink">Confirm payment</p>
                  <p className="mt-1 text-xs text-muted">This will create a simulated transfer. No real money moves.</p>
                  <dl className="mt-4 space-y-2 text-sm">
                    <div className="flex justify-between"><dt className="text-muted">To</dt><dd className="font-medium text-ink">{initiate.receiver.full_name}</dd></div>
                    <div className="flex justify-between"><dt className="text-muted">Amount</dt><dd className="font-bold tabular text-primary">{formatINR(initiate.amount)}</dd></div>
                    <div className="flex justify-between"><dt className="text-muted">Description</dt><dd className="text-ink">{initiate.description || '—'}</dd></div>
                    <div className="flex justify-between"><dt className="text-muted">Reference</dt><dd className="font-mono text-xs text-ink">{initiate.reference}</dd></div>
                  </dl>
                  <div className="mt-5 flex gap-2">
                    <Button onClick={() => void confirmPay()} loading={actionBusy} data-testid="confirm-pay">Confirm &amp; Pay (Simulated)</Button>
                    <Button variant="ghost" onClick={() => { setStep('amount'); setInitiate(null); }} disabled={actionBusy}>Back</Button>
                  </div>
                </div>
              )}

              {step === 'result' && confirmResult && (
                <div className="rounded-xl border border-success/30 bg-success/10 p-4" data-testid="payment-result">
                  <div className="flex items-center gap-2 text-success">
                    <CheckCircle2 className="h-5 w-5" />
                    <p className="text-sm font-semibold">Payment completed</p>
                    <Badge tone="warning" className="ml-auto">SIMULATED</Badge>
                  </div>
                  <dl className="mt-4 space-y-2 text-sm">
                    <div className="flex justify-between"><dt className="text-muted">Reference</dt><dd className="font-mono text-xs text-ink">{confirmResult.reference}</dd></div>
                    <div className="flex justify-between"><dt className="text-muted">Status</dt><dd className="font-medium text-success">{confirmResult.status}</dd></div>
                    <div className="flex justify-between"><dt className="text-muted">Amount</dt><dd className="font-bold tabular text-ink">{formatINR(confirmResult.amount)}</dd></div>
                    <div className="flex justify-between"><dt className="text-muted">Your balance after</dt><dd className="tabular text-ink">{formatINR(confirmResult.sender_balance_after)}</dd></div>
                    <div className="flex justify-between"><dt className="text-muted">Receiver balance after</dt><dd className="tabular text-ink">{formatINR(confirmResult.receiver_balance_after)}</dd></div>
                  </dl>
                  <p className="mt-3 text-[11px] text-muted">Linked transaction IDs: {(confirmResult.linked_transaction_ids || []).join(', ') || '—'}</p>
                  <Button className="mt-4" variant="secondary" size="sm" onClick={resetFlow} data-testid="new-payment">Make another payment</Button>
                </div>
              )}

              {step === 'amount' && (
                <div className="rounded-xl border border-white/[0.06] bg-surface/40 p-4 text-xs text-muted">
                  <p className="font-medium text-ink">Before you pay</p>
                  <ul className="mt-2 list-disc space-y-1 pl-4">
                    <li>Confirm the receiver name and masked phone.</li>
                    <li>Enter the amount yourself — the app never auto-fills or auto-sends.</li>
                    <li>You will see a final confirmation step before the simulated transfer.</li>
                  </ul>
                </div>
              )}
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}
