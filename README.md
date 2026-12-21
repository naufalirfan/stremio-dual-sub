# Stremio Dual Subtitle Addon (Android, TV, Desktop & Web)

Addon Stremio stateless yang menggabungkan dua bahasa subtitle sekaligus (**Dual Subtitle**) dari **OpenSubtitles.com REST API** (API Key + Username/Password), **OpenSubtitles v3 (Gratis/Fallback)**, dan **SubDL**, serta dilengkapi **terjemahan otomatis Google Gemini AI** jika subtitle bahasa utama belum tersedia.

## Fitur Utama
- **Android & Android TV Friendly**: Default format output **SRT (UTF-8 BOM + CRLF)** dengan `<font color>` standar yang didukung penuh oleh ExoPlayer & libVLC di Stremio Android/TV.
- **Multi-Provider**: OpenSubtitles.com REST API v1, OpenSubtitles v3 (tanpa key), dan SubDL (auto-ekstrak ZIP).
- **Gemini AI Auto-Translate**: Jika subtitle bahasa utama (mis. Indonesia) tidak ditemukan, otomatis menerjemahkan subtitle bahasa kedua (mis. Inggris) secara paralel (chunked batching) agar cepat dan aman di batas timeout Vercel.
- **Halaman Web Konfigurasi + Live API Tester**: Cek status & kuota masing-masing API (OpenSubtitles, OSv3, SubDL, Gemini) langsung dari halaman web sebelum install.
- **Vercel Edge Caching**: Header `Cache-Control: s-maxage=86400` menyimpan hasil merge/terjemahan di CDN Vercel sehingga pemutaran ulang instan tanpa memanggil Gemini lagi.

## Menjalankan Lokal
```bash
npm install
npm start
# Buka http://localhost:7000/configure
```

## Deploy ke Vercel
1. Push folder ini ke GitHub, lalu import di [vercel.com/new](https://vercel.com/new) — atau jalankan `npx vercel --prod`.
2. (Opsional) Tambahkan Environment Variables di Vercel Project Settings agar user tidak perlu mengetik ulang API key:
   - `OPENSUBTITLES_API_KEY`
   - `OPENSUBTITLES_USERNAME`
   - `OPENSUBTITLES_PASSWORD`
   - `SUBDL_API_KEY`
   - `GEMINI_API_KEY`
   - `GEMINI_MODEL` (default: `gemini-2.5-flash`)
3. Buka `https://<domain-vercel-anda>/configure`, klik **Cek Semua API Sekaligus**, lalu klik **Install di Aplikasi Stremio** atau **Salin Manifest URL** untuk Stremio Android.
