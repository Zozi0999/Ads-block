# Panduan Instalasi & Penggunaan — ZOZ AdShield E5

Ekstensi Chrome/Chromium Manifest V3 berbasis model embedding lokal **`zoz_e5_small_id_en_int8`** (384-dimensi ONNX INT8) untuk memblokir iklan DOM, jaringan pelacak, serta menolak mentah-mentah redirect/popunder iklan sehingga pengguna tetap aman di halaman asal tanpa refresh.

## Cara Memasang di Browser (Chrome / Edge / Brave)

1. Buka `chrome://extensions` (atau `edge://extensions` / `brave://extensions`).
2. Aktifkan **Developer mode** (Mode pengembang) di pojok kanan atas.
3. Klik **Load unpacked** (Muat yang belum dibuka).
4. Pilih folder:
   `C:\Users\user\Downloads\kumpulan exrenseion\zoz-adshield-e5`
5. Pin ikon **ZOZ AdShield E5** di toolbar browser.

## Cara Kerja Proteksi

1. **Anti-Redirect Zero-Refresh (`content/anti-redirect-main.js` + `background.js`)**:
   - Mencegat `window.navigation` (`navigate`), `window.open`, klik tautan sintetis tersembunyi, pengiriman form redirect iklan, tag `<meta http-equiv="refresh">`, serta overlay transparan *click-hijack*.
   - Jika situs mencoba mengalihkan pengguna ke halaman iklan atau membuka tab popunder, pengalihan langsung dibatalkan/tab iklan ditutup otomatis, sementara halaman Anda tetap utuh tanpa refresh atau kehilangan posisi scroll.
2. **Scanner Semantik AI `zoz_e5_small` (`offscreen/offscreen.js` + `content/ad-shield-isolated.js`)**:
   - Menganalisis teks elemen mencurigakan, banner promosi, tombol unduh palsu, iklan judi/slot, dan URL tujuan secara lokal 100% offline di browser (tanpa internet/API eksternal).
   - Menandai domain iklan yang terdeteksi ke daftar blokir instan dan menambahkan aturan sesi DNR untuk sub-resource-nya.
3. **Filter Jaringan DNR (`rules/ad_network_rules.json`)**:
   - Memblokir skrip/iframe/beacon jaringan iklan utama sebelum dimuat.

## Pengujian Cepat

1. Klik ikon **ZOZ AdShield E5** di toolbar.
2. Pastikan status model menunjukkan **`zoz_e5_small Siap (63 prototipe)`**.
3. Gunakan kotak **Uji Langsung dengan zoz_e5_small** di popup untuk mencoba teks/URL (misalnya `onclickalgo.com/afu.php?zoneid=123` atau `DAFTAR SLOT GACOR MAXWIN` vs `github.com/releases`).
