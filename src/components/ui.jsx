import { isBridge } from '../lib/bridge.js';
import { useEffect, useState } from 'preact/hooks';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Loader2, RefreshCw, X } from 'lucide-preact';
import { back, go } from '../lib/router.js';
import { STATUS, initials } from '../lib/fmt.js';

// Kepala halaman dengan tombol kembali (opsional) dan konten kanan.
export function Bar({ title, backTo, right }) {
  return (
    <div class="navbar sticky top-0 z-20 min-h-14 gap-2 border-b border-base-300 bg-base-100 px-3">
      {backTo !== undefined && (
        <button class="btn btn-ghost btn-sm btn-square -ml-1" onClick={() => (backTo ? go(backTo) : back())} aria-label="Kembali">
          <ChevronLeft size={22} />
        </button>
      )}
      <h1 class="flex-1 truncate text-base font-bold">{title}</h1>
      {right}
    </div>
  );
}

export const Card = ({ children, class: c = '', ...rest }) => (
  <div class={`card card-border bg-base-100 mb-3 ${c}`} {...rest}><div class="card-body gap-1 p-4">{children}</div></div>
);
export const Badge = ({ kind = 'badge-info', children, class: c = '' }) => (
  <span class={`badge badge-soft badge-sm whitespace-nowrap font-semibold ${kind} ${c}`}>{children}</span>
);
export const StatusBadge = ({ status }) => { const [l, k] = STATUS[status] || [status, 'badge-info']; return <Badge kind={k}>{l}</Badge>; };
export const Avatar = ({ name, size = 40 }) => (
  <div class="avatar avatar-placeholder">
    <div class="rounded-full bg-primary/15 text-primary" style={{ width: size, height: size }}>
      <span class="font-bold" style={{ fontSize: size * 0.36 }}>{initials(name)}</span>
    </div>
  </div>
);
export const Spinner = ({ label = 'Memuat…' }) => (
  <div class="flex items-center justify-center gap-2 p-6 text-sm text-base-content/60"><span class="loading loading-spinner loading-sm" />{label}</div>
);
export const ErrorBox = ({ error, onRetry }) => error ? (
  <div role="alert" class="alert alert-error alert-soft my-2">
    <span>{String(error.message || error)}</span>
    {onRetry && <button class="btn btn-sm btn-ghost" onClick={onRetry}><RefreshCw size={14} /> Coba lagi</button>}
  </div>
) : null;
export const Empty = ({ children }) => <p class="p-6 text-center text-sm text-base-content/60">{children}</p>;
export const Muted = ({ children, class: c = '' }) => <span class={`text-sm text-base-content/60 ${c}`}>{children}</span>;
export const Page = ({ children, class: c = '' }) => <div class={`p-4 ${c}`}>{children}</div>;
export const Busy = ({ busy, children }) => <>{busy && <Loader2 size={16} class="animate-spin" />}{children}</>;

// Baris daftar (bisa berupa tautan)
export function Row({ href, onClick, children, right, class: c = '' }) {
  const cls = `flex items-center justify-between gap-3 border-b border-base-300 py-2.5 last:border-0 ${c}`;
  const inner = <><div class="min-w-0 flex-1">{children}</div>{right !== undefined && <div class="min-w-0 max-w-[68%] text-right [overflow-wrap:anywhere]">{right}</div>}</>;
  if (href) return <a href={href} class={`${cls} hover:bg-base-200/60 -mx-1 px-1 rounded`}>{inner}</a>;
  if (onClick) return <button onClick={onClick} class={`${cls} w-full text-left`}>{inner}</button>;
  return <div class={cls}>{inner}</div>;
}

export function Shift({ code, shifts }) {
  if (!code) return <span class="shift shift-none">·</span>;
  const s = shifts && shifts[code];
  return <span class={`shift shift-${(s && s.color) || 'gray'}`} title={s ? s.name : code}>{code}</span>;
}

// Notifikasi singkat (toast DaisyUI)
let toastSet = null;
export function toast(msg, kind = '') { toastSet && toastSet({ msg, kind, t: Date.now() }); }
export function Toaster() {
  const [t, setT] = useState(null);
  toastSet = setT;
  useEffect(() => { if (!t) return; const h = setTimeout(() => setT(null), 2800); return () => clearTimeout(h); }, [t]);
  if (!t) return null;
  return (
    <div class="toast toast-center z-50 mb-16" role="status">
      <div class={`alert ${t.kind === 'bad' ? 'alert-error' : 'alert-neutral bg-neutral text-neutral-content'} max-w-[90vw] text-sm`}>{t.msg}</div>
    </div>
  );
}

/**
 * Pemuat data berbasis TanStack Query: data di-cache per kunci sehingga pindah halaman terasa instan.
 * const [data, error, reload, loading] = useData(['kunci', ...], fn)
 */
// Boleh menyetujui tanpa scan ID card hari ini? (HR saat jadwal BTG/L/C; Store Manager saat L/C)
export function useJarakJauh(role) {
  const on = role === 'hr' || role === 'store_manager';
  const q = useQuery({ queryKey: ['jarak-jauh'], enabled: on, staleTime: 300_000, queryFn: () => import('../lib/supabase.js').then((m) => m.rpc('my_jarak_jauh')) });
  return on && q.data === true;
}

export function useData(key, fn, opts = {}) {
  // Lewat jembatan Google: polling diperlambat 2x agar hemat kuota Apps Script.
  const o = isBridge() && typeof opts.refetchInterval === 'number' ? { ...opts, refetchInterval: opts.refetchInterval * 2 } : opts;
  const q = useQuery({ queryKey: key, queryFn: fn, ...o });
  return [q.data, q.error, () => q.refetch(), q.isLoading, q];
}

export function MonthPicker({ value, onChange, fmt }) {
  const [y, m] = value.split('-').map(Number);
  const shift = (n) => { const d = new Date(Date.UTC(y, m - 1 + n, 1)); onChange(d.toISOString().slice(0, 10)); };
  return (
    <div class="join">
      <button class="btn btn-sm join-item" onClick={() => shift(-1)} aria-label="Bulan sebelumnya"><ChevronLeft size={16} /></button>
      <span class="btn btn-sm join-item pointer-events-none min-w-36 font-bold">{fmt(value)}</span>
      <button class="btn btn-sm join-item" onClick={() => shift(1)} aria-label="Bulan berikutnya"><ChevronRight size={16} /></button>
    </div>
  );
}

// Lembar bawah / dialog (modal DaisyUI)
export function Sheet({ title, onClose, children, wide }) {
  return (
    <div class="modal modal-open modal-bottom sm:modal-middle" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div class={`modal-box max-h-[88vh] ${wide ? 'sm:max-w-4xl' : ''}`}>
        <div class="mb-2 flex items-center justify-between gap-2">
          <h3 class="font-bold">{title}</h3>
          <button class="btn btn-sm btn-circle btn-ghost" onClick={onClose} aria-label="Tutup"><X size={18} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Field({ label, id, children, hint }) {
  return (
    <fieldset class="fieldset py-1">
      <label class="fieldset-legend pb-1 text-sm font-normal text-base-content/70" for={id}>{label}</label>
      {children}
      {hint && <p class="label text-xs">{hint}</p>}
    </fieldset>
  );
}
