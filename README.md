# ZOZ AdShield E5 (`Ads-block`)

Ekstensi browser **Chrome / Chromium (Manifest V3)** bertenaga kecerdasan buatan lokal **`zoz_e5_small`** (ONNX INT8 384-dimensi, berjalan 100% offline di dalam browser) untuk memblokir iklan web, menolak redirect/popunder secara *zero-refresh*, memblokir iklan video YouTube, merekomendasikan video cerdas 5-cabang paralel kooperatif, serta menampilkan antarmuka popup botani hidup dengan sulur bunga dan daun yang bergoyang tertiup angin.

---

## Fitur Utama

1. **Anti-Redirect Zero-Refresh & Wajib Klik 2x**
   - Mencegat `window.navigation`, `window.open`, klik tautan sintetis tersembunyi, pengiriman form redirect, `<meta http-equiv="refresh">`, dan lapisan transparan *click-hijack* tanpa me-refresh halaman aktif.
   - Proteksi **Wajib Klik 2x** untuk tautan keluar situs: klik pertama diblokir terlebih dahulu, klik kedua dalam 4 detik dilanjutkan apabila aman.

2. **Scanner DOM Semantik AI `zoz_e5_small` (Offline)**
   - Menganalisis teks elemen, banner promosi, iklan judi/slot, tombol unduh palsu, dan URL mencurigakan secara lokal di *offscreen document* menggunakan ONNX Runtime Web (`models/zoz_e5_small`).
   - Tersedia 3 tingkat sensitivitas (**Santai**, **Seimbang**, **Agresif**) dan fitur **Uji Langsung** di popup untuk mengevaluasi URL atau teks iklan.

3. **Blokir Iklan Video & YouTube AdShield**
   - Memblokir dan melewati iklan pre-roll, VAST/VPAID, serta overlay/banner iklan di dalam pemutar video dan feed YouTube.

4. **Filter Jaringan Browser DNR (`declarativeNetRequest`)**
   - Memblokir permintaan jaringan skrip pelacak, beacon iklan, dan iframe jaringan iklan sebelum dimuat.

5. **Algoritma Rekomendasi Video AI — 5 Cabang Paralel Kooperatif**
   - Memecah konteks judul, tagar, dan kreator video yang sedang ditonton atau disukai (*Like*) ke **5 cabang paralel** (*Inti*, *Tagar*, *Kreator*, *Eksplorasi*, *Eksentrisitas*) dengan berbagi jejak kooperatif (*trail relay*).
   - Menyajikan hasil rekomendasi dalam **grid multi-kolom desktop yang rapi** (4 kolom di layar lebar, 3 kolom di layar laptop, dan responsif di bawah pemutar video saat layar sempit), dilengkapi kontrol **Fokus Mirip** dan **+ Lebih Banyak**.
   - Mendukung klasterisasi minat berdasarkan riwayat *Like* di YouTube dan TikTok.

6. **Tema Ikon & Lencana `Premium Ultra VIP`**
   - Mengubah logo YouTube di pojok kiri atas menjadi gradien **silver keunguan** metalik tersambung dengan lencana **`Premium Ultra VIP`** yang otomatis menyesuaikan mode terang, mode gelap, maupun tampilan mobile, dilengkapi tombol On/Off.

7. **Popup Video Mengambang (Picture-in-Picture / Always On Top)**
   - Memungkinkan pemutaran video mengambang saat berpindah tab atau aplikasi dengan toggle atau pintasan keyboard **`Alt+P`**.

8. **UI Popup Botani Hidup (*Living Breeze Canopy*)**
   - Antarmuka popup bergaya gelap dilengkapi dahan pohon di kanopi atas, sulur daun ivy merambat, untaian lumut menjuntai, dan 33 bunga serta kelopak di sisi kiri-kanan yang **bergoyang halus mengikuti hembusan angin** (berbasis SVG + animasi CSS compositor).
   - Dilengkapi tombol **`Angin: Hidup / Jeda`** dan penghormatan otomatis terhadap preferensi sistem `prefers-reduced-motion`.

---

## Bukti Tangkapan Layar (Uji Nyata di Chromium)

### 1. Antarmuka Popup Ekstensi (Tanaman & Bunga Bergoyang Tertiup Angin)

| Tampilan Atas Popup | Saat Di-Scroll ke Modul Proteksi |
| :---: | :---: |
| ![Popup Botanical UI Top](assets/screenshots/popup-botanical-ui.png) | ![Popup Botanical UI Scroll](assets/screenshots/popup-botanical-scroll.png) |

