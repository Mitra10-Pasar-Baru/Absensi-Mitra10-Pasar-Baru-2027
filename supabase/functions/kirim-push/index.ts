// Kirim notifikasi push dari antrean push_outbox ke HP karyawan (Web Push / VAPID).
// Dipanggil oleh trigger database (pg_net) setiap ada antrean baru; tidak menerima data dari luar.
import webpush from 'npm:web-push@3.6.7';
import { createClient } from 'npm:@supabase/supabase-js@2';

const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
// Kunci publik VAPID (sama dengan src/lib/push.js); kunci privat disimpan sebagai secret VAPID_PRIVATE.
const VAPID_PUBLIC = 'BOIkU4OmyoCtiOyfLZl6xuxOl2Yz-G7Wq2xVy-lkVPNfi8VQGBQGl5ow857J_UZrpTWdGobTHO-QcxSOIcNkxto';

type Sub = { id: number; endpoint: string; p256dh: string; auth: string };
type Item = { id: number; title: string; body: string; url: string; kind: string; subs: Sub[] };

async function kirim(it: Item) {
  // kind 'selesai' = pengganti notifikasi lama (tag sama) tanpa bunyi, mis. pendaftaran sudah diproses orang lain
  const payload = JSON.stringify({ title: it.title, body: it.body, url: it.url, tag: it.url, silent: it.kind === 'selesai' });
  const gone: number[] = [], ok: number[] = [], err: string[] = [];
  await Promise.all(it.subs.map(async (s) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 86400, urgency: 'high' });
      ok.push(s.id);
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) gone.push(s.id); else err.push(String(code ?? (e as Error).message).slice(0, 120));
    }
  }));
  const sukses = ok.length > 0 || (err.length === 0);
  await sb.rpc('push_done', { p_id: it.id, p_ok: sukses, p_error: err.join('; ') || null, p_gone: gone, p_ok_subs: ok });
}

Deno.serve(async () => {
  const priv = Deno.env.get('VAPID_PRIVATE');
  if (!priv) return new Response(JSON.stringify({ error: 'Secret VAPID_PRIVATE belum diisi' }), { status: 503 });
  webpush.setVapidDetails(Deno.env.get('VAPID_SUBJECT') ?? 'https://mitra10-pasar-baru.github.io/Sales-Center/absensi/', VAPID_PUBLIC, priv);
  let total = 0;
  for (let i = 0; i < 5; i++) {
    const { data, error } = await sb.rpc('push_claim', { p_limit: 50 });
    if (error) return new Response(JSON.stringify({ error: error.message }), { status: 500 });
    const items = (data ?? []) as Item[];
    if (!items.length) break;
    await Promise.all(items.map(kirim));
    total += items.length;
  }
  return new Response(JSON.stringify({ terkirim: total }), { headers: { 'Content-Type': 'application/json' } });
});
