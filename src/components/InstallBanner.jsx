import { useEffect, useState } from 'preact/hooks';
import { Smartphone, X } from 'lucide-preact';

// Banner "Tambahkan ke layar utama" (sama dengan Sales Center): muncul bila belum terpasang;
// "Nanti saja"/✕ menyembunyikan 7 hari. Bila Chrome belum memberi prompt otomatis, tampilkan langkah manual.
const KEY = 'a2hs-nanti-absensi';
const WEEK = 7 * 24 * 3600e3;
const standalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const snoozed = () => { try { return Date.now() - (+localStorage.getItem(KEY) || 0) < WEEK; } catch { return false; } };
const ua = navigator.userAgent;
const isIOS = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const inApp = /FBAN|FBAV|Instagram|Line\/|WhatsApp|; wv\)/i.test(ua);

export default function InstallBanner() {
  const [show, setShow] = useState(false);
  const [guide, setGuide] = useState(false);
  useEffect(() => {
    // Di dalam Sales Center (iframe) banner milik Sales Center yang dipakai.
    let framed = false; try { framed = window.self !== window.top; } catch { framed = true; }
    if (standalone() || framed) return undefined;
    const t = setTimeout(() => { if (!snoozed() && !standalone()) setShow(true); }, 1500);
    const done = () => setShow(false);
    window.addEventListener('appinstalled', done);
    return () => { clearTimeout(t); window.removeEventListener('appinstalled', done); };
  }, []);
  const later = () => { setShow(false); try { localStorage.setItem(KEY, String(Date.now())); } catch { /* */ } };
  const add = async () => {
    const d = window.__bip;
    if (d) {
      d.prompt();
      const c = await d.userChoice.catch(() => null);
      window.__bip = null;
      if (c && c.outcome === 'accepted') setShow(false); else later();
      return;
    }
    setShow(false); setGuide(true);
  };
  return (<>
    {show && (
      <div class="fixed inset-x-3 bottom-4 z-[70] mx-auto max-w-md rounded-2xl border border-base-300 bg-base-100 p-3.5 shadow-xl" role="dialog" aria-label="Tambahkan ke layar utama">
        <div class="flex items-center gap-3">
          <img src="icon-192.png" alt="" class="h-12 w-12 flex-none rounded-xl" />
          <div class="flex-1"><b>Tambahkan ke layar utama</b>
            <p class="text-xs text-base-content/60">Buka Absensi langsung dari ikon, layar penuh, lebih cepat dan tetap jalan saat sinyal lemah.</p></div>
          <button class="self-start text-base-content/50" aria-label="Tutup" onClick={later}><X size={18} /></button>
        </div>
        <div class="mt-3 flex gap-2">
          <button class="btn btn-sm flex-1" onClick={later}>Nanti saja</button>
          <button class="btn btn-sm btn-warning flex-[1.4] font-extrabold" onClick={add}><Smartphone size={16} /> Tambahkan</button>
        </div>
      </div>
    )}
    {guide && (
      <div class="fixed inset-0 z-[80] flex items-end justify-center bg-black/40" onClick={(e) => e.target === e.currentTarget && setGuide(false)}>
        <div class="w-full max-w-md rounded-t-2xl bg-base-100 p-5">
          <div class="flex items-center gap-3"><img src="icon-192.png" alt="" class="h-12 w-12 rounded-xl" />
            <div><b>Tambahkan ke layar utama</b><div class="text-xs text-base-content/60">{inApp ? 'Dibuka dari aplikasi lain' : isIOS ? 'iPhone · Safari' : 'Chrome'}</div></div></div>
          <ol class="mt-3 list-decimal space-y-1.5 pl-5 text-sm">
            {inApp ? (<><li>Ketuk menu <b>⋮</b> atau <b>…</b> di pojok kanan atas.</li><li>Pilih <b>Buka di browser</b> (Chrome / Safari).</li><li>Di browser, ketuk <b>Tambahkan</b> pada banner ini.</li></>)
              : isIOS ? (<><li>Buka halaman ini di <b>Safari</b>.</li><li>Ketuk tombol <b>Bagikan</b> (kotak dengan panah ke atas).</li><li>Pilih <b>Tambah ke Layar Utama</b>, lalu <b>Tambah</b>.</li></>)
              : (<><li>Ketuk menu <b>⋮</b> di pojok kanan atas Chrome.</li><li>Pilih <b>Instal aplikasi</b> atau <b>Tambahkan ke layar utama</b>.</li><li>Ketuk <b>Instal</b> / <b>Tambahkan</b>.</li></>)}
          </ol>
          <button class="btn btn-primary mt-4 w-full" onClick={() => setGuide(false)}>Mengerti</button>
        </div>
      </div>
    )}
  </>);
}
