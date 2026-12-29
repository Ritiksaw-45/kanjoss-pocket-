import { ArrowDownLeft, ArrowUpRight, ShieldCheck } from 'lucide-react';
import { formatINR } from '../utils/money';
import { KanjoosMascot } from './KanjoosMascot';

/** Premium gradient wallet card driven entirely by the user's real tracked balance. */
export function PremiumWalletCard({
  balance,
  totalIncome,
  totalExpenses,
  holder,
  className = '',
}: {
  balance: string;
  totalIncome: string;
  totalExpenses: string;
  holder?: string;
  className?: string;
}) {
  return (
    <div className={`wallet-card rounded-2xl p-5 text-white shadow-wallet sm:p-6 ${className}`}>
      <div className="relative z-10 flex items-start justify-between gap-3">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-white/75">Kanjoos Pocket AI</p>
          <p className="mt-1 text-sm font-semibold text-white/90">Tracked E-Wallet</p>
        </div>
        <KanjoosMascot size="sm" mood="celebrate" />
      </div>

      <div className="relative z-10 mt-6">
        <p className="text-xs text-white/70">Current tracked balance</p>
        <p className="mt-1 break-all text-3xl font-extrabold tabular tracking-tight text-white sm:text-4xl">
          {formatINR(balance)}
        </p>
      </div>

      <div className="relative z-10 mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-white/20 pt-4">
        <div className="flex flex-wrap gap-4 text-xs">
          <span className="inline-flex items-center gap-1.5 text-white/90">
            <ArrowDownLeft className="h-4 w-4 text-emerald-300" />
            <span className="tabular">+{formatINR(totalIncome)}</span>
          </span>
          <span className="inline-flex items-center gap-1.5 text-white/90">
            <ArrowUpRight className="h-4 w-4 text-rose-300" />
            <span className="tabular">−{formatINR(totalExpenses)}</span>
          </span>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-white/30 bg-white/15 px-2.5 py-1 text-[10px] font-semibold tracking-wide text-white">
          <ShieldCheck className="h-3.5 w-3.5" /> SIMULATED
        </span>
      </div>
      {holder && <p className="relative z-10 mt-3 truncate text-[11px] text-white/70">{holder}</p>}
    </div>
  );
}
