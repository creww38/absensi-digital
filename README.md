# Sistem Absensi Pintar — Tarbiyatusshibyan

Aplikasi absensi QR buat MA Plus Keterampilan Tarbiyatusshibyan. Dulu satu file
HTML raksasa (`index (3).html`, sekarang disimpan di `legacy/` buat referensi),
sekarang proyek **TypeScript + Vite + Tailwind CSS** yang rapi.

## Fitur

- **Login 3 peran**: Siswa (NISN), Guru, Admin — sesi tersimpan di browser.
- **Dashboard Admin**: statistik hadir/sakit/izin/alpa hari ini + grafik batang.
- **Dashboard Guru**: ringkasan kelas wali + akses cepat scanner.
- **Dashboard Siswa**: status absensi hari ini, jam datang/pulang, kartu pelajar QR.
- **Data Siswa**: tambah/edit/lihat/hapus, cari, filter kelas, pagination, kartu QR per siswa.
- **Data Guru**: tambah/edit/hapus akun guru + wali kelas.
- **Monitoring**: kehadiran realtime hari ini, ubah status langsung dari tabel, export Excel.
- **Laporan**: rekap per rentang tanggal + filter kelas, export Excel.
- **Hari Libur & Pengaturan Waktu**: daftar hari libur, jam absen datang/pulang.
- **Scan Absensi**: kamera depan/belakang buat scan QR kartu siswa.
- **Kartu Pelajar**: QR NISN, bisa dicetak.

Data tetap diambil dari backend API yang sama seperti versi lama
(`https://api-beta-eight-47.vercel.app/api`). Mau ganti backend? Salin
`.env.example` jadi `.env.local` lalu ubah `VITE_API_BASE_URL`.

## Cara jalanin

```bash
npm install
npm run dev        # mode pengembangan, buka http://localhost:5173
npm run build      # cek TypeScript + build produksi ke dist/
npm run preview    # pratinjau hasil build
```

Catatan: kamera scanner hanya jalan di **HTTPS** atau **localhost**
(aturan browser), jadi pas deploy pastikan pakai HTTPS.

## Deploy ke Vercel

1. Push repo ini ke GitHub.
2. Di Vercel: **Add New Project** → import repo `absensi-digital`.
3. Framework preset: **Vite** (build command `npm run build`, output `dist`).
4. Kalau backend pindah, set environment variable `VITE_API_BASE_URL`.
5. Deploy. Selesai.

## Struktur proyek

```
index.html          markup halaman (login, dashboard, semua view)
src/main.ts         logika aplikasi (auth, dashboard, CRUD, scanner, tabel)
src/api.ts          semua panggilan API, typed, ada timeout 20 detik
src/types.ts        tipe data (Siswa, Guru, Absensi, sesi, dll.)
src/utils.ts        escape HTML, format tanggal Indonesia
src/style.css       Tailwind + gaya kustom
legacy/             file HTML versi lama, buat referensi saja
```

## Yang diperbaiki dari versi lama

- `@apply` di CSS biasa (tidak pernah jalan) diganti CSS murni; Tailwind sekarang
  di-build beneran, bukan CDN.
- **XSS ditutup**: semua data dari API/user di-escape sebelum masuk `innerHTML`;
  handler inline `onclick="...${JSON.stringify(data)}"` dihapus total, diganti
  event delegation `data-action`.
- Password guru tidak lagi ditampilkan plaintext di form edit dan tidak disimpan
  di memori browser; form edit boleh kosong kalau password tidak diganti.
- Daftar kelas dulu isinya array siswa mentah (dropdown filter rusak) — sekarang
  diturunkan dengan benar dari data siswa.
- Kelas warna dinamis `bg-${color}-50` di hasil scan tidak pernah ter-generate
  Tailwind — sekarang ditulis utuh.
- NISN pakai input teks numerik, jadi angka nol di depan tidak hilang.
- Login hanya mengirim field sesuai tab aktif; ada validasi sebelum kirim.
- API call punya timeout 20 detik dan pesan error yang jelas (dulu error HTTP
  ditelan jadi `HTTP 500` mentah, loading bisa muter selamanya).
- Dashboard siswa saat hari libur dulu menghancurkan DOM dan tidak bisa balik —
  sekarang aman di-render ulang.
- Grafik punya wadah ber-height tetap (dulu bisa gepeng/melar), sumbu Y bilangan bulat.
- Nomor urut tabel rekap sekarang nyambung antar halaman.
- Tanggal `YYYY-MM-DD` diparse sebagai tanggal lokal, tidak geser sehari karena UTC.
- Ubah status monitoring yang gagal sekarang mengembalikan pilihan semula.
- Kamera: pesan error izin/tidak ada kamera/HTTPS yang jelas, scanner berhenti
  bersih saat pindah halaman/logout.
- Form siswa sekarang punya field Agama, No. HP, Nama Ayah, Nama Ibu
  (dulu dikirim ke API tapi field-nya tidak ada, jadi selalu kosong).
- Validasi tambahan: rentang tanggal laporan, jam mulai < jam akhir,
  hari libur dobel, NISN harus angka, password guru minimal 6 karakter.
- Cetak kartu pelajar hanya mencetak kartunya, bukan seluruh halaman.
- URL API bisa diatur lewat `VITE_API_BASE_URL`, tidak lagi hardcode di tengah kode.
