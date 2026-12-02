# ☁ Panduan Sinkron Google Sheets – Gudang SYR

Dengan sinkron, data stok, transaksi, retur, dan riwayat tersimpan di **Google Sheet milik Anda**:
- tetap aman walau HP/tablet rusak atau hilang,
- bisa dipakai di beberapa perangkat sekaligus (data digabung otomatis),
- bisa dilihat & dianalisis langsung di Google Sheets / Excel.

> 💡 Lakukan pemasangan ini dari **laptop/komputer** (lebih mudah). Cukup sekali.

---

## 1. Buat Google Sheet
1. Buka <https://sheets.new> dengan akun Google **bisnis Anda**.
2. Beri nama, mis. **Gudang SYR – Data**.

## 2. Tempel kode Apps Script
1. Di Sheet: menu **Extensions → Apps Script**.
2. Hapus semua isi `Code.gs`, lalu tempel isi file [`gas/Code.gs`](gas/Code.gs).
   (Di aplikasi: tab **Data → 📋 Salin kode Apps Script** untuk menyalin otomatis.)
3. Klik 💾 **Save**.

## 3. Jalankan setup
1. Di toolbar editor, pilih fungsi **`setup`** → klik **▶ Run**.
2. Google akan minta izin → **Review permissions** → pilih akun Anda →
   **Advanced → Go to … (unsafe)** → **Allow**.
   (Peringatan "unsafe" muncul karena skrip ini buatan Anda sendiri, bukan dari Google. Skrip hanya mengakses Sheet ini.)
3. Kembali ke Sheet: sekarang ada tab **Produk, Transaksi, Retur, Riwayat, Kode, Pengaturan, Akses**.
   Di tab **Akses** ada baris **Pemilik** beserta **kunci akses** (20 huruf/angka).

## 4. Deploy sebagai Web App
1. Di editor Apps Script: **Deploy → New deployment**.
2. Klik ⚙ → pilih **Web app**.
3. Isi:
   - **Execute as:** `Me`
   - **Who has access:** `Anyone`
4. **Deploy** → salin **Web app URL** (berakhiran `/exec`).

> "Anyone" artinya alamat ini bisa dihubungi, **tetapi setiap permintaan wajib membawa kunci akses yang aktif**.
> Tanpa kunci yang benar, server menjawab *AKSES_DITOLAK* dan tidak mengirim data apa pun.

## 5. Hubungkan aplikasi
Di setiap perangkat yang dipakai:
1. Buka aplikasi → tab **Data → ☁ Sinkron Google Sheets**.
2. Tempel **URL Web App** dan **kunci akses** → **Hubungkan**.
3. Status di pojok kanan atas: **☁ jam** = tersinkron, **● Belum tersinkron** = ada perubahan menunggu,
   **⚠ Offline / Gagal** = belum terkirim (data tetap aman di perangkat, dikirim otomatis saat online).

Sinkron berjalan otomatis: beberapa detik setelah setiap perubahan, setiap 1 menit, dan saat aplikasi dibuka.

---

## 🔐 Mengatur siapa yang boleh akses

| Mau apa | Caranya |
|---|---|
| **Tambah orang/perangkat** | Di Sheet: menu **Gudang SYR → Buat kunci akses baru** → isi nama → berikan kuncinya ke orang itu |
| **Cabut akses** | Tab **Akses** → ubah kolom **Aktif** menjadi `TIDAK` (atau hapus barisnya). Berlaku langsung. |
| **Lihat siapa yang aktif** | Kolom **Terakhir dipakai** di tab Akses |
| **Kunci bocor** | Cabut kunci lama, buat kunci baru |

Tips keamanan:
- Berikan **satu kunci per orang/perangkat**, supaya bisa dicabut satu per satu.
- **Jangan bagikan Google Sheet** ke publik / "Anyone with the link". Kalau perlu orang lain melihat Sheet-nya, share ke email mereka sebagai **Viewer**. Hanya Anda (pemilik) yang perlu akses Editor.
- Jangan tempel URL + kunci di grup chat.
- Link aplikasi (`github.io`) boleh diketahui orang lain: tanpa kunci akses, mereka hanya melihat aplikasi kosong.

---

## Aturan mengedit Sheet secara manual
- ✅ Boleh diubah langsung di Sheet: **Nama** dan **Stok Min** di tab **Produk**, serta tab **Akses**.
- ❌ Jangan ubah/hapus baris di **Transaksi, Retur, Riwayat** — gunakan aplikasi (Tandai batal, Koreksi stok, dll.).
  Baris yang dihapus manual akan muncul lagi dari perangkat yang masih menyimpannya.
- Kolom **Stok Sekarang** dan **Waktu (lokal)** dihitung otomatis — hanya untuk dibaca.

## Kalau ada pembaruan kode `gas/Code.gs`
Tempel kode baru di editor Apps Script → **Deploy → Manage deployments → ✏ Edit → Version: New version → Deploy**.
URL tetap sama, tidak perlu mengubah apa pun di aplikasi.

## Pemecahan masalah
| Pesan | Penyebab / solusi |
|---|---|
| *Kunci akses salah atau sudah dicabut* | Cek kunci di tab Akses, kolom Aktif harus `YA` |
| *Balasan bukan data aplikasi* | Deploy belum "Who has access: Anyone", atau URL bukan yang berakhiran `/exec` |
| *Tidak bisa terhubung ke Google* | Tidak ada internet. Data aman di perangkat, sinkron otomatis saat online |
| Resi "di-scan keluar di 2 perangkat" | Resi sama di-scan di dua perangkat. Yang dipakai scan pertama; stok hanya dipotong sekali |
