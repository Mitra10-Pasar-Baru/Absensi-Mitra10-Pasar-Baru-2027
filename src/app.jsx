import { createContext } from 'preact';
import { lazy, Suspense } from 'preact/compat';
import { useContext, useEffect, useState } from 'preact/hooks';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Home as IHome, CalendarDays, FilePen, CheckCheck, Menu as IMenu, ShieldCheck } from 'lucide-preact';
import { configured, supabase, rpc, select } from './lib/supabase.js';
import { useRoute, match, go, keSalesCenter } from './lib/router.js';
import { Toaster, Spinner } from './components/ui.jsx';
import Guard from './components/Guard.jsx';

import Login from './pages/Login.jsx';
import Activate, { PENDING_CLAIM } from './pages/Activate.jsx';
import { Forgot } from './pages/Login.jsx';
import InstallBanner from './components/InstallBanner.jsx';

import Home from './pages/Home.jsx';
import MyQR from './pages/MyQR.jsx';
const Schedule = lazy(() => import('./pages/Schedule.jsx'));
const Requests = lazy(() => import('./pages/Requests.jsx'));
const RequestForm = lazy(() => import('./pages/Requests.jsx').then((m) => ({ default: m.RequestForm })));
const RequestDetail = lazy(() => import('./pages/Requests.jsx').then((m) => ({ default: m.RequestDetail })));
const Approvals = lazy(() => import('./pages/Approvals.jsx'));
const ApprovalScan = lazy(() => import('./pages/Approvals.jsx').then((m) => ({ default: m.ApprovalScan })));
const ApprovalDetail = lazy(() => import('./pages/Approvals.jsx').then((m) => ({ default: m.ApprovalDetail })));
const Team = lazy(() => import('./pages/Team.jsx'));
const BelumDatang = lazy(() => import('./pages/BelumDatang.jsx'));
const LaporanHariIni = lazy(() => import('./pages/LaporanHariIni.jsx'));
const Report = lazy(() => import('./pages/Report.jsx'));
const LpPintu = lazy(() => import('./pages/LpPintu.jsx'));
const LpDoor = lazy(() => import('./pages/LpDoor.jsx'));
const Export = lazy(() => import('./pages/admin/Export.jsx'));
import Menu from './pages/Menu.jsx';
import Notif from './pages/Notif.jsx';
import { syncPush } from './lib/push.js';
const UploadSchedule = lazy(() => import('./pages/UploadSchedule.jsx'));
const TlRequestPage = lazy(() => import('./pages/TlSchedule.jsx'));
const Employees = lazy(() => import('./pages/admin/Employees.jsx'));
const EmployeeEdit = lazy(() => import('./pages/admin/Employees.jsx').then((m) => ({ default: m.EmployeeEdit })));
const PwResetPage = lazy(() => import('./pages/PwReset.jsx'));
const ActivationSlips = lazy(() => import('./pages/admin/Employees.jsx').then((m) => ({ default: m.ActivationSlips })));
const IdCards = lazy(() => import('./pages/admin/Employees.jsx').then((m) => ({ default: m.IdCards })));
const ScheduleEditor = lazy(() => import('./pages/admin/ScheduleEditor.jsx'));
const Devices = lazy(() => import('./pages/admin/Devices.jsx'));
const Audit = lazy(() => import('./pages/admin/Audit.jsx'));
const Settings = lazy(() => import('./pages/admin/Settings.jsx'));
const Kiosk = lazy(() => import('./pages/Kiosk.jsx'));
const Daftar = lazy(() => import('./pages/Daftar.jsx'));
const DaftarStatus = lazy(() => import('./pages/Daftar.jsx').then((m) => ({ default: m.DaftarStatus })));
const Pendaftaran = lazy(() => import('./pages/Pendaftaran.jsx'));

const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);

