import type { ReactNode } from 'react';

interface CardProps {
  children: ReactNode;
  title?: ReactNode;
  subtitle?: ReactNode;
  icon?: ReactNode;
  action?: ReactNode;
  className?: string;
  bodyClassName?: string;
  padded?: boolean;
}

export function Card({
  children,
  title,
  subtitle,
  icon,
  action,
  className = '',
  bodyClassName = '',
  padded = true,
}: CardProps) {
  return (
    <section
      className={`rounded-2xl border border-white/[0.06] bg-card shadow-card ${className}`}
    >
      {(title || action || icon) && (
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.06] px-4 py-4 sm:px-5">
          <div className="flex min-w-0 items-center gap-3">
            {icon && (
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-primary">
                {icon}
              </span>
            )}
            <div className="min-w-0">
              {title && <h2 className="section-title truncate">{title}</h2>}
              {subtitle && <p className="mt-0.5 text-xs text-muted">{subtitle}</p>}
            </div>
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </header>
      )}
      <div className={`${padded ? 'p-4 sm:p-5' : ''} ${bodyClassName}`}>{children}</div>
    </section>
  );
}
