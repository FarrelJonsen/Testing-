/* Gudang SYR – Warehouse Management (tanpa server, data di localStorage) */
(() => {
  'use strict';
  const KEY = 'wms-syr-v2';
  const OLD_KEY = 'gudang-resi-v1';
  const UI_KEY = 'wms-syr-ui';
  const PKG_KEY = 'wms-syr-pkg';

  const PLATFORMS = { TIKTOK: 'TikTok', SHOPEE: 'Shopee' };
  const STATUS = { KELUAR: 'Keluar', BATAL: 'Batal', RETUR: 'Retur' };
  const TYPES = {
    MASUK: 'Tambah stok (produksi)', KOREKSI: 'Koreksi (opname)', KELUAR: 'Keluar',
    BATAL: 'Batal (stok kembali)', RETUR_BAGUS: 'Retur bagus', RETUR_RUSAK: 'Retur rusak (tidak masuk stok)',
  };
  const SKU_PREFIX = 'SYR-';
  const SKU_RE = /^SYR-[A-Z0-9]{2,5}-[A-Z0-9]{2,5}$/;
  const CODE_RE = /^[A-Z0-9]{2,5}$/;

  const DEFAULT_MODELS = { SEL: 'Selena', AMR: 'Amore', LUN: 'Lune', LIL: 'Lily', SOR: 'Sora' };
  const DEFAULT_COLORS = { BLK: 'Black', BRN: 'Brown', MBL: 'Med Blue', PCH: 'Peach', BRG: 'Burgundy', GRY: 'Grey' };
  const DEFAULT_SKUS = ['SYR-SEL-BRN', 'SYR-SEL-BLK', 'SYR-AMR-MBL', 'SYR-AMR-BLK', 'SYR-LUN-BRN', 'SYR-LUN-PCH', 'SYR-LUN-BLK',
    'SYR-LIL-BRN', 'SYR-LIL-BRG', 'SYR-LIL-GRY', 'SYR-SOR-BLK', 'SYR-SOR-BRN', 'SYR-SOR-BRG'];
  const DEFAULT_RULES = [
    { prefix: 'SPX', platform: 'SHOPEE' },
    { prefix: 'JX', platform: 'TIKTOK' }, { prefix: 'JP', platform: 'TIKTOK' },
    { prefix: 'JT', platform: 'TIKTOK' }, { prefix: 'TT', platform: 'TIKTOK' },
  ];
  const DEFAULT_MIN = 3;

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];

  // =====================================================================
  // Data
  // =====================================================================
  function seed() {
    return {
      version: 2,
      models: { ...DEFAULT_MODELS },
      colors: { ...DEFAULT_COLORS },
      products: DEFAULT_SKUS.map((sku) => {
        const [, m, c] = sku.split('-');
        return { sku, model: m, color: c, name: `${DEFAULT_MODELS[m]} ${DEFAULT_COLORS[c]}`, minStock: DEFAULT_MIN };
      }),
      ledger: [],   // {id, at, sku, type, qty(+/-), platform, resi, note}
      orders: [],   // {resi, platform, items:[{sku,qty}], status, createdAt, cancelledAt, returnedAt}
      returns: [],  // {resi, at, platform, items, condition:'BAGUS'|'RUSAK', verified, note}
      rules: DEFAULT_RULES.map((r) => ({ ...r })),
      label: { w: 50, h: 30 },
    };
  }
  function isValidDb(d) {
    return d && d.version === 2 && d.models && d.colors && ['products', 'ledger', 'orders', 'returns', 'rules'].every((k) => Array.isArray(d[k]));
  }
  function readJson(key) { try { return JSON.parse(localStorage.getItem(key)); } catch (_) { return null; } }
  function writeJson(key, v) {
    try { localStorage.setItem(key, JSON.stringify(v)); return true; }
    catch (e) { toast('Gagal menyimpan data: ' + e.message); return false; }
  }

  let db = readJson(KEY);
  if (!isValidDb(db)) { db = seed(); writeJson(KEY, db); }
  if (!db.label) db.label = { w: 50, h: 30 };
  let changeSeq = 0;
  const save = () => { const ok = writeJson(KEY, db); changeSeq++; if (window.__wmsSyncChanged) window.__wmsSyncChanged(); return ok; };

  const ui = Object.assign({ platform: 'SHOPEE', mode: 'keluar', sound: true, volume: 0.6, confirmBatal: false }, readJson(UI_KEY) || {});
  const saveUi = () => writeJson(UI_KEY, ui);

  // Paket aktif: { items:[{sku,qty}], stack:[sku,...] }
  let pkg = readJson(PKG_KEY);
  if (!pkg || !Array.isArray(pkg.items) || !Array.isArray(pkg.stack)) pkg = { items: [], stack: [] };
  const savePkg = () => writeJson(PKG_KEY, pkg);

  // =====================================================================
  // Util
  // =====================================================================
  const norm = (s) => String(s || '').trim().toUpperCase().replace(/\s+/g, '');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nowIso = () => new Date().toISOString();
  const fmtDate = (iso) => iso ? new Date(iso).toLocaleString('id-ID', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '-';
  const pad = (n) => String(n).padStart(2, '0');
  const dayKey = (d) => { d = new Date(d); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const monthKey = (d) => { d = new Date(d); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
  const product = (sku) => db.products.find((p) => p.sku === sku);
  const pname = (sku) => product(sku)?.name || sku;
  const findOrder = (resi) => db.orders.find((o) => o.resi === resi);
  const findReturn = (resi) => db.returns.find((r) => r.resi === resi);
  const sumQty = (items) => items.reduce((n, i) => n + i.qty, 0);
  const pfBadge = (p) => p ? `<span class="badge ${p}">${PLATFORMS[p]}</span>` : '<span class="muted">-</span>';
  const itemsHtml = (items) => items.map((i) => `${esc(pname(i.sku))} <span class="muted mono">${esc(i.sku)}</span> × <b>${i.qty}</b>`).join('<br>');
  const itemsText = (items) => items.map((i) => `${i.sku} x${i.qty}`).join('; ');
  let idSeq = 0;
  const devTag = Math.random().toString(36).slice(2, 6);
  const newId = () => Date.now().toString(36) + '-' + devTag + (idSeq++).toString(36);

  function stockMap(untilIso) {
    const m = {};
    for (const p of db.products) m[p.sku] = 0;
    for (const e of db.ledger) {
      if (untilIso && e.at >= untilIso) continue;
      m[e.sku] = (m[e.sku] || 0) + e.qty;
    }
    return m;
  }
  const stockOf = (sku) => stockMap()[sku] || 0;
  const lowStock = () => { const s = stockMap(); return db.products.filter((p) => s[p.sku] < (p.minStock ?? 0)).map((p) => ({ ...p, stock: s[p.sku] })); };

  function addLedger(e) {
    db.ledger.push({ id: newId(), at: e.at || nowIso(), sku: e.sku, type: e.type, qty: e.qty, platform: e.platform || null, resi: e.resi || null, note: e.note || '' });
  }

  function guessPlatform(resi) {
    const rules = [...db.rules].sort((a, b) => b.prefix.length - a.prefix.length);
    const r = rules.find((x) => resi.startsWith(x.prefix));
    return r ? r.platform : null;
  }

  let toastTimer;
  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), 2500);
  }

  // ---------- Suara konfirmasi ----------
  // HP/tablet memblokir audio sampai ada sentuhan pengguna. AudioContext dibuat & "dibuka" pada sentuhan
  // pertama, sehingga bunyi tetap keluar walau scan berasal dari kamera (bukan sentuhan).
  let audioCtx = null;
  function getAudio() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      audioCtx = new AC();
    }
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    return audioCtx;
  }
  function unlockAudio() {
    const ac = getAudio(); if (!ac) return;
    // putar buffer hening 1 sampel (trik wajib untuk iOS Safari)
    try { const src = ac.createBufferSource(); src.buffer = ac.createBuffer(1, 1, 22050); src.connect(ac.destination); src.start(0); } catch (_) { /* abaikan */ }
  }
  ['pointerdown', 'touchstart', 'keydown'].forEach((ev) => document.addEventListener(ev, unlockAudio, { capture: true, passive: true }));

  // Pola nada: [frekuensi Hz, mulai (dtk), durasi (dtk)]
  const SOUNDS = {
    ok: { wave: 'square', notes: [[1760, 0, 0.09], [2350, 0.1, 0.12]], vib: 60 },               // scan tas masuk paket: "bip-bip"
    save: { wave: 'square', notes: [[1320, 0, 0.1], [1760, 0.11, 0.1], [2640, 0.22, 0.22]], vib: [80, 60, 150] }, // tersimpan
    warn: { wave: 'triangle', notes: [[700, 0, 0.18], [700, 0.25, 0.18]], vib: [150, 80, 150] },
    danger: { wave: 'sawtooth', notes: [[220, 0, 0.3], [220, 0.4, 0.3], [220, 0.8, 0.3]], vib: [300, 100, 300, 100, 300] },
  };
  function beep(kind) {
    if (navigator.vibrate && SOUNDS[kind]) { try { navigator.vibrate(SOUNDS[kind].vib); } catch (_) { /* abaikan */ } }
    if (ui.sound === false) return;
    const ac = getAudio(); const s = SOUNDS[kind]; if (!ac || !s) return;
    try {
      const vol = ui.volume ?? 0.6;
      const t0 = ac.currentTime + 0.01;
      for (const [freq, start, dur] of s.notes) {
        const o = ac.createOscillator(), g = ac.createGain();
        o.type = s.wave; o.frequency.value = freq;
        // envelope singkat agar tidak "klik" tapi tetap nyaring
        g.gain.setValueAtTime(0.0001, t0 + start);
        g.gain.exponentialRampToValueAtTime(vol * (s.wave === 'square' ? 0.35 : 0.6), t0 + start + 0.01);
        g.gain.setValueAtTime(vol * (s.wave === 'square' ? 0.35 : 0.6), t0 + start + dur - 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + start + dur);
        o.connect(g); g.connect(ac.destination);
        o.start(t0 + start); o.stop(t0 + start + dur + 0.02);
      }
    } catch (_) { /* tanpa suara */ }
  }

  // Kilatan visual: bingkai scan + kotak kamera berubah warna, plus pesan singkat di atas video
  let flashTimer;
  function flash(kind, text) {
    const card = $('#scanCard'); const color = kind === 'danger' ? 'danger' : kind === 'warn' ? 'warn' : 'ok';
    card.classList.remove('flash-ok', 'flash-warn', 'flash-danger'); void card.offsetWidth; card.classList.add('flash-' + color);
    const wrap = document.querySelector('.cam-wrap');
    if (wrap) {
      let m = wrap.querySelector('.cam-msg');
      if (!m) { m = document.createElement('div'); m.className = 'cam-msg'; wrap.appendChild(m); }
      m.className = 'cam-msg ' + color; m.textContent = text; m.hidden = false;
      wrap.classList.remove('hit-ok', 'hit-warn', 'hit-danger'); void wrap.offsetWidth; wrap.classList.add('hit-' + color);
    }
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => { const m = document.querySelector('.cam-msg'); if (m) m.hidden = true; }, kind === 'danger' ? 3500 : 1800);
  }

  /** type: ok | save | warn | danger. 'save' tampil hijau seperti ok, tapi bunyinya lebih panjang. */
  function showAlert(type, html) {
    const a = $('#alertBox');
    a.className = 'alert ' + (type === 'save' ? 'ok' : type); a.innerHTML = html; a.hidden = false;
    beep(type);
    const tmp = document.createElement('div'); tmp.innerHTML = html;
    const txt = tmp.textContent.trim(); const cut = txt.search(/[.!]\s/);
    flash(type, (cut > 0 ? txt.slice(0, cut + 1) : txt).slice(0, 90));
  }
  const hideAlert = () => { $('#alertBox').hidden = true; };

  function download(name, content, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([content], { type }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function csv(name, rows) {
    const body = rows.map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
    download(name, '﻿' + body, 'text/csv;charset=utf-8');
  }

  // =====================================================================
  // Modal (pengganti confirm/prompt agar aman dipakai di tablet & scanner)
  // =====================================================================
  const modal = $('#modal'), modalForm = $('#modalForm');
  let modalOpen = false;
  /**
   * opts: {title, html, buttons:[{label,value,cls}], validate(form)->string|null}
   * resolve: {value, form} ; value null jika ditutup (Esc).
   */
  function openModal(opts) {
    return new Promise((resolve) => {
      modalForm.innerHTML = `<h2>${opts.title}</h2><div>${opts.html || ''}</div><div class="err" id="modalErr"></div>
        <div class="modal-btns">${opts.buttons.map((b, i) => `<button type="button" class="btn ${b.cls || 'secondary'}" data-i="${i}">${b.label}</button>`).join('')}</div>`;
      modalOpen = true;
      const finish = (value) => {
        modalOpen = false; modal.close();
        resolve({ value, form: modalForm });
        setTimeout(focusScan, 50);
      };
      modalForm.onclick = (e) => {
        const b = e.target.closest('button[data-i]'); if (!b) return;
        const btn = opts.buttons[+b.dataset.i];
        if (btn.submit && opts.validate) {
          const err = opts.validate(modalForm);
          if (err) { $('#modalErr').textContent = err; return; }
        }
        finish(btn.value);
      };
      modalForm.onsubmit = (e) => e.preventDefault();
      modal.oncancel = (e) => { e.preventDefault(); finish(null); };
      modal.showModal();
      const first = modalForm.querySelector('input:not([type=radio]),select,textarea');
      if (first) first.focus(); else modalForm.querySelector('h2').setAttribute('tabindex', '-1'), modalForm.querySelector('h2').focus();
    });
  }
  const mval = (name) => modalForm.querySelector(`[name="${name}"]`)?.value ?? '';

  // =====================================================================
  // Tabs
  // =====================================================================
  let activeTab = 'scan';
  $$('.tab').forEach((b) => b.addEventListener('click', () => {
    activeTab = b.dataset.tab;
    $$('.tab').forEach((x) => x.classList.toggle('active', x === b));
    $$('.panel').forEach((p) => p.classList.toggle('active', p.id === 'tab-' + activeTab));
    render();
    focusScan();
  }));
  function focusScan() { if (activeTab === 'scan' && !modalOpen) $('#scanInput').focus(); }

  // =====================================================================
  // Platform & mode
  // =====================================================================
  $$('#platformToggle .pf').forEach((b) => b.addEventListener('click', () => {
    ui.platform = b.dataset.platform; saveUi(); renderPlatform(); focusScan();
  }));
  function renderPlatform() {
    document.body.dataset.platform = ui.platform;
    $$('#platformToggle .pf').forEach((b) => b.classList.toggle('active', b.dataset.platform === ui.platform));
    if (ui.mode === 'retur' && returDraft && !returDraft.order) renderRetur();
  }
  function renderSound() { $('#soundBtn').textContent = ui.sound ? '🔊 Suara' : '🔇 Bisu'; $('#soundBtn').classList.toggle('off', !ui.sound); }
  $('#soundBtn').addEventListener('click', () => { ui.sound = !ui.sound; saveUi(); renderSound(); unlockAudio(); if (ui.sound) beep('ok'); });
  renderSound();
  $$('.mode').forEach((b) => b.addEventListener('click', () => {
    ui.mode = b.dataset.mode; saveUi(); hideAlert(); returDraft = null; renderMode(); focusScan();
  }));
  function renderMode() {
    $$('.mode').forEach((b) => b.classList.toggle('active', b.dataset.mode === ui.mode));
    const keluar = ui.mode === 'keluar';
    $('#keluarPanel').hidden = !keluar;
    $('#returPanel').hidden = keluar;
    $('#scanLabel').textContent = keluar ? 'Scan barcode tas (SKU) atau resi' : 'Scan resi paket retur';
    $('#scanHint').innerHTML = keluar
      ? 'Pasangkan satu per satu: <b>scan tas</b> → <b>scan resi</b> (langsung tersimpan) → tas berikutnya → resinya, dst.'
      : 'Scan / ketik nomor resi paket yang dikembalikan pembeli.';
    renderPkg(); renderRetur();
  }

  // =====================================================================
  // Scan input
  // =====================================================================
  $('#scanForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const code = norm($('#scanInput').value);
    $('#scanInput').value = '';
    handleScan(code);
  });
  let busy = false;
  // Toleran terhadap output scanner: "syr_sel_brn", "SYR SEL BRN", "SYR/SEL/BRN" → "SYR-SEL-BRN"
  const alnum = (s) => s.replace(/[^A-Z0-9]/g, '');
  const looksLikeSku = (code) => alnum(code).startsWith('SYR') && !/^SYR\d{6,}$/.test(alnum(code));
  function resolveSku(code) {
    if (product(code)) return code;
    const a = alnum(code);
    const p = db.products.find((x) => alnum(x.sku) === a);
    return p ? p.sku : code.replace(/[^A-Z0-9]+/g, '-');
  }
  async function handleScan(code) {
    if (!code || modalOpen || busy) return;
    busy = true;
    try {
      if (ui.mode === 'keluar') {
        if (looksLikeSku(code)) await addToPkg(resolveSku(code));
        else await closePkg(code);
      } else if (looksLikeSku(code)) {
        showAlert('warn', 'Mode <b>Retur</b>: scan <b>nomor resi</b>, bukan barcode tas.');
      } else {
        startRetur(code);
      }
    } finally {
      busy = false; render(); focusScan();
    }
  }

  // ---------- Paket aktif ----------
  async function addToPkg(sku) {
    const p = product(sku);
    if (!p) {
      const valid = SKU_RE.test(sku);
      showAlert('warn', `⚠ SKU <span class="mono">${esc(sku)}</span> tidak dikenal.` +
        (valid ? `<br><button class="btn primary" data-act="new-product" data-sku="${esc(sku)}">+ Tambahkan sebagai produk baru</button>`
          : '<br>Format SKU harus <span class="mono">SYR-MODEL-WARNA</span>.'));
      return;
    }
    // Pairing 1 tas ↔ 1 resi: tas berikutnya sebelum resi biasanya berarti lupa scan resi.
    if (pkg.items.length) {
      beep('warn');
      const r = await openModal({
        title: '⚠ Tas sebelumnya belum dipasangkan resi',
        html: `<div class="box">Paket aktif: ${itemsHtml(pkg.items)}</div>
          Baru di-scan: <b>${esc(p.name)}</b> <span class="mono muted">${esc(sku)}</span><br><br>
          Apakah tas ini <b>satu pesanan</b> (satu resi) dengan tas di atas?`,
        buttons: [
          { label: 'Batal scan ini', value: 'skip' },
          { label: 'Ganti tas (buang yang lama)', value: 'replace', cls: 'warn' },
          { label: 'Ya, 1 resi isi beberapa tas', value: 'merge', cls: 'primary' },
        ],
      });
      if (!r.value || r.value === 'skip') return showAlert('warn', `Scan ${esc(sku)} diabaikan. Scan <b>resi</b> untuk paket aktif.`);
      if (r.value === 'replace') pkg = { items: [], stack: [] };
    }
    const it = pkg.items.find((i) => i.sku === sku);
    if (it) it.qty++; else pkg.items.push({ sku, qty: 1 });
    pkg.stack.push(sku); savePkg();
    const left = stockOf(sku) - pkg.items.find((i) => i.sku === sku).qty;
    if (left < 0) showAlert('warn', `${esc(p.name)} — ⚠ stok tidak cukup (stok saat ini ${stockOf(sku)}). Sekarang scan resinya.`);
    else showAlert('ok', `${esc(p.name)} <span class="mono muted">${esc(sku)}</span>. Sekarang scan resinya.`);
  }

  function undoLast() {
    const sku = pkg.stack.pop(); if (!sku) return;
    const it = pkg.items.find((i) => i.sku === sku);
    if (it) { it.qty--; if (it.qty <= 0) pkg.items = pkg.items.filter((i) => i !== it); }
    savePkg(); toast(`Dihapus 1 × ${pname(sku)}`); render();
  }
  async function clearPkg() {
    if (!pkg.items.length) return;
    const r = await openModal({ title: 'Batalkan paket aktif?', html: `<div class="box">${itemsHtml(pkg.items)}</div>Semua item di paket aktif akan dikosongkan (stok tidak berubah).`,
      buttons: [{ label: 'Tidak', value: false }, { label: 'Ya, kosongkan', value: true, cls: 'danger' }] });
    if (!r.value) return;
    pkg = { items: [], stack: [] }; savePkg(); hideAlert(); render();
  }
  $('#undoItemBtn').addEventListener('click', () => { undoLast(); focusScan(); });
  $('#clearPkgBtn').addEventListener('click', clearPkg);

  async function closePkg(resi) {
    if (!pkg.items.length) {
      return showAlert('danger', `⛔ Paket aktif masih kosong.<br>Scan <b>barcode tas</b> dulu, baru scan resi <span class="mono">${esc(resi)}</span>.`);
    }
    const ex = findOrder(resi);
    if (ex) {
      return showAlert('danger', `⛔ SCAN GANDA! Resi <span class="mono">${esc(resi)}</span> sudah tercatat keluar pada ${fmtDate(ex.createdAt)} ` +
        `(${PLATFORMS[ex.platform]}, status ${STATUS[ex.status]}).<br>Paket aktif tidak disimpan.`);
    }
    let platform = ui.platform;
    const guess = guessPlatform(resi);
    if (guess && guess !== platform) {
      beep('warn');
      const r = await openModal({
        title: '⚠ Platform tidak cocok',
        html: `Resi <b class="mono">${esc(resi)}</b> terlihat seperti resi <b>${PLATFORMS[guess]}</b>, tetapi toggle aktif <b>${PLATFORMS[platform]}</b>.<br>Simpan sebagai platform apa?`,
        buttons: [{ label: 'Batal', value: null }, { label: `Pakai ${PLATFORMS[platform]}`, value: platform, cls: platform === 'TIKTOK' ? 'primary' : 'warn' },
          { label: `Pakai ${PLATFORMS[guess]}`, value: guess, cls: guess === 'TIKTOK' ? 'primary' : 'warn' }],
      });
      if (!r.value) return showAlert('warn', 'Penyimpanan dibatalkan. Paket aktif masih ada.');
      platform = r.value;
    }
    const s = stockMap();
    const short = pkg.items.filter((i) => s[i.sku] < i.qty);
    if (ui.confirmBatal) {
    const r = await openModal({
      title: 'Sudah dicek tidak batal?',
      html: `<div class="box">Resi: <b class="mono">${esc(resi)}</b> ${pfBadge(platform)}<br><br>${itemsHtml(pkg.items)}<br>Total: <b>${sumQty(pkg.items)} pcs</b></div>
        Pastikan pesanan ini <b>tidak dibatalkan</b> di aplikasi seller ${PLATFORMS[platform]} sebelum disimpan.` +
        (short.length ? `<div class="alert warn">Stok tidak cukup: ${short.map((i) => `${esc(i.sku)} (stok ${s[i.sku]}, keluar ${i.qty})`).join(', ')}. Stok akan menjadi minus.</div>` : ''),
      buttons: [{ label: 'Belum, jangan simpan', value: false }, { label: '✔ Sudah dicek, simpan', value: true, cls: 'ok' }],
    });
    if (!r.value) return showAlert('warn', 'Belum disimpan. Paket aktif masih ada — scan resi lagi setelah dicek.');
    }

    const at = nowIso();
    const items = pkg.items.map((i) => ({ ...i }));
    db.orders.unshift({ resi, platform, items, status: 'KELUAR', createdAt: at, cancelledAt: null, returnedAt: null, updatedAt: at });
    for (const i of items) addLedger({ at, sku: i.sku, type: 'KELUAR', qty: -i.qty, platform, resi, note: '' });
    save();
    pkg = { items: [], stack: [] }; savePkg();
    const after = stockMap();
    const pair = items.map((i) => `${esc(pname(i.sku))}${i.qty > 1 ? ' ×' + i.qty : ''}`).join(' + ');
    showAlert(short.length ? 'warn' : 'save', `✅ ${esc(resi)} ↔ ${pair} tersimpan (${PLATFORMS[platform]}).<br>` +
      `Sisa stok: ${items.map((i) => `${esc(i.sku)} = <b>${after[i.sku]}</b>`).join(', ')}` +
      (short.length ? '<br>⚠ Stok jadi minus — cek stok fisik / tambah stok.' : '') +
      `<br><button class="btn danger sm" data-act="batal" data-resi="${esc(resi)}">Ternyata batal? Tandai batal</button>`);
  }

  // ---------- Tandai batal ----------
  async function markBatal(resi) {
    const o = findOrder(resi);
    if (!o) return;
    if (o.status !== 'KELUAR') return toast(`Resi ${resi} berstatus ${STATUS[o.status]}, tidak bisa dibatalkan.`);
    const r = await openModal({
      title: `Tandai batal ${esc(resi)}?`,
      html: `<div class="box">${pfBadge(o.platform)} · ${fmtDate(o.createdAt)}<br>${itemsHtml(o.items)}</div>Status menjadi <b>Batal</b> dan stok dikembalikan.
        <label>Catatan (opsional)</label><input name="note" placeholder="mis. dibatalkan pembeli">`,
      buttons: [{ label: 'Tidak', value: false }, { label: 'Ya, tandai batal', value: true, cls: 'danger' }],
    });
    if (!r.value) return;
    const cur = findOrder(resi);
    if (!cur || cur.status !== 'KELUAR') return toast(`Resi ${resi} sudah berubah status (${cur ? STATUS[cur.status] : 'tidak ada'}).`);
    const at = nowIso(), note = mval('note').trim();
    cur.status = 'BATAL'; cur.cancelledAt = at; cur.cancelNote = note; cur.updatedAt = at;
    for (const i of cur.items) addLedger({ at, sku: i.sku, type: 'BATAL', qty: i.qty, platform: cur.platform, resi, note });
    save(); toast(`${resi} ditandai batal, stok dikembalikan`); render();
  }

  // ---------- Urungkan batal (salah pencet) ----------
  async function undoBatal(resi) {
    const o = findOrder(resi);
    if (!o) return;
    if (o.status !== 'BATAL') return toast(`Resi ${resi} berstatus ${STATUS[o.status]}, bukan Batal.`);
    const r = await openModal({
      title: `Urungkan batal ${esc(resi)}?`,
      html: `<div class="box">${pfBadge(o.platform)} · keluar ${fmtDate(o.createdAt)} · dibatalkan ${fmtDate(o.cancelledAt)}<br>${itemsHtml(o.items)}</div>
        Status kembali menjadi <b>Keluar</b> dan stok yang tadi dikembalikan akan <b>dikurangi lagi</b>.`,
      buttons: [{ label: 'Tidak', value: false }, { label: 'Ya, kembalikan ke Keluar', value: true, cls: 'primary' }],
    });
    if (!r.value) return;
    const cur = findOrder(resi);
    if (!cur || cur.status !== 'BATAL') return toast(`Resi ${resi} sudah berubah status (${cur ? STATUS[cur.status] : 'tidak ada'}).`);
    const was = cur.cancelledAt;
    db.ledger = db.ledger.filter((e) => !(e.type === 'BATAL' && e.resi === resi && e.at === was));
    cur.status = 'KELUAR'; cur.cancelledAt = ''; cur.cancelNote = ''; cur.updatedAt = nowIso();
    save(); toast(`${resi} kembali berstatus Keluar, stok dikurangi lagi`); render();
  }

  // =====================================================================
  // Retur
  // =====================================================================
  let returDraft = null; // {resi, order|null, items:[] (manual)}
  function startRetur(resi) {
    const prev = findReturn(resi);
    if (prev) {
      returDraft = null;
      return showAlert('danger', `⛔ Resi <span class="mono">${esc(resi)}</span> sudah pernah diretur pada ${fmtDate(prev.at)} (kondisi ${prev.condition === 'BAGUS' ? 'Bagus' : 'Rusak'}). Tidak bisa diretur dua kali.`);
    }
    const o = findOrder(resi);
    if (o && o.status === 'BATAL') {
      returDraft = null;
      return showAlert('warn', `⚠ Resi <span class="mono">${esc(resi)}</span> berstatus <b>Batal</b> (stok sudah dikembalikan saat dibatalkan). Tidak bisa diretur.`);
    }
    if (o) {
      returDraft = { resi, order: o };
      showAlert('ok', `Resi ditemukan. Pilih kondisi barang di bawah.`);
    } else {
      returDraft = { resi, order: null, items: [] };
      showAlert('warn', `⚠ Resi <span class="mono">${esc(resi)}</span> tidak ditemukan di transaksi keluar.<br>Anda bisa input manual — akan ditandai <b>tidak terverifikasi</b>.`);
    }
  }

  function renderRetur() {
    const el = $('#returPanel');
    if (!returDraft) { el.innerHTML = '<div class="card muted">Belum ada resi retur yang di-scan.</div>'; return; }
    const d = returDraft;
    const condBtns = `<label>Catatan (opsional)</label><input id="returNote" placeholder="mis. jahitan lepas, plastik sobek">
      <div class="cond-btns">
        <button class="btn ok big" data-act="retur-save" data-cond="BAGUS">✔ Bagus<br><small>kembali ke stok</small></button>
        <button class="btn danger big" data-act="retur-save" data-cond="RUSAK">✖ Rusak<br><small>tidak kembali ke stok</small></button>
      </div>
      <button class="btn secondary" data-act="retur-cancel" style="margin-top:8px">Batal</button>`;
    if (d.order) {
      const o = d.order;
      el.innerHTML = `<div class="card"><h3>Retur: <span class="mono">${esc(d.resi)}</span></h3>
        <div class="retur-info"><b>Platform</b><span>${pfBadge(o.platform)}</span>
        <b>Tanggal kirim</b><span>${fmtDate(o.createdAt)}</span>
        <b>Status</b><span><span class="badge ${o.status}">${STATUS[o.status]}</span></span>
        <b>Isi paket</b><span>${itemsHtml(o.items)}</span>
        <b>Total</b><span>${sumQty(o.items)} pcs</span></div>${condBtns}</div>`;
    } else {
      const opts = db.products.map((p) => `<option value="${esc(p.sku)}">${esc(p.sku)} – ${esc(p.name)}</option>`).join('');
      el.innerHTML = `<div class="card"><h3>Retur manual: <span class="mono">${esc(d.resi)}</span> <span class="badge UNVERIFIED">Tidak terverifikasi</span></h3>
        <p>Platform: ${pfBadge(ui.platform)} <span class="muted">(ikut toggle di atas)</span></p>
        <div class="row wrap"><div class="grow"><label>Produk</label><select id="rmSku">${opts}</select></div>
          <div><label>Qty</label><input id="rmQty" type="number" min="1" value="1" class="qty"></div>
          <button class="btn secondary" data-act="rm-add">+ Tambah</button></div>
        <div class="box">${d.items.length ? itemsHtml(d.items) + ` <button class="btn secondary sm" data-act="rm-clear">Kosongkan</button>` : '<span class="muted">Belum ada produk.</span>'}</div>
        ${condBtns}</div>`;
    }
  }

  function saveRetur(cond) {
    const d = returDraft; if (!d) return;
    if (findReturn(d.resi)) return showAlert('danger', 'Resi ini sudah diretur.');
    if (d.order) {
      d.order = findOrder(d.resi);
      if (!d.order || d.order.status === 'BATAL') { returDraft = null; render(); return showAlert('warn', 'Status resi ini berubah (batal / tidak ada). Scan ulang.'); }
    }
    const items = d.order ? d.order.items.map((i) => ({ ...i })) : d.items;
    if (!items.length) return showAlert('warn', 'Tambahkan minimal satu produk untuk retur manual.');
    const platform = d.order ? d.order.platform : ui.platform;
    const at = nowIso(), note = ($('#returNote')?.value || '').trim();
    db.returns.unshift({ resi: d.resi, at, platform, items, condition: cond, verified: !!d.order, note });
    if (d.order) { d.order.status = 'RETUR'; d.order.returnedAt = at; d.order.updatedAt = at; }
    for (const i of items) {
      addLedger({ at, sku: i.sku, type: cond === 'BAGUS' ? 'RETUR_BAGUS' : 'RETUR_RUSAK', qty: cond === 'BAGUS' ? i.qty : 0, platform, resi: d.resi,
        note: (cond === 'RUSAK' ? `Rusak ${i.qty} pcs, tidak masuk stok. ` : '') + (d.order ? '' : '[tidak terverifikasi] ') + note });
    }
    save();
    returDraft = null;
    showAlert('save', `✅ Retur <span class="mono">${esc(d.resi)}</span> tersimpan (${cond === 'BAGUS' ? 'Bagus — stok bertambah' : 'Rusak — stok tidak berubah'}).`);
    render(); focusScan();
  }

  // =====================================================================
  // Produk
  // =====================================================================
  function codeOptions(map, sel) {
    return Object.entries(map).map(([k, v]) => `<option value="${esc(k)}" ${k === sel ? 'selected' : ''}>${esc(k)} – ${esc(v)}</option>`).join('');
  }

  async function addCode(kind) {
    const label = kind === 'models' ? 'model' : 'warna';
    const r = await openModal({
      title: `Tambah kode ${label}`,
      html: `<label>Kode (2–5 huruf/angka kapital)</label><input name="code" maxlength="5" placeholder="${kind === 'models' ? 'mis. ARA' : 'mis. CRM'}">
        <label>Nama ${label}</label><input name="name" placeholder="${kind === 'models' ? 'mis. Ara' : 'mis. Cream'}">`,
      buttons: [{ label: 'Batal', value: false }, { label: 'Simpan', value: true, cls: 'primary', submit: true }],
      validate: () => {
        const c = norm(mval('code')), n = mval('name').trim();
        if (!CODE_RE.test(c)) return 'Kode harus 2–5 karakter huruf kapital/angka, tanpa spasi.';
        if (db[kind][c]) return `Kode ${c} sudah ada (${db[kind][c]}).`;
        if (!n) return 'Nama wajib diisi.';
        return null;
      },
    });
    if (!r.value) return null;
    const c = norm(mval('code'));
    db[kind][c] = mval('name').trim(); save(); render();
    toast(`Kode ${label} ${c} ditambahkan`);
    return c;
  }

  async function productForm(prefillSku) {
    let model = '', color = '';
    if (prefillSku && SKU_RE.test(prefillSku)) [, model, color] = prefillSku.split('-');
    // Jika kode dari SKU belum ada, tawarkan tambah kode dulu
    for (const [kind, code, label] of [['models', model, 'model'], ['colors', color, 'warna']]) {
      if (code && !db[kind][code]) {
        const r = await openModal({ title: `Kode ${label} ${esc(code)} belum ada`, html: `Tambahkan kode ${label} <b>${esc(code)}</b> dulu?`,
          buttons: [{ label: 'Batal', value: false }, { label: `Tambah kode ${label}`, value: true, cls: 'primary' }] });
        if (!r.value) return;
        const r2 = await openModal({ title: `Nama ${label} untuk kode ${esc(code)}`, html: `<input name="name" placeholder="Nama ${label}">`,
          buttons: [{ label: 'Batal', value: false }, { label: 'Simpan', value: true, cls: 'primary', submit: true }],
          validate: () => (mval('name').trim() ? null : 'Nama wajib diisi.') });
        if (!r2.value) return;
        db[kind][code] = mval('name').trim(); save();
      }
    }
    const firstModel = model || Object.keys(db.models)[0];
    const firstColor = color || Object.keys(db.colors)[0];
    const r = await openModal({
      title: 'Tambah produk baru',
      html: `<div class="row wrap"><div class="grow"><label>Model</label><select name="model">${codeOptions(db.models, firstModel)}</select></div>
          <div class="grow"><label>Warna</label><select name="color">${codeOptions(db.colors, firstColor)}</select></div></div>
        <p class="muted">Kode model/warna baru bisa ditambahkan di halaman Produk &amp; Stok (bagian Kode Model / Kode Warna).</p>
        <label>SKU (otomatis)</label><input name="sku" readonly class="mono">
        <label>Nama tas</label><input name="name">
        <div class="row wrap"><div><label>Stok minimum</label><input name="min" type="number" min="0" value="${DEFAULT_MIN}" class="qty"></div></div>`,
      buttons: [{ label: 'Batal', value: false }, { label: 'Simpan', value: true, cls: 'primary', submit: true }],
      validate: () => {
        const sku = mval('sku');
        if (!SKU_RE.test(sku)) return 'Format SKU tidak valid (SYR-MODEL-WARNA, huruf kapital, tanpa spasi).';
        if (product(sku)) return `SKU ${sku} sudah ada.`;
        if (!mval('name').trim()) return 'Nama tas wajib diisi.';
        if (!(+mval('min') >= 0)) return 'Stok minimum tidak valid.';
        return null;
      },
    });
    // isi otomatis (dipasang setelah openModal merender form, lihat hook di bawah)
    if (!r.value) return;
    const sku = mval('sku');
    db.products.push({ sku, model: mval('model'), color: mval('color'), name: mval('name').trim(), minStock: parseInt(mval('min'), 10) || 0, updatedAt: nowIso() });
    save(); render();
    showAlert('ok', `✅ Produk <span class="mono">${esc(sku)}</span> ditambahkan. Stok awal 0 — gunakan <b>Tambah stok</b>.`);
    toast(`Produk ${sku} ditambahkan`);
  }
  // Hook: perbarui SKU & nama otomatis saat model/warna di modal berubah
  modalForm.addEventListener('change', updateSkuPreview);
  new MutationObserver(updateSkuPreview).observe(modalForm, { childList: true });
  function updateSkuPreview() {
    const m = modalForm.querySelector('[name=model]'), c = modalForm.querySelector('[name=color]');
    const skuEl = modalForm.querySelector('[name=sku]'), nameEl = modalForm.querySelector('[name=name]');
    if (!m || !c || !skuEl || !nameEl) return;
    skuEl.value = `${SKU_PREFIX}${m.value}-${c.value}`;
    // Nama otomatis "Model Warna", kecuali sudah diketik manual
    if (!nameEl.dataset.touched) nameEl.value = `${db.models[m.value]} ${db.colors[c.value]}`;
    nameEl.oninput = () => { nameEl.dataset.touched = '1'; };
  }

  async function editProduct(sku) {
    const p = product(sku); if (!p) return;
    const r = await openModal({
      title: `Edit ${esc(sku)}`,
      html: `<p class="muted">SKU tidak bisa diubah. Untuk model/warna lain, buat produk baru.</p>
        <label>Nama tas</label><input name="name" value="${esc(p.name)}">
        <label>Stok minimum (peringatan)</label><input name="min" type="number" min="0" value="${p.minStock ?? 0}" class="qty">`,
      buttons: [{ label: 'Batal', value: false }, { label: 'Simpan', value: true, cls: 'primary', submit: true }],
      validate: () => (!mval('name').trim() ? 'Nama wajib diisi.' : !(+mval('min') >= 0) ? 'Stok minimum tidak valid.' : null),
    });
    if (!r.value) return;
    const cur = product(sku); if (!cur) return;
    cur.name = mval('name').trim(); cur.minStock = parseInt(mval('min'), 10) || 0; cur.updatedAt = nowIso(); save(); render(); toast('Produk diperbarui');
  }

  async function deleteProduct(sku) {
    const used = db.ledger.some((e) => e.sku === sku) || db.orders.some((o) => o.items.some((i) => i.sku === sku)) || db.returns.some((o) => o.items.some((i) => i.sku === sku));
    if (used) return openModal({ title: 'Tidak bisa dihapus', html: `<b class="mono">${esc(sku)}</b> sudah punya riwayat stok / transaksi. Hapus akan merusak laporan.`, buttons: [{ label: 'OK', value: true, cls: 'primary' }] });
    const r = await openModal({ title: `Hapus ${esc(sku)}?`, html: `${esc(pname(sku))} akan dihapus dari master produk.`, buttons: [{ label: 'Batal', value: false }, { label: 'Hapus', value: true, cls: 'danger' }] });
    if (!r.value) return;
    db.deleted = db.deleted || { products: {} }; db.deleted.products = db.deleted.products || {}; db.deleted.products[sku] = nowIso();
    db.products = db.products.filter((p) => p.sku !== sku); pkg.items = pkg.items.filter((i) => i.sku !== sku); pkg.stack = pkg.stack.filter((s) => s !== sku);
    save(); savePkg(); render(); toast(`${sku} dihapus`);
  }

  async function stockChange(sku, kind) {
    const p = product(sku); if (!p) return;
    const cur = stockOf(sku);
    const isAdd = kind === 'MASUK';
    const r = await openModal({
      title: `${isAdd ? 'Tambah stok' : 'Koreksi stok'} – ${esc(p.name)}`,
      html: `<div class="box"><span class="mono">${esc(sku)}</span> · stok saat ini <b>${cur}</b></div>` +
        (isAdd ? `<label>Jumlah masuk dari produksi</label><input name="qty" type="number" min="1" inputmode="numeric">`
          : `<label>Stok fisik hasil hitung (stock opname)</label><input name="qty" type="number" min="0" inputmode="numeric" value="${cur}">`) +
        `<label>Catatan (wajib)</label><input name="note" placeholder="${isAdd ? 'mis. batch produksi 12 Des' : 'mis. opname akhir bulan, 1 hilang'}">`,
      buttons: [{ label: 'Batal', value: false }, { label: 'Simpan', value: true, cls: 'primary', submit: true }],
      validate: () => {
        const q = Number(mval('qty'));
        if (!Number.isInteger(q) || (isAdd ? q < 1 : q < 0)) return isAdd ? 'Jumlah harus bilangan bulat ≥ 1.' : 'Stok fisik harus bilangan bulat ≥ 0.';
        if (!isAdd && q === cur) return 'Stok fisik sama dengan stok sistem — tidak ada yang dikoreksi.';
        if (!mval('note').trim()) return 'Catatan wajib diisi.';
        return null;
      },
    });
    if (!r.value) return;
    const q = Number(mval('qty'));
    const delta = isAdd ? q : q - cur;
    addLedger({ sku, type: kind, qty: delta, note: mval('note').trim() + (isAdd ? '' : ` (sistem ${cur} → fisik ${q})`) });
    save(); render();
    toast(`${sku}: ${delta > 0 ? '+' : ''}${delta} → stok ${stockOf(sku)}`);
  }

  // ---------- Label ----------
  async function printLabels(sku) {
    const opts = `<option value="__ALL__">Semua SKU (${db.products.length} produk)</option>` +
      db.products.map((p) => `<option value="${esc(p.sku)}" ${p.sku === sku ? 'selected' : ''}>${esc(p.sku)} – ${esc(p.name)}</option>`).join('');
    const r = await openModal({
      title: '🏷 Cetak label barcode',
      html: `<label>Produk</label><select name="sku">${opts}</select>
        <label>Jumlah label (per SKU)</label><input name="n" type="number" min="1" max="500" value="1" class="qty">
        <div class="row wrap"><div><label>Lebar (mm)</label><input name="w" type="number" min="20" max="120" value="${db.label.w}" class="qty"></div>
        <div><label>Tinggi (mm)</label><input name="h" type="number" min="15" max="100" value="${db.label.h}" class="qty"></div></div>
        <p class="muted">Di dialog cetak: pilih printer label, ukuran kertas sesuai stiker, margin None, skala 100%.</p>`,
      buttons: [{ label: 'Batal', value: false }, { label: '🖨 Cetak', value: true, cls: 'primary', submit: true }],
      validate: () => {
        const n = +mval('n'), w = +mval('w'), h = +mval('h');
        if (!Number.isInteger(n) || n < 1 || n > 500) return 'Jumlah label 1–500.';
        if (!(w >= 20 && w <= 120 && h >= 15 && h <= 100)) return 'Ukuran label tidak valid.';
        return null;
      },
    });
    if (!r.value) return;
    const n = +mval('n'), w = +mval('w'), h = +mval('h');
    db.label = { w, h }; save();
    const skus = mval('sku') === '__ALL__' ? db.products.map((p) => p.sku) : [mval('sku')];
    buildLabels(skus, n, w, h);
    setTimeout(() => window.print(), 150);
  }
  function buildLabels(skus, n, w, h) {
    $('#pageStyle').textContent = `@page{size:${w}mm ${h}mm;margin:0}@media print{.label{width:${w}mm;height:${h}mm}.label .l-sku{font-size:${Math.max(7, Math.min(14, h * 0.32))}pt}.label .l-name{font-size:${Math.max(6, Math.min(11, h * 0.26))}pt}}`;
    let html = '';
    for (const sku of skus) {
      const svg = window.Code128.svg(sku);
      for (let i = 0; i < n; i++) html += `<div class="label">${svg}<div class="l-sku">${esc(sku)}</div><div class="l-name">${esc(pname(sku))}</div></div>`;
    }
    $('#printArea').innerHTML = html;
  }

  // =====================================================================
  // Aksi global (event delegation)
  // =====================================================================
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]'); if (!b || modal.contains(b)) return;
    const { act, sku, resi, kind } = b.dataset;
    switch (act) {
      case 'tap-sku': if (ui.mode !== 'keluar') { ui.mode = 'keluar'; renderMode(); } await addToPkg(sku); render(); focusScan(); break;
      case 'new-product': await productForm(sku); break;
      case 'batal': await markBatal(resi); break;
      case 'unbatal': await undoBatal(resi); break;
      case 'retur-save': saveRetur(b.dataset.cond); break;
      case 'retur-cancel': returDraft = null; hideAlert(); renderRetur(); focusScan(); break;
      case 'rm-add': {
        const s = $('#rmSku').value, q = parseInt($('#rmQty').value, 10);
        if (!s || !(q > 0)) return toast('Pilih produk dan qty ≥ 1');
        const it = returDraft.items.find((i) => i.sku === s);
        if (it) it.qty += q; else returDraft.items.push({ sku: s, qty: q });
        renderRetur(); break;
      }
      case 'rm-clear': returDraft.items = []; renderRetur(); break;
      case 'stock-add': await stockChange(sku, 'MASUK'); break;
      case 'stock-fix': await stockChange(sku, 'KOREKSI'); break;
      case 'edit-product': await editProduct(sku); break;
      case 'del-product': await deleteProduct(sku); break;
      case 'label': await printLabels(sku); break;
      case 'history': $('#hSku').value = sku; $('.tab[data-tab=riwayat]').click(); break;
      case 'add-code': await addCode(kind); break;
      default: break;
    }
  });
  $('#addProductBtn').addEventListener('click', () => productForm());
  $('#printAllBtn').addEventListener('click', () => printLabels());

  // =====================================================================
  // Kamera
  // =====================================================================
  const cam = window.BarcodeCam;
  async function stopCam() {
    if (cam) await cam.stop();
    $('#reader').hidden = true; $('#camTools').hidden = true; $('#camBtn').textContent = '📷 Kamera';
  }
  $('#camBtn').addEventListener('click', async () => {
    if (!cam) return toast('Modul kamera gagal dimuat.');
    unlockAudio();
    if (cam.isRunning()) return stopCam();
    $('#reader').hidden = false; $('#camBtn').textContent = '✖ Tutup';
    let last = '', lastAt = 0;
    try {
      const info = await cam.start($('#reader'), (text) => {
        const now = Date.now();
        if (modalOpen || busy) return;
        // label yang sama masih di depan kamera → abaikan (jeda diperpanjang selama masih terlihat)
        if (text === last && now - lastAt < 4000) { lastAt = now; return; }
        last = text; lastAt = now;
        handleScan(norm(text));
      });
      $('#camTools').hidden = false;
      $('#torchBtn').hidden = !info.torch; $('#zoomBtn').hidden = !info.zoom;
      $('#camInfo').textContent = `Arahkan barcode ke dalam kotak, jarak ±10–20 cm. Pembaca: ${info.engine}.`;
    } catch (err) {
      toast('Kamera tidak bisa dibuka: ' + (err && err.message ? err.message : err)); await stopCam();
    }
  });
  $('#torchBtn').addEventListener('click', async () => { const on = await cam.toggleTorch(); $('#torchBtn').textContent = on ? '🔦 Senter: ON' : '🔦 Senter'; });
  $('#zoomBtn').addEventListener('click', async () => { const z = await cam.toggleZoom(); $('#zoomBtn').textContent = z > 1 ? `🔍 Zoom ${z}×` : '🔍 Zoom'; });

  // =====================================================================
  // Filter (Transaksi & Riwayat)
  // =====================================================================
  const pfOptions = '<option value="">Semua platform</option>' + Object.entries(PLATFORMS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
  $$('.pf-filter').forEach((s) => { s.innerHTML = pfOptions; });
  $('#hType').innerHTML = '<option value="">Semua jenis</option>' + Object.entries(TYPES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
  ['#tSearch', '#tPlatform', '#tStatus', '#tFrom', '#tTo'].forEach((s) => $(s).addEventListener('input', renderTrx));
  ['#hSku', '#hType', '#hPlatform', '#hFrom', '#hTo'].forEach((s) => $(s).addEventListener('input', renderHist));

  const inRange = (iso, from, to) => { const d = dayKey(iso); return (!from || d >= from) && (!to || d <= to); };
  function filteredTrx() {
    const q = norm($('#tSearch').value), pf = $('#tPlatform').value, st = $('#tStatus').value, from = $('#tFrom').value, to = $('#tTo').value;
    return db.orders.filter((o) => (!pf || o.platform === pf) && (!st || o.status === st) && inRange(o.createdAt, from, to) &&
      (!q || o.resi.includes(q) || o.items.some((i) => i.sku.includes(q))));
  }
  function filteredReturns() {
    const q = norm($('#tSearch').value), pf = $('#tPlatform').value, from = $('#tFrom').value, to = $('#tTo').value;
    return db.returns.filter((r) => (!pf || r.platform === pf) && inRange(r.at, from, to) && (!q || r.resi.includes(q) || r.items.some((i) => i.sku.includes(q))));
  }
  function historyRows() {
    // hitung stok berjalan per SKU (urut waktu), lalu filter
    const run = {}, rows = [];
    const sorted = [...db.ledger].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
    for (const e of sorted) { run[e.sku] = (run[e.sku] || 0) + e.qty; rows.push({ ...e, after: run[e.sku] }); }
    const sku = $('#hSku').value, ty = $('#hType').value, pf = $('#hPlatform').value, from = $('#hFrom').value, to = $('#hTo').value;
    return rows.filter((e) => (!sku || e.sku === sku) && (!ty || e.type === ty) && (!pf || e.platform === pf) && inRange(e.at, from, to)).reverse();
  }

  $('#trxCsv').addEventListener('click', () => {
    const rows = [['Tanggal Keluar', 'No Resi', 'Platform', 'SKU', 'Nama', 'Qty', 'Status', 'Tgl Batal', 'Tgl Retur']];
    for (const o of filteredTrx()) for (const i of o.items) {
      rows.push([fmtDate(o.createdAt), o.resi, PLATFORMS[o.platform], i.sku, pname(i.sku), i.qty, STATUS[o.status], o.cancelledAt ? fmtDate(o.cancelledAt) : '', o.returnedAt ? fmtDate(o.returnedAt) : '']);
    }
    csv(`transaksi-${dayKey(new Date())}.csv`, rows);
  });
  $('#returCsv').addEventListener('click', () => {
    const rows = [['Tanggal Retur', 'No Resi', 'Platform', 'SKU', 'Nama', 'Qty', 'Kondisi', 'Verifikasi', 'Catatan']];
    for (const r of filteredReturns()) for (const i of r.items) {
      rows.push([fmtDate(r.at), r.resi, PLATFORMS[r.platform], i.sku, pname(i.sku), i.qty, r.condition === 'BAGUS' ? 'Bagus' : 'Rusak', r.verified ? 'Terverifikasi' : 'Tidak terverifikasi', r.note]);
    }
    csv(`retur-${dayKey(new Date())}.csv`, rows);
  });
  $('#histCsv').addEventListener('click', () => {
    const rows = [['Tanggal', 'SKU', 'Nama', 'Jenis', 'Jumlah', 'Stok Setelah', 'Platform', 'Resi', 'Catatan']];
    for (const e of historyRows()) rows.push([fmtDate(e.at), e.sku, pname(e.sku), TYPES[e.type], e.qty, e.after, e.platform ? PLATFORMS[e.platform] : '', e.resi || '', e.note]);
    csv(`riwayat-stok-${dayKey(new Date())}.csv`, rows);
  });

  // =====================================================================
  // Laporan
  // =====================================================================
  $('#rDay').value = dayKey(new Date());
  $('#rMonth').value = monthKey(new Date());
  $('#rPeriod').addEventListener('input', () => { $('#rDay').hidden = $('#rPeriod').value !== 'day'; $('#rMonth').hidden = $('#rPeriod').value !== 'month'; renderReport(); });
  ['#rDay', '#rMonth'].forEach((s) => $(s).addEventListener('input', renderReport));

  function reportRange() {
    if ($('#rPeriod').value === 'day') {
      const [y, m, d] = ($('#rDay').value || dayKey(new Date())).split('-').map(Number);
      return { start: new Date(y, m - 1, d), end: new Date(y, m - 1, d + 1), label: new Date(y, m - 1, d).toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) };
    }
    const [y, m] = ($('#rMonth').value || monthKey(new Date())).split('-').map(Number);
    return { start: new Date(y, m - 1, 1), end: new Date(y, m, 1), label: new Date(y, m - 1, 1).toLocaleDateString('id-ID', { month: 'long', year: 'numeric' }) };
  }

  function buildReport() {
    const { start, end, label } = reportRange();
    const s = start.toISOString(), e = end.toISOString();
    const inP = (iso) => iso && iso >= s && iso < e;
    const keys = ['TIKTOK', 'SHOPEE', 'ALL'];
    const blank = () => ({ paket: 0, pcs: 0, batalPaket: 0, batalPcs: 0, rbPaket: 0, rbPcs: 0, rrPaket: 0, rrPcs: 0, unverified: 0 });
    const sum = { TIKTOK: blank(), SHOPEE: blank(), ALL: blank() };
    const perSku = {};
    const sk = (sku) => (perSku[sku] = perSku[sku] || { TIKTOK: 0, SHOPEE: 0, batal: 0, rb: 0, rr: 0 });
    for (const o of db.orders) {
      for (const k of [o.platform, 'ALL']) {
        if (inP(o.createdAt) && o.status !== 'BATAL') { sum[k].paket++; sum[k].pcs += sumQty(o.items); }
        if (o.status === 'BATAL' && inP(o.cancelledAt)) { sum[k].batalPaket++; sum[k].batalPcs += sumQty(o.items); }
      }
      if (inP(o.createdAt) && o.status !== 'BATAL') for (const i of o.items) sk(i.sku)[o.platform] += i.qty;
      if (o.status === 'BATAL' && inP(o.cancelledAt)) for (const i of o.items) sk(i.sku).batal += i.qty;
    }
    for (const r of db.returns) {
      if (!inP(r.at)) continue;
      for (const k of [r.platform, 'ALL']) {
        if (r.condition === 'BAGUS') { sum[k].rbPaket++; sum[k].rbPcs += sumQty(r.items); } else { sum[k].rrPaket++; sum[k].rrPcs += sumQty(r.items); }
        if (!r.verified) sum[k].unverified++;
      }
      for (const i of r.items) sk(i.sku)[r.condition === 'BAGUS' ? 'rb' : 'rr'] += i.qty;
    }
    const endIso = end > new Date() ? null : e;
    const stockEnd = stockMap(endIso);
    const summaryRows = [
      ['Paket keluar', (k) => sum[k].paket],
      ['Produk keluar (pcs)', (k) => sum[k].pcs],
      ['Batal (paket / pcs)', (k) => `${sum[k].batalPaket} / ${sum[k].batalPcs}`],
      ['Retur bagus (paket / pcs)', (k) => `${sum[k].rbPaket} / ${sum[k].rbPcs}`],
      ['Retur rusak (paket / pcs)', (k) => `${sum[k].rrPaket} / ${sum[k].rrPcs}`],
      ['Retur tidak terverifikasi (paket)', (k) => sum[k].unverified],
    ].map(([name, f]) => [name, ...keys.map(f)]);
    const skuRows = db.products.map((p) => {
      const x = perSku[p.sku] || { TIKTOK: 0, SHOPEE: 0, batal: 0, rb: 0, rr: 0 };
      return [p.sku, p.name, x.TIKTOK, x.SHOPEE, x.TIKTOK + x.SHOPEE, x.batal, x.rb, x.rr, stockEnd[p.sku] ?? 0];
    });
    const totals = skuRows.reduce((t, r) => t.map((v, i) => (i < 2 ? v : v + r[i])), ['TOTAL', '', 0, 0, 0, 0, 0, 0, 0]);
    return { label, summaryRows, skuRows, totals };
  }

  function renderReport() {
    const r = buildReport();
    $('#reportTitle').textContent = `Laporan ${$('#rPeriod').value === 'day' ? 'harian' : 'bulanan'}: ${r.label}`;
    $('#reportSummary').innerHTML = r.summaryRows.map((row) => `<tr>${row.map((c, i) => `<td class="${i ? 'num' : ''}">${i === 3 ? `<b>${c}</b>` : c}</td>`).join('')}</tr>`).join('');
    $('#reportSku').innerHTML = [...r.skuRows, r.totals].map((row, ri) => {
      const p = product(row[0]);
      const low = p && row[8] < (p.minStock ?? 0);
      return `<tr${ri === r.skuRows.length ? ' style="font-weight:700"' : ''}>${row.map((c, i) => `<td class="${i > 1 ? 'num' : ''} ${i === 0 ? 'mono' : ''} ${i === 8 && low ? 'low' : ''}">${esc(c)}</td>`).join('')}</tr>`;
    }).join('');
  }
  $('#reportCsv').addEventListener('click', () => {
    const r = buildReport();
    const rows = [[`Laporan ${r.label}`], [], ['Ringkasan', 'TikTok', 'Shopee', 'Gabungan'], ...r.summaryRows, [],
      ['SKU', 'Nama', 'Keluar TikTok', 'Keluar Shopee', 'Total Keluar', 'Batal', 'Retur Bagus', 'Retur Rusak', 'Stok Akhir'], ...r.skuRows, r.totals];
    const tag = $('#rPeriod').value === 'day' ? $('#rDay').value : $('#rMonth').value;
    csv(`laporan-${tag}.csv`, rows);
  });

  // =====================================================================
  // Data
  // =====================================================================
  $('#backupBtn').addEventListener('click', () => download(`backup-gudang-syr-${dayKey(new Date())}.json`, JSON.stringify(db, null, 2), 'application/json'));
  $('#restoreFile').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    let d;
    try { d = JSON.parse(await f.text()); } catch (err) { return toast('File backup tidak valid: ' + err.message); }
    if (!isValidDb(d)) return openModal({ title: 'Backup tidak dikenali', html: 'File ini bukan backup Gudang SYR (versi 2).', buttons: [{ label: 'OK', value: true, cls: 'primary' }] });
    const r = await openModal({ title: 'Timpa semua data?', html: `Backup berisi ${d.products.length} produk, ${d.orders.length} transaksi, ${d.returns.length} retur.`, buttons: [{ label: 'Batal', value: false }, { label: 'Ya, pulihkan', value: true, cls: 'danger' }] });
    if (!r.value) return;
    db = d; if (!db.label) db.label = { w: 50, h: 30 }; save(); render(); toast('Backup dipulihkan');
  });
  $('#resetBtn').addEventListener('click', async () => {
    if (syncCfg.url) return openModal({ title: 'Sinkron masih aktif', html: 'Reset hanya menghapus data di perangkat ini, lalu data akan kembali dari Google Sheet saat sinkron.<br><br>Untuk benar-benar mengosongkan: hapus isi tab-tab di Google Sheet, atau <b>Putuskan</b> sinkron dulu.', buttons: [{ label: 'OK', value: true, cls: 'primary' }] });
    const r = await openModal({ title: 'Reset ke data awal?', html: 'SEMUA transaksi, retur, riwayat stok, dan produk tambahan akan dihapus. Master kembali ke 13 SKU awal dengan stok 0.<br><br>Ketik <b>RESET</b> untuk konfirmasi:<input name="confirm">',
      buttons: [{ label: 'Batal', value: false }, { label: 'Reset', value: true, cls: 'danger', submit: true }],
      validate: () => (mval('confirm').trim().toUpperCase() === 'RESET' ? null : 'Ketik RESET untuk konfirmasi.') });
    if (!r.value) return;
    db = seed(); pkg = { items: [], stack: [] }; returDraft = null; save(); savePkg(); render(); toast('Data direset');
  });
  if (localStorage.getItem(OLD_KEY)) $('#oldDataBox').hidden = false;
  $('#oldDataBtn').addEventListener('click', () => download('data-versi-lama.json', localStorage.getItem(OLD_KEY) || '{}', 'application/json'));

  $('#saveRulesBtn').addEventListener('click', () => {
    const rules = [], bad = [];
    for (const line of $('#rulesInput').value.split('\n')) {
      const t = line.trim(); if (!t) continue;
      const m = t.toUpperCase().replace(/\s+/g, '').match(/^([A-Z0-9]+)=(TIKTOK|SHOPEE)$/);
      if (m) rules.push({ prefix: m[1], platform: m[2] }); else bad.push(t);
    }
    if (bad.length) return toast('Baris tidak valid: ' + bad.join(', '));
    db.rules = rules; db.settingsAt = nowIso(); save(); renderData(); toast(`${rules.length} aturan disimpan`);
  });
  $('#saveLabelBtn').addEventListener('click', () => {
    const w = +$('#labelW').value, h = +$('#labelH').value;
    if (!(w >= 20 && w <= 120 && h >= 15 && h <= 100)) return toast('Ukuran label tidak valid');
    db.label = { w, h }; db.settingsAt = nowIso(); save(); toast('Ukuran label disimpan');
  });

  // =====================================================================
  // Sinkron Google Sheets
  // =====================================================================
  const SYNC_KEY = 'wms-syr-sync';
  let syncCfg = Object.assign({ url: '', key: '', name: '', lastSync: null }, readJson(SYNC_KEY) || {});
  const saveSyncCfg = () => writeJson(SYNC_KEY, syncCfg);
  let syncing = false, syncAgain = false, syncTimer = null, syncState = 'idle', syncMsg = '', syncedSeq = -1;

  function setSync(state, msg) {
    syncState = state; syncMsg = msg || '';
    const el = $('#syncChip');
    if (!syncCfg.url) { el.hidden = true; return; }
    el.hidden = false;
    const pending = changeSeq !== syncedSeq;
    const t = syncCfg.lastSync ? new Date(syncCfg.lastSync).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) : '-';
    const map = {
      busy: ['⏳ Sinkron…', 'busy'],
      ok: [pending ? '● Belum tersinkron' : `☁ ${t}`, pending ? 'pending' : 'ok'],
      offline: ['⚠ Offline', 'pending'],
      error: ['⚠ Gagal sinkron', 'error'],
      idle: [pending ? '● Belum tersinkron' : `☁ ${t}`, pending ? 'pending' : 'ok'],
    };
    const [txt, cls] = map[state] || map.idle;
    el.textContent = txt; el.className = 'sync-chip ' + cls;
    el.title = syncMsg || (syncCfg.lastSync ? 'Terakhir sinkron ' + fmtDate(syncCfg.lastSync) : '');
    if (activeTab === 'data') renderSyncInfo();
  }
  function renderSyncInfo() {
    const box = $('#syncInfo'); if (!box) return;
    $('#syncUrl').value = $('#syncUrl').value || syncCfg.url;
    if (!syncCfg.url) { box.innerHTML = 'Belum terhubung. Data hanya tersimpan di perangkat ini.'; return; }
    box.innerHTML = `Terhubung sebagai <b>${esc(syncCfg.name || '-')}</b>. ` +
      `Terakhir sinkron: <b>${syncCfg.lastSync ? fmtDate(syncCfg.lastSync) : 'belum'}</b>.` +
      (changeSeq !== syncedSeq ? ' <b>Ada perubahan yang belum terkirim.</b>' : '') +
      (syncState === 'error' || syncState === 'offline' ? `<br><span class="minus">${esc(syncMsg)}</span>` : '');
  }

  function scheduleSync(delay) {
    if (!syncCfg.url) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => doSync(), delay ?? 2500);
  }
  window.__wmsSyncChanged = () => { if (syncCfg.url) { setSync(syncing ? 'busy' : 'idle'); scheduleSync(); } };

  async function doSync() {
    if (!syncCfg.url || !syncCfg.key || !window.WmsSync) return false;
    if (syncing) { syncAgain = true; return false; }
    if (navigator.onLine === false) { setSync('offline', 'Tidak ada internet. Data aman di perangkat dan akan dikirim saat online.'); return false; }
    syncing = true; setSync('busy');
    const W = window.WmsSync;
    let ok = false;
    try {
      for (let attempt = 0; attempt < 4 && !ok; attempt++) {
        const mark = changeSeq;
        const pull = await W.call(syncCfg.url, syncCfg.key, 'pull');
        const remote = W.canon(pull.data);
        const m = W.merge(db, remote);
        if (!W.same(m.db, remote)) {
          const res = await W.call(syncCfg.url, syncCfg.key, 'push', { baseVersion: pull.version, data: m.db });
          if (res.conflict) continue; // perangkat lain baru menulis → ambil ulang & gabung lagi
        }
        // terapkan; jika ada scan baru selama sinkron, gabungkan juga lalu sinkron lagi
        if (changeSeq !== mark) { db = W.merge(db, m.db).db; syncAgain = true; } else { db = m.db; syncedSeq = changeSeq; }
        writeJson(KEY, db);
        syncCfg.name = pull.name || syncCfg.name; syncCfg.lastSync = nowIso(); saveSyncCfg();
        if (m.conflicts.length) showAlert('warn', `⚠ Resi ${m.conflicts.map(esc).join(', ')} di-scan keluar di 2 perangkat. Yang dipakai: scan pertama (stok tidak dipotong dua kali).`);
        ok = true;
      }
      if (!ok) throw new Error('Data sedang ramai diubah perangkat lain, coba lagi.');
      setSync('ok'); render();
    } catch (e) {
      setSync(navigator.onLine === false ? 'offline' : 'error', e.message);
    } finally {
      syncing = false;
      if (syncAgain) { syncAgain = false; scheduleSync(1500); }
    }
    return ok;
  }

  $('#syncChip').addEventListener('click', () => { $('.tab[data-tab=data]').click(); doSync(); });
  $('#syncConnect').addEventListener('click', async () => {
    const url = $('#syncUrl').value.trim(), key = $('#syncKey').value.trim();
    if (!/^https:\/\/script\.google(usercontent)?\.com\/.+/.test(url)) return toast('URL harus URL Web App Apps Script (https://script.google.com/macros/s/…/exec)');
    if (key.length < 12) return toast('Kunci akses terlalu pendek');
    $('#syncConnect').disabled = true;
    try {
      const r = await window.WmsSync.call(url, key, 'ping');
      if (r.app !== 'gudang-syr') throw new Error('URL ini bukan API Gudang SYR.');
      syncCfg = { url, key, name: r.name, lastSync: null }; saveSyncCfg();
      $('#syncKey').value = '';
      toast(`Terhubung sebagai ${r.name}. Menyinkronkan…`);
      const ok = await doSync();
      if (ok) showAlert('save', `☁ Tersambung ke Google Sheets sebagai <b>${esc(r.name)}</b>. Data perangkat ini sudah digabung dengan Sheet.`);
    } catch (e) {
      openModal({ title: 'Gagal terhubung', html: esc(e.message), buttons: [{ label: 'OK', value: true, cls: 'primary' }] });
    } finally { $('#syncConnect').disabled = false; renderSyncInfo(); }
  });
  $('#syncNow').addEventListener('click', async () => {
    if (!syncCfg.url) return toast('Belum terhubung');
    const ok = await doSync(); toast(ok ? 'Sinkron selesai' : 'Sinkron gagal: ' + syncMsg);
  });
  $('#syncDisconnect').addEventListener('click', async () => {
    if (!syncCfg.url) return;
    const r = await openModal({ title: 'Putuskan sinkron?', html: 'Perangkat ini berhenti sinkron. Data di perangkat dan di Google Sheet <b>tidak dihapus</b>.' + (changeSeq !== syncedSeq ? '<br><br><b class="minus">Ada perubahan yang belum terkirim ke Sheet!</b>' : ''),
      buttons: [{ label: 'Batal', value: false }, { label: 'Putuskan', value: true, cls: 'danger' }] });
    if (!r.value) return;
    syncCfg = { url: '', key: '', name: '', lastSync: null }; saveSyncCfg(); $('#syncUrl').value = ''; setSync('idle'); renderSyncInfo();
  });
  $('#copyGasBtn').addEventListener('click', async () => {
    try {
      const code = await (await fetch('gas/Code.gs', { cache: 'no-store' })).text();
      await navigator.clipboard.writeText(code);
      toast('Kode Apps Script disalin. Tempel di editor Apps Script.');
    } catch (e) { window.open('gas/Code.gs', '_blank'); }
  });
  window.addEventListener('online', () => doSync());
  window.addEventListener('offline', () => setSync('offline', 'Tidak ada internet.'));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') doSync(); });
  setInterval(() => { if (document.visibilityState === 'visible' && !modalOpen) doSync(); }, 60000);

  // =====================================================================
  // Render
  // =====================================================================
  const stat = (label, val) => `<div class="stat"><b>${val}</b><span>${label}</span></div>`;
  function lowStockHtml() {
    const l = lowStock(); if (!l.length) return '';
    return `<details><summary>⚠ <b>${l.length} SKU stok di bawah minimum</b> (tap untuk lihat)</summary>` +
      l.map((p) => `<span class="mono">${esc(p.sku)}</span> ${esc(p.name)}: <b>${p.stock}</b> (min ${p.minStock})`).join('<br>') + '</details>';
  }
  function actionsHtml(o) {
    if (o.status === 'KELUAR') return `<button class="btn danger sm" data-act="batal" data-resi="${esc(o.resi)}">Tandai batal</button>`;
    if (o.status === 'BATAL') return `<button class="btn secondary sm" data-act="unbatal" data-resi="${esc(o.resi)}">↶ Urungkan batal</button>`;
    return '';
  }

  function renderPkg() {
    const n = sumQty(pkg.items);
    $('#pkgItems').innerHTML = n
      ? pkg.items.map((i) => `<div class="pkg-item"><div><b>${esc(pname(i.sku))}</b><br><span class="mono muted">${esc(i.sku)}</span></div><div class="q">× ${i.qty}</div></div>`).join('') +
        `<div class="pkg-total">Total ${n} pcs</div>`
      : '<div class="pkg-empty">Paket aktif kosong — scan barcode tas untuk mulai.</div>';
    const step = $('#pkgStep');
    step.textContent = n ? '2️⃣ Sekarang scan RESI' : '1️⃣ Scan TAS';
    step.className = 'step' + (n ? ' s2' : '');
    $('#pkgTitle').innerHTML = `Paket aktif ${pfBadge(ui.platform)}`;
    $('#undoItemBtn').disabled = !n; $('#clearPkgBtn').disabled = !n;
  }

  function renderScan() {
    renderPlatform(); renderPkg();
    if (ui.mode === 'retur') renderRetur();
    const low = lowStockHtml(); $('#lowStockScan').hidden = !low; $('#lowStockScan').innerHTML = low;
    const s = stockMap();
    $('#tapGrid').innerHTML = db.products.map((p) => `<button data-act="tap-sku" data-sku="${esc(p.sku)}">${esc(p.name)}<small>${esc(p.sku)} · stok ${s[p.sku]}</small></button>`).join('');
    const today = dayKey(new Date());
    const t = db.orders.filter((o) => dayKey(o.createdAt) === today && o.status !== 'BATAL');
    const by = (pf) => t.filter((o) => o.platform === pf);
    $('#todayStats').innerHTML =
      stat('Paket TikTok', by('TIKTOK').length) + stat('Paket Shopee', by('SHOPEE').length) +
      stat('Total pcs keluar', t.reduce((n, o) => n + sumQty(o.items), 0)) +
      stat('Batal hari ini', db.orders.filter((o) => o.cancelledAt && dayKey(o.cancelledAt) === today).length) +
      stat('Retur hari ini', db.returns.filter((r) => dayKey(r.at) === today).length);
    $('#recentList').innerHTML = db.orders.slice(0, 10).map((o) => `
      <div class="item ${o.status}"><div class="pair"><span class="mono pair-resi"><b>${esc(o.resi)}</b></span><span class="pair-arrow">↔</span>
        <span class="pair-items">${o.items.map((i) => `<b>${esc(pname(i.sku))}</b>${i.qty > 1 ? ' ×' + i.qty : ''} <span class="mono muted">${esc(i.sku)}</span>`).join('<br>')}</span>
        <div class="muted pair-meta">${pfBadge(o.platform)} ${fmtDate(o.createdAt)}</div></div>
        <div class="actions"><span class="badge ${o.status}">${STATUS[o.status]}</span>${actionsHtml(o)}</div></div>`).join('') || '<p class="muted">Belum ada transaksi.</p>';
  }

  function renderTrx() {
    const list = filteredTrx();
    const active = list.filter((o) => o.status !== 'BATAL');
    $('#trxStats').innerHTML = stat('Total resi', list.length) + stat('Pcs keluar (tanpa batal)', active.reduce((n, o) => n + sumQty(o.items), 0)) +
      stat('Keluar', list.filter((o) => o.status === 'KELUAR').length) + stat('Batal', list.filter((o) => o.status === 'BATAL').length) +
      stat('Retur', list.filter((o) => o.status === 'RETUR').length);
    $('#trxTable').innerHTML = list.map((o) => `<tr class="${o.status}">
        <td>${fmtDate(o.createdAt)}</td><td class="mono"><b>${esc(o.resi)}</b></td><td>${pfBadge(o.platform)}</td>
        <td>${itemsHtml(o.items)}</td><td class="num">${sumQty(o.items)}</td>
        <td><span class="badge ${o.status}">${STATUS[o.status]}</span>${o.cancelledAt ? `<br><small class="muted">${fmtDate(o.cancelledAt)}</small>` : ''}${o.returnedAt ? `<br><small class="muted">${fmtDate(o.returnedAt)}</small>` : ''}</td>
        <td>${actionsHtml(o)}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">Tidak ada data.</td></tr>';
    $('#returTable').innerHTML = filteredReturns().map((r) => `<tr>
        <td>${fmtDate(r.at)}</td><td class="mono"><b>${esc(r.resi)}</b></td><td>${pfBadge(r.platform)}</td><td>${itemsHtml(r.items)}</td>
        <td><span class="badge ${r.condition}">${r.condition === 'BAGUS' ? 'Bagus' : 'Rusak'}</span></td>
        <td>${r.verified ? '✔ Terverifikasi' : '<span class="badge UNVERIFIED">Tidak terverifikasi</span>'}</td><td>${esc(r.note)}</td></tr>`).join('') ||
      '<tr><td colspan="7" class="muted">Belum ada retur.</td></tr>';
  }

  function renderProducts() {
    const low = lowStockHtml(); $('#lowStockProd').hidden = !low; $('#lowStockProd').innerHTML = low;
    const s = stockMap();
    $('#productTable').innerHTML = db.products.map((p) => {
      const isLow = s[p.sku] < (p.minStock ?? 0);
      return `<tr><td class="mono"><b>${esc(p.sku)}</b></td><td>${esc(p.name)}<br><small class="muted">${esc(db.models[p.model] || p.model)}</small></td>
        <td>${esc(db.colors[p.color] || p.color)}</td>
        <td class="num ${isLow ? 'low' : ''}"><b>${s[p.sku]}</b>${isLow ? ' <span class="badge LOW">MIN</span>' : ''}</td><td class="num">${p.minStock ?? 0}</td>
        <td><div class="actions">
          <button class="btn ok sm" data-act="stock-add" data-sku="${esc(p.sku)}">+ Tambah stok</button>
          <button class="btn warn sm" data-act="stock-fix" data-sku="${esc(p.sku)}">Koreksi stok</button>
          <button class="btn secondary sm" data-act="label" data-sku="${esc(p.sku)}">🏷 Label</button>
          <button class="btn secondary sm" data-act="history" data-sku="${esc(p.sku)}">Riwayat</button>
          <button class="btn secondary sm" data-act="edit-product" data-sku="${esc(p.sku)}">Edit</button>
          <button class="btn secondary sm" data-act="del-product" data-sku="${esc(p.sku)}">Hapus</button></div></td></tr>`;
    }).join('') || '<tr><td colspan="6" class="muted">Belum ada produk.</td></tr>';
    const chips = (map) => Object.entries(map).map(([k, v]) => `<span><b class="mono">${esc(k)}</b> = ${esc(v)}</span>`).join('');
    $('#modelList').innerHTML = chips(db.models);
    $('#colorList').innerHTML = chips(db.colors);
  }

  function renderHist() {
    const sel = $('#hSku'), cur = sel.value;
    sel.innerHTML = '<option value="">Semua SKU</option>' + db.products.map((p) => `<option value="${esc(p.sku)}">${esc(p.sku)} – ${esc(p.name)}</option>`).join('');
    sel.value = product(cur) ? cur : '';
    $('#histTable').innerHTML = historyRows().map((e) => `<tr><td>${fmtDate(e.at)}</td><td class="mono">${esc(e.sku)}</td><td>${TYPES[e.type] || e.type}</td>
        <td class="num ${e.qty > 0 ? 'plus' : e.qty < 0 ? 'minus' : ''}">${e.qty > 0 ? '+' : ''}${e.qty}</td><td class="num">${e.after}</td>
        <td>${pfBadge(e.platform)}</td><td class="mono">${esc(e.resi || '')}</td><td>${esc(e.note)}</td></tr>`).join('') ||
      '<tr><td colspan="8" class="muted">Belum ada riwayat.</td></tr>';
  }

  $('#volInput').addEventListener('input', () => { ui.volume = +$('#volInput').value; saveUi(); });
  $('#volInput').addEventListener('change', () => beep('ok'));
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-test-sound]'); if (!b) return;
    unlockAudio(); const was = ui.sound; ui.sound = true; beep(b.dataset.testSound); ui.sound = was;
  });
  $('#confirmBatalChk').addEventListener('change', () => { ui.confirmBatal = $('#confirmBatalChk').checked; saveUi(); toast(ui.confirmBatal ? 'Pop-up cek batal: AKTIF' : 'Pop-up cek batal: MATI (langsung simpan)'); });
  function renderData() {
    renderSyncInfo();
    $('#confirmBatalChk').checked = !!ui.confirmBatal;
    $('#volInput').value = ui.volume ?? 0.6;
    $('#rulesInput').value = db.rules.map((r) => `${r.prefix}=${r.platform}`).join('\n');
    $('#labelW').value = db.label.w; $('#labelH').value = db.label.h;
  }

  function render() {
    renderScan();
    if (activeTab === 'trx') renderTrx();
    if (activeTab === 'produk') renderProducts();
    if (activeTab === 'riwayat') renderHist();
    if (activeTab === 'laporan') renderReport();
    if (activeTab === 'data') renderData();
  }

  renderMode();
  render();
  setSync('idle');
  if (syncCfg.url) doSync();
  focusScan();
})();