const lead = (p) => p.has_subordinates || p.is_admin;
const ROUTES = [
  ['/', Home],
  ['/qr', MyQR],
  ['/jadwal', Schedule],
  ['/jadwal/upload', UploadSchedule, (p) => p.can_edit_schedule],
  ['/jadwal-tl/:id', TlRequestPage, (p) => p.can_edit_schedule],
  ['/pengajuan', Requests],
  ['/pengajuan/baru', RequestForm],
  ['/pengajuan/:id', RequestDetail],
  ['/approval', Approvals, lead],
  ['/approval/scan', ApprovalScan, lead],
  ['/approval/:id', ApprovalDetail, lead],
  ['/tim', Team, lead],
  ['/belum-datang', BelumDatang, lead],
  ['/laporan-hari-ini', LaporanHariIni, lead],
  ['/pendaftaran', Pendaftaran, (p) => lead(p) || p.role === 'team_leader'],
  ['/rekap', Report, lead],
  ['/lp', LpPintu, (p) => p.can_lp_report],
  ['/menu', Menu],
  ['/notifikasi', Notif],
  ['/admin/karyawan', Employees, (p) => p.is_admin],
  ['/admin/karyawan/:id', EmployeeEdit, (p) => p.is_admin],
  ['/admin/kartu', IdCards, (p) => p.is_admin],
  ['/admin/slip', ActivationSlips, (p) => p.is_admin],
  ['/reset/:id', PwResetPage, lead],
  ['/admin/jadwal', ScheduleEditor, (p) => p.can_edit_schedule],
  ['/admin/tablet', Devices, (p) => p.is_admin],
  ['/admin/audit', Audit, (p) => p.can_audit],
  ['/admin/pengaturan', Settings, (p) => p.is_admin],
  ['/admin/tarik', Export, (p) => p.can_export],
];

// Akun login tapi belum tersambung ke data karyawan. Bila aktivasi di perangkat ini baru saja
// terputus (halaman termuat ulang sebelum penyambungan), sambungkan otomatis.
function NotLinked({ err }) {
  const [state, setState] = useState(() => { try { return sessionStorage.getItem(PENDING_CLAIM) ? 'menyambung' : 'gagal'; } catch { return 'gagal'; } });
  useEffect(() => {
    if (state !== 'menyambung') return;
    let pc; try { pc = JSON.parse(sessionStorage.getItem(PENDING_CLAIM)); } catch { pc = null; }
    if (!pc) { setState('gagal'); return; }
    rpc('claim_account', { p_nik: pc.nik, p_code: pc.code })
      .then(() => { try { sessionStorage.removeItem(PENDING_CLAIM); } catch { /* abaikan */ } location.hash = '/'; location.reload(); })
      .catch(() => { try { sessionStorage.removeItem(PENDING_CLAIM); } catch { /* abaikan */ } setState('gagal'); });
  }, [state]);
  if (state === 'menyambung') return <Centered title="Menyelesaikan aktivasi…"><Spinner /></Centered>;
  return (
    <Centered title="Akun belum terhubung">
      <p>{err ? err.message : 'Akun ini belum terhubung ke data karyawan atau sudah dinonaktifkan.'}</p>
      <p class="mt-2 text-sm text-base-content/70">Bila Anda baru saja aktivasi: ketuk Keluar, lalu ulangi <b>Aktivasi akun</b> dengan NIK, kode, dan <b>kata sandi yang sama</b>. Bila masih gagal, hubungi HR.</p>
      <button class="btn btn-primary mt-4 w-full" onClick={() => supabase.auth.signOut()}>Keluar</button>
    </Centered>
  );
}

function Tabs({ path, profile, pending }) {
  const tabs = profile.lp_pintu ? [['/lp', 'Rekap LP', ShieldCheck]]
    : [['/', 'Beranda', IHome], ['/jadwal', 'Jadwal', CalendarDays], ['/pengajuan', 'Pengajuan', FilePen]];
  if (!profile.lp_pintu && lead(profile)) tabs.push(['/approval', 'Approval', CheckCheck]);
  tabs.push(['/menu', 'Menu', IMenu]);
  const active = (t) => (t === '/' ? path === '/' : path === t || path.startsWith(t + '/'));
  return (
    <div class="dock dock-sm z-30 border-t border-base-300 bg-base-100 noprint">
      {tabs.map(([p, l, I]) => (
        <a href={`#${p}`} class={active(p) ? 'dock-active text-primary' : 'text-base-content/60'}>
          <span class="indicator">
            {p === '/approval' && pending > 0 && <span class="indicator-item badge badge-error badge-xs">{pending}</span>}
            <I size={20} />
          </span>
          <span class="dock-label">{l}</span>
        </a>
      ))}
    </div>
  );
}

