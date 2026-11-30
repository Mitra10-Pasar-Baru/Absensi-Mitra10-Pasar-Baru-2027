import { useEffect, useState } from 'preact/hooks';
import { back, go } from '../lib/router.js';
import { STATUS, initials } from '../lib/fmt.js';

export function Bar({ title, backTo, right }) {
  return (
    <div class="bar">
      {backTo !== undefined && <button class="back" onClick={() => (backTo ? go(backTo) : back())} aria-label="Kembali">‹ Kembali</button>}
      <b>{title}</b>
      {right}
    </div>
  );
}

export const Card = ({ children, class: c = '', ...rest }) => <div class={`card ${c}`} {...rest}>{children}</div>;
export const Pill = ({ kind = 'p-info', children }) => <span class={`pill ${kind}`}>{children}</span>;
export const StatusPill = ({ status }) => { const [l, k] = STATUS[status] || [status, 'p-info']; return <Pill kind={k}>{l}</Pill>; };
export const Avatar = ({ name, size = 40 }) => (
  <div class="avatar" style={{ width: size, height: size, fontSize: size * 0.36 }}>{initials(name)}</div>
);
export const Spinner = ({ label = 'Memuat…' }) => <div class="muted center pad"><span class="spin" /> {label}</div>;
export const ErrorBox = ({ error, onRetry }) => error ? (
  <div class="card err">{String(error.message || error)}{onRetry && <button class="link" onClick={onRetry}> Coba lagi</button>}</div>
) : null;
export const Empty = ({ children }) => <p class="muted center pad">{children}</p>;

export function Shift({ code, shifts }) {
  if (!code) return <span class="s s-none">·</span>;
  const s = shifts && shifts[code];
  return <span class={`s c-${(s && s.color) || 'gray'}`} title={s ? s.name : code}>{code}</span>;
}

let toastSet = null;
export function toast(msg, kind = '') { toastSet && toastSet({ msg, kind, t: Date.now() }); }
export function Toaster() {
  const [t, setT] = useState(null);
  toastSet = setT;
  useEffect(() => { if (!t) return; const h = setTimeout(() => setT(null), 2800); return () => clearTimeout(h); }, [t]);
  return <div class={`toast ${t ? 'on' : ''} ${t ? t.kind : ''}`} role="status">{t && t.msg}</div>;
}

// Data loader sederhana: const [data, err, reload, loading] = useLoad(fn, deps)
export function useLoad(fn, deps = []) {
  const [state, setState] = useState({ data: undefined, error: null, loading: true });
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    Promise.resolve().then(fn).then(
      (data) => alive && setState({ data, error: null, loading: false }),
      (error) => alive && setState({ data: undefined, error, loading: false }),
    );
    return () => { alive = false; };
  }, [...deps, n]);
  return [state.data, state.error, () => setN((x) => x + 1), state.loading];
}

export function MonthPicker({ value, onChange, fmt }) {
  const [y, m] = value.split('-').map(Number);
  const shift = (n) => { const d = new Date(Date.UTC(y, m - 1 + n, 1)); onChange(d.toISOString().slice(0, 10)); };
  return (
    <div class="monthpick">
      <button class="iconbtn" onClick={() => shift(-1)} aria-label="Bulan sebelumnya">‹</button>
      <b>{fmt(value)}</b>
      <button class="iconbtn" onClick={() => shift(1)} aria-label="Bulan berikutnya">›</button>
    </div>
  );
}
