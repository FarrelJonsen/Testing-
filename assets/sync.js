/*
 * Sinkron Google Sheets — fungsi murni (merge) + panggilan API.
 *
 * Prinsip: setiap perangkat menyimpan salinan lengkap; saat sinkron, data lokal & data Sheet DIGABUNG
 * (bukan ditimpa), lalu hasilnya ditulis ke Sheet dengan optimistic locking (versi).
 *  - Riwayat stok (ledger): gabungan semua entri (berdasar ID unik)
 *  - Produk: versi terbaru menang (updatedAt); hapus produk memakai "tombstone"
 *  - Transaksi per resi: status terbaru menang; jika resi sama di-scan di 2 perangkat → scan pertama dipakai
 *  - Retur per resi: yang pertama dipakai
 *  - Entri riwayat milik transaksi/retur yang "kalah" dibuang agar stok tidak terpotong dua kali
 */
(function (global) {
  'use strict';
  const S = (v) => (v === undefined || v === null || v === '' ? null : String(v));
  const T = (v) => (v === undefined || v === null ? '' : String(v));
  const N = (v) => Number(v) || 0;
  const items = (a) => (a || []).map((i) => ({ sku: String(i.sku), qty: N(i.qty) }));
  const desc = (k) => (a, b) => (a[k] < b[k] ? 1 : a[k] > b[k] ? -1 : 0);

  /** Bentuk kanonik db: field & tipe seragam supaya bisa dibandingkan. */
  function canon(d) {
    d = d || {};
    return {
      version: 2,
      models: { ...(d.models || {}) },
      colors: { ...(d.colors || {}) },
      products: (d.products || []).map((p) => ({ sku: String(p.sku), name: T(p.name), model: T(p.model), color: T(p.color), minStock: N(p.minStock), updatedAt: S(p.updatedAt) })),
      ledger: (d.ledger || []).map((e) => ({ id: String(e.id), at: T(e.at), sku: String(e.sku), type: String(e.type), qty: N(e.qty), platform: S(e.platform), resi: S(e.resi), note: T(e.note) })),
      orders: (d.orders || []).map((o) => ({ resi: String(o.resi), platform: T(o.platform), createdAt: T(o.createdAt), items: items(o.items), status: T(o.status),
        cancelledAt: S(o.cancelledAt), cancelNote: T(o.cancelNote), returnedAt: S(o.returnedAt), updatedAt: S(o.updatedAt) })),
      returns: (d.returns || []).map((r) => ({ resi: String(r.resi), at: T(r.at), platform: T(r.platform), items: items(r.items), condition: T(r.condition), verified: !!r.verified, note: T(r.note) })),
      rules: (d.rules || []).map((r) => ({ prefix: String(r.prefix), platform: String(r.platform) })),
      label: { w: N(d.label && d.label.w) || 50, h: N(d.label && d.label.h) || 30 },
      settingsAt: S(d.settingsAt),
      deleted: { products: { ...((d.deleted && d.deleted.products) || {}) } },
    };
  }

  /** Gabungkan dua db kanonik. Hasil: { db, conflicts: [resi...] } */
  function merge(local, remote) {
    local = canon(local); remote = canon(remote);
    const conflicts = [];
    const out = { version: 2 };
    out.models = Object.assign({}, remote.models, local.models);
    out.colors = Object.assign({}, remote.colors, local.colors);

    // tombstone produk: ambil waktu hapus terbaru
    const tomb = { ...remote.deleted.products };
    for (const [k, v] of Object.entries(local.deleted.products)) if (!tomb[k] || v > tomb[k]) tomb[k] = v;
    out.deleted = { products: tomb };

    // produk: urutan Sheet dulu, lalu produk baru lokal; versi terbaru menang
    const pm = new Map();
    for (const p of remote.products) pm.set(p.sku, p);
    for (const p of local.products) { const r = pm.get(p.sku); if (!r || T(p.updatedAt) > T(r.updatedAt)) pm.set(p.sku, p); }
    out.products = [...new Set([...remote.products.map((p) => p.sku), ...local.products.map((p) => p.sku)])]
      .map((s) => pm.get(s)).filter((p) => !(tomb[p.sku] && tomb[p.sku] >= T(p.updatedAt)));

    // transaksi per resi
    const om = new Map();
    for (const o of remote.orders) om.set(o.resi, o);
    for (const o of local.orders) {
      const r = om.get(o.resi);
      if (!r) om.set(o.resi, o);
      else if (r.createdAt !== o.createdAt) { if (o.createdAt < r.createdAt) om.set(o.resi, o); conflicts.push(o.resi); }
      else if (T(o.updatedAt || o.createdAt) > T(r.updatedAt || r.createdAt)) om.set(o.resi, o);
    }
    out.orders = [...om.values()].sort((a, b) => desc('createdAt')(a, b) || (a.resi < b.resi ? -1 : 1));

    // retur per resi: yang pertama
    const rm = new Map();
    for (const r of [...remote.returns, ...local.returns]) { const x = rm.get(r.resi); if (!x || r.at < x.at) rm.set(r.resi, r); }
    out.returns = [...rm.values()].sort((a, b) => desc('at')(a, b) || (a.resi < b.resi ? -1 : 1));

    // riwayat: gabungan, lalu buang entri milik transaksi/retur yang tidak dipakai
    const lm = new Map();
    for (const e of [...remote.ledger, ...local.ledger]) if (!lm.has(e.id)) lm.set(e.id, e);
    out.ledger = [...lm.values()].filter((e) => {
      if (!e.resi) return true;
      if (e.type === 'KELUAR') { const o = om.get(e.resi); return !!o && o.createdAt === e.at; }
      if (e.type === 'BATAL') { const o = om.get(e.resi); return !!o && o.cancelledAt === e.at; }
      if (e.type.startsWith('RETUR')) { const r = rm.get(e.resi); return !!r && r.at === e.at; }
      return true;
    }).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

    // pengaturan: yang terakhir diubah menang
    const useLocal = T(local.settingsAt) >= T(remote.settingsAt);
    const src = useLocal ? local : remote;
    out.rules = src.rules; out.label = src.label; out.settingsAt = src.settingsAt;
    return { db: canon(out), conflicts: [...new Set(conflicts)] };
  }

  const same = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));

  async function call(url, key, action, extra) {
    let res;
    try {
      res = await fetch(url, { method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ key, action, ...(extra || {}) }) });
    } catch (e) { throw new Error('Tidak bisa terhubung ke Google (cek internet / URL).'); }
    if (!res.ok) throw new Error('Server membalas HTTP ' + res.status + '. Cek URL Web App.');
    let j;
    try { j = await res.json(); } catch (e) { throw new Error('Balasan bukan data aplikasi. Pastikan deploy Web App dengan akses "Anyone" dan URL berakhiran /exec.'); }
    if (!j.ok && !j.conflict) throw new Error(j.error === 'AKSES_DITOLAK' ? 'Kunci akses salah atau sudah dicabut.' : (j.error || 'Gagal'));
    return j;
  }

  global.WmsSync = { canon, merge, same, call };
})(typeof window !== 'undefined' ? window : globalThis);
