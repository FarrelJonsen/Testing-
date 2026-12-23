# 📦 Gudang SYR – Warehouse Management

Aplikasi web untuk mengurus stok tas dan paket jualan online **TikTok & Shopee**: scan barang keluar, scan retur, master produk & stok, riwayat stok, cetak label barcode, dan laporan.

Tanpa server & tanpa instalasi — buka `index.html` (atau lewat GitHub Pages: `https://farreljonsen.github.io/Testing-/`). Data tersimpan di browser perangkat yang dipakai (localStorage).

## Struktur file

| File | Isi |
|---|---|
| `index.html` | Tampilan: tab Scan, Transaksi, Produk & Stok, Riwayat Stok, Laporan, Data |
| `assets/app.js` | Semua logika: data, scan keluar/retur, stok, laporan, modal, kamera |
| `assets/barcode.js` | Generator barcode Code 128 (SVG) untuk label |
| `assets/sync.js` | Sinkron Google Sheets: penggabungan data antar-perangkat + panggilan API |
| `gas/Code.gs` | Kode server Google Apps Script (dipasang di Google Sheet Anda) |
| `SETUP-GOOGLE-SHEETS.md` | Panduan pemasangan sinkron & pengaturan akses |
| `assets/camera.js` | Pemindai kamera (resolusi penuh; detektor bawaan HP atau ZXing) |
| `labels/SYRA_barcode_100x150_besar.pdf` | Lembar label 13 SKU, barcode besar (5 label per halaman 100×150 mm) |
| `assets/style.css` | Gaya tampilan + tata letak cetak label |

Library eksternal satu-satunya: `@zxing/library` (cadangan pembaca barcode kamera, butuh internet).

## Tips scan
- **Scanner USB/Bluetooth** paling andal. Output seperti `syr_sel_brn` atau `SYR SEL BRN` otomatis dikenali.
- **Kamera**: harus lewat `https://` (GitHub Pages). Jarak ±10–20 cm, barcode di dalam kotak hijau, garis merah melintang barcode.
  Pakai tombol **Senter**/**Zoom** jika tersedia. Barcode besar (`labels/…_besar.pdf`) lebih mudah dibaca kamera.

## Model data (localStorage `wms-syr-v2`)

- `products` – SKU, model, warna, nama, stok minimum
- `ledger` – riwayat stok; **stok = jumlah semua entri ledger** per SKU
  (jenis: Tambah stok, Koreksi, Keluar, Batal, Retur bagus, Retur rusak)
- `orders` – transaksi keluar per resi: platform, isi, status `Keluar` / `Batal` / `Retur`
- `returns` – retur: kondisi Bagus/Rusak, terverifikasi atau tidak
- `models`, `colors` – kode model & warna; `rules` – aturan tebak platform; `label` – ukuran label

## Alur kerja

### Scan keluar (pairing tas ↔ resi)
1. Pilih platform **TikTok / Shopee** (tombol besar di atas).
2. Pasangkan satu per satu: **scan tas** (`SYR-…`) → **scan resi** → langsung tersimpan (bunyi) → tas berikutnya → resinya, dst.
   Daftar "Pasangan resi ↔ tas" dan tab Transaksi menunjukkan resi mana berisi tas apa.
3. Scan tas kedua sebelum resi → aplikasi bertanya: **gabung** (1 resi isi beberapa tas), **ganti** tas, atau **abaikan**.
4. Resi saat paket kosong → ditolak. Resi yang sudah pernah keluar → peringatan **scan ganda**.
   Resi terlihat milik platform lain → peringatan & pilih platform.
5. Pesanan batal → **Tandai batal** (di pesan sukses, daftar pasangan, atau tab Transaksi) → stok kembali.
   Salah pencet batal? Tab **Transaksi** → **↶ Urungkan batal** → status kembali *Keluar* dan stok dikurangi lagi.
   Pop-up "Sudah dicek tidak batal?" sebelum simpan bisa diaktifkan di tab **Data**.

### Scan retur
Mode **Scan Retur** → scan resi → tampil platform, isi, tanggal kirim → pilih **Bagus** (masuk stok) atau **Rusak** (tidak masuk stok).
Resi tidak ditemukan → input manual, ditandai **tidak terverifikasi**. Satu resi hanya bisa diretur sekali.

### Produk & stok
Tambah/edit/hapus produk (SKU otomatis dari model + warna), **Tambah stok** (produksi) dan **Koreksi stok** (opname) dengan catatan wajib,
batas stok minimum per produk, dan **cetak label** barcode Code 128 untuk printer thermal (ukuran default 50×30 mm, bisa diubah).

### Laporan
Harian / bulanan, kolom TikTok – Shopee – Gabungan: paket & pcs keluar, batal, retur bagus/rusak, serta per SKU + stok akhir. Export CSV.

## Aturan tebak platform (default, bisa diubah di tab Data)
`SPX=SHOPEE`, `JX/JP/JT/TT=TIKTOK`. Kurir yang sama bisa dipakai di dua platform, jadi ini hanya peringatan.

## Sinkron Google Sheets & akses
Data bisa disinkronkan ke Google Sheet milik Anda (lihat **SETUP-GOOGLE-SHEETS.md**). Akses dibatasi dengan **kunci akses per orang**
di tab *Akses* pada Sheet; cabut kapan saja. Link aplikasi di GitHub Pages bisa dibuka siapa pun, tetapi tanpa kunci hanya berisi aplikasi kosong.

## Backup
Tab **Data** → *Download Backup (JSON)* / *Restore*. Lakukan berkala.
