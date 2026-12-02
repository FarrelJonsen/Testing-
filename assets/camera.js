/*
 * Pemindai barcode via kamera.
 * Membaca bagian tengah gambar kamera pada RESOLUSI ASLI (tidak diperkecil mengikuti ukuran preview),
 * sehingga barcode kecil/garis tipis (mis. label 50 mm) tetap terbaca.
 * Decoder: BarcodeDetector bawaan browser (Chrome Android) bila ada, fallback ke ZXing.
 */
(function (global) {
  'use strict';
  const FORMATS = ['code_128', 'code_39', 'code_93', 'ean_13', 'qr_code', 'data_matrix'];
  let stream = null, video = null, timer = null, running = false;
  let detector = null, zxReader = null, onCode = null, zoomed = false, torchOn = false;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  async function makeDetector() {
    if (!('BarcodeDetector' in global)) return null;
    try {
      const supported = await global.BarcodeDetector.getSupportedFormats();
      const fmts = FORMATS.filter((f) => supported.includes(f));
      if (!fmts.includes('code_128')) return null;
      return new global.BarcodeDetector({ formats: fmts });
    } catch (_) { return null; }
  }

  function makeZxing() {
    const Z = global.ZXing; if (!Z) return null;
    const hints = new Map();
    const F = Z.BarcodeFormat;
    hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [F.CODE_128, F.CODE_39, F.CODE_93, F.EAN_13, F.QR_CODE, F.DATA_MATRIX]);
    hints.set(Z.DecodeHintType.TRY_HARDER, true);
    const r = new Z.MultiFormatReader(); r.setHints(hints);
    return r;
  }

  /** Salin area tengah (lebar 90%, tinggi 45%) dari frame kamera ke canvas, resolusi asli (maks 1600 px). */
  function grab() {
    const vw = video.videoWidth, vh = video.videoHeight;
    if (!vw || !vh) return false;
    const sw = Math.round(vw * 0.9), sh = Math.round(vh * 0.45);
    const sx = Math.round((vw - sw) / 2), sy = Math.round((vh - sh) / 2);
    const scale = Math.min(1, 1600 / sw);
    canvas.width = Math.round(sw * scale); canvas.height = Math.round(sh * scale);
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    return true;
  }

  async function decodeOnce() {
    if (!grab()) return null;
    if (detector) {
      try {
        const res = await detector.detect(canvas);
        if (res.length) return res[0].rawValue;
      } catch (_) { /* jatuh ke ZXing */ }
    }
    if (zxReader) {
      const Z = global.ZXing;
      try {
        const bmp = new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(canvas)));
        return zxReader.decodeWithState(bmp).getText();
      } catch (_) { /* tidak ketemu di frame ini */ } finally { zxReader.reset(); }
    }
    return null;
  }

  async function loop() {
    if (!running) return;
    const t0 = performance.now();
    let text = null;
    try { text = await decodeOnce(); } catch (_) { /* abaikan */ }
    if (!running) return;
    if (text && onCode) onCode(text);
    // jeda adaptif agar HP tidak panas
    timer = setTimeout(loop, Math.max(60, 150 - (performance.now() - t0)));
  }

  function track() { return stream && stream.getVideoTracks()[0]; }
  function caps() { const t = track(); try { return (t && t.getCapabilities) ? t.getCapabilities() : {}; } catch (_) { return {}; } }

  async function start(container, cb) {
    onCode = cb;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Browser tidak mendukung kamera. Buka lewat https:// (mis. GitHub Pages) di Chrome.');
    }
    detector = await makeDetector();
    zxReader = makeZxing();
    if (!detector && !zxReader) throw new Error('Library pembaca barcode gagal dimuat (cek koneksi internet).');
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
    });
    const t = track(), c = caps();
    if (c.focusMode && c.focusMode.includes('continuous')) {
      try { await t.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }); } catch (_) { /* opsional */ }
    }
    container.innerHTML = '<div class="cam-wrap"><video playsinline muted autoplay></video><div class="cam-box"></div><div class="cam-line"></div></div>';
    video = container.querySelector('video');
    video.srcObject = stream;
    await video.play();
    running = true; zoomed = false; torchOn = false;
    loop();
    return { engine: detector ? 'detektor bawaan' : 'ZXing', torch: !!c.torch, zoom: !!(c.zoom && c.zoom.max > 1) };
  }

  async function stop() {
    running = false; clearTimeout(timer);
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
    if (video) { video.srcObject = null; video = null; }
  }

  async function toggleTorch() {
    const t = track(); if (!t) return false;
    torchOn = !torchOn;
    try { await t.applyConstraints({ advanced: [{ torch: torchOn }] }); } catch (_) { torchOn = false; }
    return torchOn;
  }

  async function toggleZoom() {
    const t = track(), c = caps(); if (!t || !c.zoom) return 1;
    zoomed = !zoomed;
    const z = zoomed ? Math.min(c.zoom.max, Math.max(c.zoom.min || 1, 2)) : (c.zoom.min || 1);
    try { await t.applyConstraints({ advanced: [{ zoom: z }] }); } catch (_) { /* opsional */ }
    return z;
  }

  global.BarcodeCam = { start, stop, toggleTorch, toggleZoom, isRunning: () => running };
})(window);
