// MODE DEMO SAJA: penanda simulasi + tombol ganti akun dan reset data.
import { render } from 'preact';
import { useState } from 'preact/hooks';
import { supabase } from '../lib/supabase.js';

function Bar() {
  const [open, setOpen] = useState(false);
  const out = async () => { setOpen(false); await supabase.auth.signOut(); location.hash = '#/'; };
  const kiosk = () => { setOpen(false); location.hash = '#/kiosk'; };
  const reset = () => import('./backend.js').then((m) => m.resetDemo());
  return (
    <div class="fixed right-2 top-2 z-[60] flex flex-col items-end gap-1 print:hidden">
      <button class="badge badge-warning cursor-pointer gap-1 font-semibold shadow" onClick={() => setOpen(!open)}>SIMULASI ▾</button>
      {open && (
        <div class="card card-border w-56 bg-base-100 p-2 text-sm shadow-lg">
          <button class="btn btn-ghost btn-sm justify-start" onClick={out}>Ganti akun / peran</button>
          <button class="btn btn-ghost btn-sm justify-start" onClick={kiosk}>Tablet pintu (scan absen)</button>
          <button class="btn btn-ghost btn-sm justify-start text-error" onClick={reset}>Reset data contoh</button>
        </div>
      )}
    </div>
  );
}

export function mount() {
  const el = document.createElement('div');
  document.body.appendChild(el);
  render(<Bar />, el);
}
