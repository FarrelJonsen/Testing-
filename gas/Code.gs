/**
 * Gudang SYR — API sinkron Google Sheets (Google Apps Script)
 *
 * Cara pasang (ringkas, lihat SETUP-GOOGLE-SHEETS.md):
 *  1. Buat Google Sheet baru → Extensions → Apps Script → hapus isi Code.gs → tempel file ini → Simpan.
 *  2. Pilih fungsi `setup` → Run → izinkan akses. Kunci akses pertama muncul di tab "Akses".
 *  3. Deploy → New deployment → Web app: Execute as "Me", Who has access "Anyone" → Deploy → salin URL.
 *  4. Di aplikasi: tab Data → Sinkron Google Sheets → tempel URL + kunci akses → Hubungkan.
 *
 * Keamanan: URL web app bisa dipanggil siapa saja, tetapi setiap permintaan WAJIB membawa kunci akses
 * yang terdaftar & aktif di tab "Akses". Tanpa kunci valid → AKSES_DITOLAK (tidak ada data yang dikirim).
 * Cabut akses seseorang: ubah kolom "Aktif" menjadi TIDAK (atau hapus barisnya).
 */

var APP = 'gudang-syr';
var TABS = {
  Produk: ['SKU', 'Nama', 'Model', 'Warna', 'Stok Min', 'Stok Sekarang', 'Diubah'],
  Transaksi: ['Resi', 'Platform', 'Tanggal Keluar', 'Waktu (lokal)', 'Isi', 'Qty', 'Status', 'Tgl Batal', 'Catatan Batal', 'Tgl Retur', 'Diubah'],
  Retur: ['Resi', 'Tanggal', 'Waktu (lokal)', 'Platform', 'Isi', 'Qty', 'Kondisi', 'Terverifikasi', 'Catatan'],
  Riwayat: ['ID', 'Tanggal', 'Waktu (lokal)', 'SKU', 'Jenis', 'Jumlah', 'Platform', 'Resi', 'Catatan'],
  Kode: ['Jenis', 'Kode', 'Nama'],
  Pengaturan: ['Kunci', 'Nilai'],
};
// Kolom angka (indeks 0-based); kolom lain disimpan sebagai teks agar resi/tanggal tidak diubah Sheets
var NUMERIC = { Produk: [4, 5], Transaksi: [5], Retur: [5], Riwayat: [5], Kode: [], Pengaturan: [] };
var AKSES = ['Nama', 'Kunci', 'Aktif', 'Terakhir dipakai'];

// ---------------------------------------------------------------- menu & setup
function onOpen() {
  SpreadsheetApp.getUi().createMenu('Gudang SYR')
    .addItem('1. Siapkan sheet (setup)', 'setup')
    .addItem('Buat kunci akses baru', 'newKey')
    .addToUi();
}

function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(TABS).forEach(function (name) { ensureSheet_(ss, name, TABS[name]); });
  var ak = ensureSheet_(ss, 'Akses', AKSES);
  var created = '';
  if (ak.getLastRow() < 2) {
    created = randomKey_();
    ak.getRange(2, 1, 1, 4).setNumberFormat('@').setValues([['Pemilik', created, 'YA', '']]);
  }
  var msg = 'Sheet siap.\n\n' + (created ? 'Kunci akses Pemilik: ' + created + '\n(tersimpan di tab "Akses")\n\n' : '') +
    'Langkah berikutnya: Deploy → New deployment → Web app (Execute as: Me, Who has access: Anyone).';
  try { SpreadsheetApp.getUi().alert(msg); } catch (e) { Logger.log(msg); }
}