function Centered({ title, children }) {
  return <div class="mx-auto max-w-md p-6"><h1 class="mb-2 text-xl font-bold">{title}</h1>{children}</div>;
}

const NotConfigured = () => (
  <Centered title="Absensi belum terhubung">
    <p>Aplikasi ini belum dihubungkan ke database Supabase. Isi <code>VITE_SUPABASE_URL</code> dan <code>VITE_SUPABASE_ANON_KEY</code>
      (lihat README), lalu bangun ulang aplikasi.</p>
  </Centered>
);

const SHIFT_ORDER = ['P', 'S', 'M', 'LB', 'BTG', 'L', 'C', 'SK', 'I'];

const PROFIL_KEY = 'absensi-profil';

export default function App() {
  const route = useRoute();
  const qc = useQueryClient();
  const [session, setSession] = useState(undefined);

  useEffect(() => {
    if (!configured) return;
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => {
      setSession(s);
      if (!s) { qc.clear(); try { localStorage.removeItem(PROFIL_KEY); } catch { /* abaikan */ } }
    });
    return () => data.subscription.unsubscribe();
  }, []);
  const uid = session && session.user && session.user.id;

  const prof = useQuery({
    queryKey: ['profile', uid], enabled: !!uid, staleTime: 60_000,
    queryFn: async () => {
      const [p, sh] = await Promise.all([rpc('my_profile'), select(supabase.from('shifts').select('*'))]);
      sh.sort((a, b) => ((SHIFT_ORDER.indexOf(a.code) + 1) || 99) - ((SHIFT_ORDER.indexOf(b.code) + 1) || 99));
      return { p, shifts: Object.fromEntries(sh.map((s) => [s.code, s])) };
    },
  });
  const profile = prof.data && prof.data.p;
  // Ringkasan akun untuk banner akun di Sales Center (satu domain, dibaca dari localStorage).
  useEffect(() => {
    if (!profile || !uid) return;
    try {
      localStorage.setItem(PROFIL_KEY, JSON.stringify({ uid, nik: profile.nik, name: profile.name, role_label: profile.role_label, department: profile.department || '' }));
    } catch { /* abaikan */ }
  }, [profile && profile.id, uid]);
  // Notifikasi push: pastikan HP ini tercatat untuk akun yang sedang masuk; ketukan notifikasi membuka halamannya.
  useEffect(() => { if (profile && profile.id && !profile.lp_pintu) syncPush(); }, [profile && profile.id]);
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const on = (e) => { if (e.data && e.data.type === 'buka' && e.data.hash) location.hash = e.data.hash.replace(/^#/, ''); };
    navigator.serviceWorker.addEventListener('message', on);
    return () => navigator.serviceWorker.removeEventListener('message', on);
  }, []);
  const appr = useQuery({
    queryKey: ['approvals'], enabled: !!profile && lead(profile), refetchInterval: 60_000,
    queryFn: () => rpc('my_approvals'),
  });
  const pwp = useQuery({ queryKey: ['pw-pending'], enabled: !!profile && lead(profile), refetchInterval: 60_000, queryFn: () => rpc('pw_reset_pending_v2') });
  const tlp = useQuery({
    queryKey: ['tl-pending'], enabled: !!profile && lead(profile) && profile.role !== 'team_leader', refetchInterval: 60_000,
    queryFn: () => rpc('tl_schedule_pending'),
  });
  const pulp = useQuery({
    queryKey: ['pulang-pending'], enabled: !!profile && !profile.lp_pintu && (profile.role !== 'staff' || profile.has_subordinates), refetchInterval: 60_000,
    queryFn: () => rpc('pulang_pending'),
  });
  const regp = useQuery({
    queryKey: ['reg-count'], enabled: !!profile && !profile.lp_pintu && (lead(profile) || profile.role === 'team_leader'), refetchInterval: 60_000,
    queryFn: () => rpc('reg_pending_count'),
  });

  if (route.path.startsWith('/kiosk')) return configured ? <Suspense fallback={<Spinner />}><Kiosk query={route.query} /><Toaster /></Suspense> : <NotConfigured />;
  if (!configured) return <NotConfigured />;
  // Form daftar karyawan: publik, tanpa login (juga bila HP sedang login akun lain).
  if (route.path === '/daftar' || route.path === '/daftar/status') {
    const P = route.path === '/daftar' ? Daftar : DaftarStatus;
    return <Guard key={route.path}><Suspense fallback={<Spinner />}><P query={route.query} /></Suspense><Toaster /></Guard>;
  }
  if (session === undefined) return <Spinner />;
  if (!session) return <>{route.path === '/aktivasi' ? <Activate query={route.query} /> : route.path === '/lupa' ? <Forgot /> : <Login />}<Toaster /><InstallBanner /></>;
  if (prof.isLoading) return <Spinner />;
  if (prof.error || !profile) {
    return <NotLinked err={prof.error} />;
  }
  if (route.path === '/aktivasi' || route.path === '/login' || route.path === '/lupa') { go(profile.lp_pintu ? '/lp' : '/'); return null; }
  // Akun LP-PK (akun bersama di HP pintu) hanya membuka rekap LP dan menu.
  if (profile.lp_pintu && route.path !== '/lp' && route.path !== '/menu') { go('/lp'); return null; }

  // Dibuka di luar Sales Center: kembali ke Sales Center (banner MITRA10 di atas).
  if (!profile.lp_pintu && keSalesCenter()) return <Spinner />;

  // Tablet pintu LP-PK: layar penuh landscape tanpa menu bawah.
  if (profile.lp_pintu && route.path === '/lp') {
    return (
      <Ctx.Provider value={{ profile, shifts: prof.data.shifts, pending: 0, reloadProfile: () => qc.invalidateQueries({ queryKey: ['profile'] }) }}>
        <Guard><Suspense fallback={<Spinner />}><LpDoor /></Suspense></Guard><Toaster /><InstallBanner />
      </Ctx.Provider>
    );
  }

  let Page = null, params = {};
  for (const [pat, C, allow] of ROUTES) {
    const m = match(pat, route.path);
    if (m) { if (!allow || allow(profile)) { Page = C; params = m; } break; }
  }
  const wide = route.path.startsWith('/admin') || route.path === '/rekap' || route.path === '/tim' || route.path === '/laporan-hari-ini' || route.path === '/lp';
  const pending = (appr.data ? appr.data.length : 0) + (tlp.data ? tlp.data.length : 0) + (pwp.data ? pwp.data.length : 0) + (regp.data || 0) + (pulp.data ? pulp.data.length : 0);
  const ctx = {
    profile, shifts: prof.data.shifts, pending,
    reloadProfile: () => qc.invalidateQueries({ queryKey: ['profile'] }),
  };

  return (
    <Ctx.Provider value={ctx}>
      <div class={`mx-auto min-h-screen pb-20 ${wide ? 'max-w-6xl' : 'max-w-xl'}`}>
        <main>
          {Page ? <Guard key={route.path}><Suspense fallback={<Spinner />}><Page params={params} query={route.query} /></Suspense></Guard> : (
            <Centered title="Halaman tidak tersedia">
              <p class="text-base-content/60">Halaman ini tidak ada atau tidak sesuai peran Anda.</p>
              <a class="btn btn-primary mt-4 w-full" href="#/">Ke Beranda</a>
            </Centered>
          )}
        </main>
        {route.path !== '/admin/kartu' && route.path !== '/admin/slip' && <Tabs path={route.path} profile={profile} pending={pending} />}
      </div>
      <Toaster />
      <InstallBanner />
    </Ctx.Provider>
  );
}
