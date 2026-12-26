import { Languages } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { LANGUAGES } from '../utils/constants';

export function LanguageSelector({
  compact = false,
  className = '',
}: {
  compact?: boolean;
  className?: string;
}) {
  const { language, setLanguage } = useLanguage();
  return (
    <label className={`relative inline-flex items-center ${className}`} title="Choose Mayura language">
      <Languages className="pointer-events-none absolute left-2.5 h-4 w-4 text-primary" />
      <select
        aria-label="Language"
        value={language}
        onChange={(e) => void setLanguage(e.target.value as typeof language)}
        className={`input-base appearance-none bg-[url('data:image/svg+xml;charset=utf-8,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2214%22 height=%2214%22 viewBox=%220 0 24 24%22 fill=%22none%22 stroke=%22%23A5AEC5%22 stroke-width=%222%22%3E%3Cpath d=%22m6 9 6 6 6-6%22/%3E%3C/svg%3E')] bg-[length:14px] bg-[right_0.5rem_center] bg-no-repeat border-white/10 bg-surface ${compact ? 'py-1.5 pl-8 pr-6 text-xs' : 'py-2 pl-9 pr-7 text-xs'}`}
      >
        {LANGUAGES.map((item) => (
          <option key={item.code} value={item.code} className="bg-surface text-ink">
            {item.label} — {item.native}
          </option>
        ))}
      </select>
    </label>
  );
}
