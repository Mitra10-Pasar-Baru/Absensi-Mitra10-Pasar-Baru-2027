/**
 * Jembatan Absensi Mitra10 Pasar Baru
 * Meneruskan permintaan aplikasi Absensi ke server data (Supabase) lewat server Google,
 * untuk jaringan yang memblokir supabase.co (mis. WiFi kantor).
 * Hanya meneruskan ke server Absensi di bawah ini; tidak menyimpan data apa pun.
 */
var SB = 'https://yxflpclvhoxjimeftmmr.supabase.co';
var JALUR_BOLEH = /^\/(auth|rest)\/v1\//;
var METODE = { GET: 'get', POST: 'post', PATCH: 'patch', PUT: 'put', DELETE: 'delete' };

function doPost(e) {
  try {
    var q = JSON.parse(e.postData.contents);
    if (!JALUR_BOLEH.test(q.p || '')) return kirim_(400, { 'content-type': 'application/json' }, '{"message":"Jalur tidak diizinkan"}');
    var m = METODE[String(q.m || 'GET').toUpperCase()];
    if (!m) return kirim_(405, { 'content-type': 'application/json' }, '{"message":"Metode tidak didukung"}');
    var h = q.h || {};
    var opt = { method: m, headers: {}, muteHttpExceptions: true, followRedirects: false };
    Object.keys(h).forEach(function (k) { if (k !== 'content-type' && k !== 'content-length') opt.headers[k] = h[k]; });
    if (q.b !== null && q.b !== undefined && m !== 'get') { opt.payload = q.b; opt.contentType = h['content-type'] || 'application/json'; }
    var r = UrlFetchApp.fetch(SB + q.p, opt);
    var rh = r.getHeaders(), keep = {};
    Object.keys(rh).forEach(function (k) {
      var l = k.toLowerCase();
      if (l === 'content-type' || l === 'content-range' || l === 'preference-applied') keep[l] = String(rh[k]);
    });
    return kirim_(r.getResponseCode(), keep, r.getContentText());
  } catch (err) {
    return kirim_(502, { 'content-type': 'application/json' }, JSON.stringify({ message: 'Jembatan gagal: ' + err }));
  }
}

function doGet() {
  return ContentService.createTextOutput(JSON.stringify({ ok: true, jembatan: 'absensi-mitra10-pasar-baru' }))
    .setMimeType(ContentService.MimeType.JSON);
}

function kirim_(status, headers, body) {
  return ContentService.createTextOutput(JSON.stringify({ status: status, headers: headers, body: body }))
    .setMimeType(ContentService.MimeType.JSON);
}

// Jalankan sekali dari editor (pilih fungsi ini lalu Run) untuk memberi izin akses internet.
function ujiKoneksi() {
  var r = UrlFetchApp.fetch(SB + '/auth/v1/health', { headers: { apikey: 'sb_publishable_ReuAu3bny6FMqfeG8ZcfxA_UE8_g7zD' }, muteHttpExceptions: true });
  Logger.log('Server data: HTTP ' + r.getResponseCode());
}