function newKey() {
  var ui = SpreadsheetApp.getUi();
  var r = ui.prompt('Kunci akses baru', 'Nama orang / perangkat (mis. "Tablet gudang" atau "Rina"):', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  var name = r.getResponseText() || 'Tanpa nama';
  var k = randomKey_();
  var ak = ensureSheet_(SpreadsheetApp.getActiveSpreadsheet(), 'Akses', AKSES);
  ak.getRange(ak.getLastRow() + 1, 1, 1, 4).setNumberFormat('@').setValues([[name, k, 'YA', '']]);
  ui.alert('Kunci untuk ' + name + ':\n\n' + k + '\n\nBerikan kunci ini hanya ke orang tersebut.\nCabut akses: ubah kolom "Aktif" menjadi TIDAK.');
}

function randomKey_() { return Utilities.getUuid().replace(/-/g, '').slice(0, 20).toUpperCase(); }

function ensureSheet_(ss, name, head) {
  var sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

// ---------------------------------------------------------------- HTTP
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function doGet() { return json_({ ok: true, app: APP, info: 'API Gudang SYR aktif. Gunakan dari aplikasi.' }); }

function doPost(e) {
  var req;
  try { req = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: 'Permintaan tidak valid' }); }
  var user = auth_(String(req.key || ''));
  if (!user) return json_({ ok: false, error: 'AKSES_DITOLAK' });
  var props = PropertiesService.getScriptProperties();
  var ver = function () { return Number(props.getProperty('version') || 0); };

  if (req.action === 'ping') return json_({ ok: true, app: APP, name: user, version: ver() });
  if (req.action === 'pull') return json_({ ok: true, name: user, version: ver(), data: readAll_() });
  if (req.action === 'push') {
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(25000)) return json_({ ok: false, error: 'Server sibuk, coba lagi' });
    try {
      // Optimistic locking: tolak jika ada perangkat lain yang menulis sejak data ini diambil
      if (Number(req.baseVersion) !== ver()) return json_({ ok: false, conflict: true, version: ver() });
      writeAll_(req.data || {});
      var v = ver() + 1;
      props.setProperty('version', String(v));
      return json_({ ok: true, version: v });
    } finally { lock.releaseLock(); }
  }
  return json_({ ok: false, error: 'Aksi tidak dikenal' });
}

function auth_(key) {
  if (key.length < 12) return null;
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Akses');
  if (!sh || sh.getLastRow() < 2) return null;
  var rows = sh.getRange(2, 1, sh.getLastRow() - 1, 4).getValues();
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i][1]).trim() === key && String(rows[i][2]).trim().toUpperCase() === 'YA') {
      var last = String(rows[i][3] || '');
      var now = new Date().toISOString();
      // catat waktu pakai (paling sering tiap 10 menit agar hemat kuota)
      if (!last || new Date(now) - new Date(last) > 10 * 60 * 1000 || isNaN(new Date(last))) {
        sh.getRange(i + 2, 4).setNumberFormat('@').setValue(now);
      }
      return String(rows[i][0] || 'Pengguna');
    }
  }
  return null;
}

// ---------------------------------------------------------------- baca / tulis
function isi_(items) { return (items || []).map(function (i) { return i.sku + ' x' + i.qty; }).join('; '); }
function qty_(items) { return (items || []).reduce(function (n, i) { return n + Number(i.qty || 0); }, 0); }
function parseIsi_(v) {
  return String(v || '').split(';').map(function (x) { return x.trim(); }).filter(String).map(function (x) {
    var m = x.match(/^(.+)\s+x(\d+)$/i);
    return m ? { sku: m[1].trim(), qty: Number(m[2]) } : { sku: x, qty: 1 };
  });
}
function str_(v) { return v === null || v === undefined ? '' : (v instanceof Date ? v.toISOString() : String(v)); }
function nul_(v) { var s = str_(v); return s === '' ? null : s; }
function safe_(v) { var s = str_(v); return /^[=+]/.test(s) ? "'" + s : s; } // cegah teks dibaca sebagai rumus

