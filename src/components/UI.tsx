import React from 'react';
import { X } from 'lucide-react';

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-tight text-gray-900 sm:text-2xl">{title}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-gray-600">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Card({
  children,
  className = '',
  padding = true,
}: {
  children: React.ReactNode;
  className?: string;
  padding?: boolean;
}) {
  return (
    <div
      className={`rounded-lg border border-gray-200 bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)] ${
        padding ? 'p-4 sm:p-5' : ''
      } ${className}`}
    >
      {children}
    </div>
  );
}

export function StatCard({
  label,
  value,
  subtext,
  icon,
  onClick,
}: {
  label: string;
  value: string | number;
  subtext?: string;
  icon?: React.ReactNode;
  onClick?: () => void;
}) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`w-full rounded-lg border border-gray-200 bg-white p-4 text-left shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition ${
        onClick ? 'cursor-pointer hover:border-gray-300 hover:bg-gray-50/50' : ''
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wider text-gray-500">{label}</p>
          <p className="mt-1.5 text-2xl font-semibold tracking-tight text-gray-900 tabular-nums">{value}</p>
          {subtext && <p className="mt-1 text-xs text-gray-500">{subtext}</p>}
        </div>
        {icon && (
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-gray-200 bg-gray-50 text-gray-600">
            {icon}
          </div>
        )}
      </div>
    </Tag>
  );
}

export function StatusBadge({
  status,
  label,
}: {
  status: string;
  label?: string;
}) {
  const s = status.toLowerCase();
  let cls = 'border-gray-200 bg-gray-100 text-gray-700';

  if (
    ['present', 'paid', 'published', 'active', 'verified', 'enrolled', 'reviewed', 'sent via sandbox'].includes(s)
  ) {
    cls = 'border-emerald-200 bg-emerald-50 text-emerald-800';
  } else if (
    ['pending', 'pending_verification', 'draft', 'late', 'demo booked', 'submitted', 'preview queued', 'due', 'contacted'].includes(s)
  ) {
    cls = 'border-amber-200 bg-amber-50 text-amber-800';
  } else if (['absent', 'rejected', 'overdue', 'closed', 'inactive'].includes(s)) {
    cls = 'border-red-200 bg-red-50 text-red-800';
  }

  const display =
    label ||
    status
      .replace(/_/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase());

  return (
    <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium ${cls}`}>
      {display}
    </span>
  );
}

export function Button({
  variant = 'primary',
  size = 'md',
  className = '',
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'outline' | 'danger' | 'ghost';
  size?: 'sm' | 'md';
}) {
  const sizeCls = size === 'sm' ? 'min-h-[36px] px-3 py-1.5 text-xs' : 'min-h-[40px] px-4 py-2 text-sm';
  let varCls = '';
  if (variant === 'primary') {
    varCls = 'bg-[var(--brand-primary)] text-white hover:opacity-95 border border-transparent shadow-xs';
  } else if (variant === 'secondary') {
    varCls = 'bg-gray-900 text-white hover:bg-gray-800 border border-transparent';
  } else if (variant === 'outline') {
    varCls = 'bg-white text-gray-700 border border-gray-300 hover:bg-gray-50';
  } else if (variant === 'danger') {
    varCls = 'bg-red-700 text-white hover:bg-red-800 border border-transparent';
  } else {
    varCls = 'bg-transparent text-gray-600 hover:bg-gray-100 border border-transparent';
  }

  return (
    <button
      {...props}
      className={`inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${sizeCls} ${varCls} ${className}`}
    >
      {children}
    </button>
  );
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  maxWidth = 'max-w-lg',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-gray-900/45 p-0 sm:items-center sm:p-4">
      <div
        className={`max-h-[92vh] w-full ${maxWidth} flex flex-col overflow-hidden rounded-t-xl border border-gray-200 bg-white shadow-xl sm:rounded-xl`}
      >
        <div className="flex items-start justify-between gap-3 border-b border-gray-200 px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-gray-900">{title}</h2>
            {subtitle && <p className="mt-0.5 text-xs text-gray-500">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="rounded-md p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="overflow-y-auto px-5 py-4">{children}</div>
      </div>
    </div>
  );
}

export function ScoreTrendChart({
  tests,
}: {
  tests: Array<{ title: string; subject: string; percentage: number; testDate: string }>;
}) {
  if (tests.length === 0) {
    return (
      <div className="flex h-40 items-center justify-center rounded-md border border-dashed border-gray-200 text-xs text-gray-500">
        No published tests available yet for trend chart.
      </div>
    );
  }

  const w = 540;
  const h = 165;
  const padX = 52;
  const padY = 24;
  const usableW = w - padX * 2;
  const usableH = h - padY * 2;

  const points = tests.map((t, i) => {
    const x = tests.length === 1 ? w / 2 : padX + (i / (tests.length - 1)) * usableW;
    const y = padY + usableH - (Math.max(0, Math.min(100, t.percentage)) / 100) * usableH;
    return { x, y, ...t };
  });

  const polyline = points.map((p) => `${p.x},${p.y}`).join(' ');

  return (
    <div className="w-full overflow-x-auto">
      <svg viewBox={`0 0 ${w} ${h}`} className="h-44 w-full min-w-[320px]">
        {[0, 25, 50, 75, 100].map((val) => {
          const y = padY + usableH - (val / 100) * usableH;
          return (
            <g key={val}>
              <line x1={padX} x2={w - padX} y1={y} y2={y} stroke="#E5E7EB" strokeDasharray="3 3" />
              <text x={4} y={y + 3} fontSize="10" fill="#6B7280">
                {val}%
              </text>
            </g>
          );
        })}

        {points.length > 1 && (
          <polyline
            fill="none"
            stroke="var(--brand-primary)"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            points={polyline}
          />
        )}

        {points.map((p, idx) => (
          <g key={idx}>
            <circle cx={p.x} cy={p.y} r="4.5" fill="#FFFFFF" stroke="var(--brand-primary)" strokeWidth="2.2" />
            <text x={p.x} y={p.y - 9} textAnchor="middle" fontSize="10" fontWeight="600" fill="#111827">
              {p.percentage}%
            </text>
            <text x={p.x} y={h - 4} textAnchor="middle" fontSize="9.5" fill="#6B7280">
              {p.subject}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}
