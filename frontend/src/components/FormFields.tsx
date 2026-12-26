import { forwardRef, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';

interface FieldWrapProps {
  label?: ReactNode;
  error?: string;
  hint?: string;
  required?: boolean;
  children: ReactNode;
  className?: string;
}

export function FieldWrap({ label, error, hint, required, children, className = '' }: FieldWrapProps) {
  return (
    <label className={`block ${className}`}>
      {label && (
        <span className="mb-1.5 block text-xs font-medium text-muted">
          {label}
          {required && <span className="ml-0.5 text-primary">*</span>}
        </span>
      )}
      {children}
      {hint && !error && <span className="mt-1 block text-[11px] text-muted/80">{hint}</span>}
      {error && <span className="mt-1 block text-xs text-error" role="alert">{error}</span>}
    </label>
  );
}

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: ReactNode;
  error?: string;
  hint?: string;
  leftAdornment?: ReactNode;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { label, error, hint, leftAdornment, className = '', required, ...rest },
  ref,
) {
  return (
    <FieldWrap label={label} error={error} hint={hint} required={required}>
      <div className="relative">
        {leftAdornment && (
          <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted">
            {leftAdornment}
          </span>
        )}
        <input
          ref={ref}
          required={required}
          aria-invalid={Boolean(error)}
          className={`input-base ${leftAdornment ? 'pl-10' : ''} ${error ? 'border-error' : ''} ${className}`}
          {...rest}
        />
      </div>
    </FieldWrap>
  );
});

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: ReactNode;
  error?: string;
  hint?: string;
  options: Array<{ value: string; label: string }>;
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { label, error, hint, options, className = '', required, ...rest },
  ref,
) {
  return (
    <FieldWrap label={label} error={error} hint={hint} required={required}>
      <select
        ref={ref}
        required={required}
        aria-invalid={Boolean(error)}
        className={`input-base appearance-none bg-[url('data:image/svg+xml;charset=utf-8,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2216%22 height=%2216%22 viewBox=%220 0 24 24%22 fill=%22none%22 stroke=%22%23A5AEC5%22 stroke-width=%222%22%3E%3Cpath d=%22m6 9 6 6 6-6%22/%3E%3C/svg%3E')] bg-[length:16px] bg-[right_0.85rem_center] bg-no-repeat pr-9 ${error ? 'border-error' : ''} ${className}`}
        {...rest}
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value} className="bg-surface text-ink">
            {opt.label}
          </option>
        ))}
      </select>
    </FieldWrap>
  );
});

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: ReactNode;
  error?: string;
  hint?: string;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { label, error, hint, className = '', required, ...rest },
  ref,
) {
  return (
    <FieldWrap label={label} error={error} hint={hint} required={required}>
      <textarea
        ref={ref}
        required={required}
        aria-invalid={Boolean(error)}
        className={`input-base min-h-[84px] resize-y ${error ? 'border-error' : ''} ${className}`}
        {...rest}
      />
    </FieldWrap>
  );
});