function writeAll_(d) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var tz = ss.getSpreadsheetTimeZone();
  var loc = function (iso) { return iso ? Utilities.formatDate(new Date(iso), tz, 'dd/MM/yyyy HH:mm') : ''; };
  var stock = {};
  (d.ledger || []).forEach(function (e) { stock[e.sku] = (stock[e.sku] || 0) + Number(e.qty || 0); });

  put_(ss, 'Produk', (d.products || []).map(function (p) {
    return [p.sku, p.name, p.model, p.color, Number(p.minStock || 0), stock[p.sku] || 0, p.updatedAt || ''];
  }));
  put_(ss, 'Transaksi', (d.orders || []).map(function (o) {
    return [o.resi, o.platform, o.createdAt, loc(o.createdAt), isi_(o.items), qty_(o.items), o.status,
      o.cancelledAt || '', o.cancelNote || '', o.returnedAt || '', o.updatedAt || ''];
  }));
  put_(ss, 'Retur', (d.returns || []).map(function (r) {
    return [r.resi, r.at, loc(r.at), r.platform, isi_(r.items), qty_(r.items), r.condition, r.verified ? 'YA' : 'TIDAK', r.note || ''];
  }));
  put_(ss, 'Riwayat', (d.ledger || []).map(function (e) {
    return [e.id, e.at, loc(e.at), e.sku, e.type, Number(e.qty || 0), e.platform || '', e.resi || '', e.note || ''];
  }));
  var kode = [];
  Object.keys(d.models || {}).forEach(function (k) { kode.push(['MODEL', k, d.models[k]]); });
  Object.keys(d.colors || {}).forEach(function (k) { kode.push(['WARNA', k, d.colors[k]]); });
  put_(ss, 'Kode', kode);
  put_(ss, 'Pengaturan', [
    ['rules', JSON.stringify(d.rules || [])],
    ['label', JSON.stringify(d.label || {})],
    ['settingsAt', d.settingsAt || ''],
    ['deleted', JSON.stringify(d.deleted || {})],
  ]);
}

function put_(ss, name, rows) {
  var head = TABS[name];
  var sh = ensureSheet_(ss, name, head);
  var last = sh.getLastRow();
  if (last > 1) sh.getRange(2, 1, last - 1, head.length).clearContent();
  if (!rows.length) return;
  var numeric = NUMERIC[name];
  for (var c = 0; c < head.length; c++) {
    sh.getRange(2, c + 1, rows.length, 1).setNumberFormat(numeric.indexOf(c) >= 0 ? '0' : '@');
  }
  sh.getRange(2, 1, rows.length, head.length).setValues(rows.map(function (r) {
    return r.map(function (v, c) { return numeric.indexOf(c) >= 0 ? Number(v || 0) : safe_(v); });
  }));
}

function rows_(ss, name) {
  var sh = ss.getSheetByName(name);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, TABS[name].length).getValues()
    .filter(function (r) { return str_(r[0]) !== ''; });
}

function readAll_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var models = {}, colors = {};
  rows_(ss, 'Kode').forEach(function (r) {
    var t = str_(r[0]).toUpperCase();
    if (t === 'MODEL') models[str_(r[1])] = str_(r[2]);
    if (t === 'WARNA') colors[str_(r[1])] = str_(r[2]);
  });
  var conf = {};
  rows_(ss, 'Pengaturan').forEach(function (r) { conf[str_(r[0])] = str_(r[1]); });
  var parse = function (s, def) { try { return s ? JSON.parse(s) : def; } catch (e) { return def; } };
  return {
    version: 2,
    models: models,
    colors: colors,
    products: rows_(ss, 'Produk').map(function (r) {
      return { sku: str_(r[0]), name: str_(r[1]), model: str_(r[2]), color: str_(r[3]), minStock: Number(r[4] || 0), updatedAt: nul_(r[6]) };
    }),
    orders: rows_(ss, 'Transaksi').map(function (r) {
      return { resi: str_(r[0]), platform: str_(r[1]), createdAt: str_(r[2]), items: parseIsi_(r[4]), status: str_(r[6]),
        cancelledAt: nul_(r[7]), cancelNote: str_(r[8]), returnedAt: nul_(r[9]), updatedAt: nul_(r[10]) };
    }),
    returns: rows_(ss, 'Retur').map(function (r) {
      return { resi: str_(r[0]), at: str_(r[1]), platform: str_(r[3]), items: parseIsi_(r[4]), condition: str_(r[6]),
        verified: str_(r[7]).toUpperCase() === 'YA', note: str_(r[8]) };
    }),
    ledger: rows_(ss, 'Riwayat').map(function (r) {
      return { id: str_(r[0]), at: str_(r[1]), sku: str_(r[3]), type: str_(r[4]), qty: Number(r[5] || 0),
        platform: nul_(r[6]), resi: nul_(r[7]), note: str_(r[8]) };
    }),
    rules: parse(conf.rules, []),
    label: parse(conf.label, { w: 50, h: 30 }),
    settingsAt: conf.settingsAt || null,
    deleted: parse(conf.deleted, { products: {} }),
  };
}