### 2. YouTube Beranda — Grid Multi-Kolom AI & Ikon `Premium Ultra VIP`

| Mode Gelap (4 Kolom Desktop) | Mode Terang (4 Kolom Desktop) |
| :---: | :---: |
| ![YouTube Home Dark](assets/screenshots/youtube-home-dark-grid.png) | ![YouTube Home Light](assets/screenshots/youtube-home-light-grid.png) |

### 3. Halaman Tonton YouTube (Watch Sidebar & Mode Responsif)

| Watch Mode Gelap | Watch Mode Terang |
| :---: | :---: |
| ![YouTube Watch Dark](assets/screenshots/youtube-watch-dark.png) | ![YouTube Watch Light](assets/screenshots/youtube-watch-light.png) |

| Watch Layar Sedang (`960px` — Grid 3 Kolom di Bawah Pemutar) |
| :---: |
| ![YouTube Watch Responsive 960px](assets/screenshots/youtube-watch-responsive.png) |

---

## Cara Instalasi (Load Unpacked)

> **Catatan Model & Runtime AI**:
> - Berkas model quantized ONNX (`models/zoz_e5_small/onnx/model_quantized.onnx`) disimpan menggunakan **Git LFS**.
> - Berkas vendor `lib/transformers.min.js` (`@huggingface/transformers@4.3.2`) tidak ikut disimpan ke Git karena pemicu *false-positive* GitHub Push Protection terhadap nama kelas `Mistral3ForConditionalGeneration` di dalam bundel vendor tersebut, sehingga dapat diunduh langsung pada langkah ke-2.

1. Clone repositori beserta berkas model Git LFS:
   ```bash
   git lfs install
   git clone https://github.com/Zozi0999/Ads-block.git
   cd Ads-block
   ```
2. Unduh runtime `@huggingface/transformers@4.3.2` ke `lib/transformers.min.js`:
   ```bash
   curl -L "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.min.js" -o lib/transformers.min.js
   ```
3. Buka browser berbasis Chromium (`chrome://extensions`, `edge://extensions`, atau `brave://extensions`).
4. Aktifkan **Developer mode** di pojok kanan atas.
5. Klik **Load unpacked** lalu pilih folder `Ads-block`.
6. Pin ikon **ZOZ AdShield E5** di toolbar browser, lalu pastikan status model menampilkan **`zoz_e5_small Siap`**.

---

## Struktur Proyek

```text
Ads-block/
├── manifest.json                 # Konfigurasi Manifest V3, izin, & content scripts
├── background.js                 # Service worker, orkestrasi E5, DNR, & status AI
├── popup/
│   ├── popup.html                # Struktur UI popup & wadah kanopi botani
│   ├── popup.css                 # Gaya UI gelap + animasi ayunan angin compositor
│   ├── popup.js                  # Logika pengaturan, statistik, & uji langsung E5
│   └── botanical-canopy.js       # Generator SVG dahan, sulur ivy, lumut, & bunga hidup
├── content/
│   ├── anti-redirect-main.js     # Pencegat redirect & popunder zero-refresh (MAIN world)
│   ├── ad-shield-isolated.js     # Pemindai DOM semantik & pelindung header situs
│   ├── video-ad-shield.js        # Pemblokir iklan pre-roll & overlay video player
│   ├── video-recommender.js      # Mesin rekomendasi 5-cabang & grid kartu YouTube/TikTok
│   ├── premium-brand.js          # Pewarnaan ikon silver keunguan & lencana Premium Ultra VIP
│   ├── floating-pip-main.js      # Dukungan kontrol PiP level halaman
│   ├── floating-pip.js           # Mode video mengambang (Alt+P)
│   └── ad-shield.css             # Aturan CSS pemblokir iklan & tata letak kartu responsif
├── offscreen/
│   ├── offscreen.html            # Host offscreen inference ONNX
│   ├── offscreen.js              # Pipeline embedding lokal zoz_e5_small
│   ├── multi-branch-engine.js    # Mesin 5-cabang paralel kooperatif
│   └── cluster-engine.js         # Klasterisasi topik berdasarkan riwayat Like
├── rules/
│   └── ad_network_rules.json     # Aturan declarativeNetRequest pemblokir jaringan iklan
├── models/                       # Model lokal zoz_e5_small INT8 & prototipe iklan
├── lib/                          # ONNX Runtime Web WASM & Transformers.js lokal
└── assets/screenshots/           # Bukti tangkapan layar uji nyata Chromium
```
