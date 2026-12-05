# Dokumentasi Database - PENTOL

## Overview

Database aplikasi **PENTOL (Pencatatan Online)** - Harvest Management System menggunakan PostgreSQL yang di-host di **Neon Database**. Database dirancang untuk mendukung sistem tracking panen kelapa sawit dengan sinkronisasi offline-first.

## Authentication Schema (Better Auth)

Sistem autentikasi menggunakan **Better Auth**, yang secara otomatis mengelola tabel-tabel berikut:

- `user`: Data profil pengguna (id, email, name, role, dll).
- `session`: Data sesi aktif pengguna.
- `account`: Link ke provider autentikasi.
- `verification`: Data verifikasi email/password.

### User Roles
Role pengguna didefinisikan dalam kolom `role` pada tabel `user`:
- `krani_panen`, `krani_buah`, `mandor`, `asisten`, `senior_asisten`, `estate_manager`, `regional_gm`, `general_manager`, `administrator`.

## Core Tables (Master Data)

### 1. divisi
Menyimpan data divisi/afdeling.
- `id` (uuid, PK)
- `name` (text)
- `estate_name` (text)
- `region_name` (text)

### 2. gang
Menyimpan data gang/kemandoran.
- `id` (uuid, PK)
- `divisi_id` (uuid, FK)
- `name` (text)

### 3. blok
Menyimpan data blok kebun.
- `id` (uuid, PK)
- `divisi_id` (uuid, FK)
- `name` (text)
- `tahun_tanam` (integer)

### 4. pemanen
Menyimpan data pemanen.
- `id` (uuid, PK)
- `divisi_id` (uuid, FK)
- `gang_id` (uuid, FK)
- `nik` (text) - Digunakan sebagai operator code.
- `name` (text)
- `status_aktif` (boolean)

### 5. tph
Tempat Pengumpulan Hasil.
- `id` (uuid, PK)
- `blok_id` (uuid, FK)
- `name` (text) - Nomor TPH.

## Transaction Tables

### 1. harvest_records
Menyimpan data panen harian.
- `id` (uuid, PK)
- `tanggal` (date)
- `divisi_id`, `blok_id`, `pemanen_id`, `tph_id` (uuid, FK)
- `rotasi` (integer)
- `hasil_panen_bjd` (numeric) - Jumlah janjang.
- `bjr`, `buah_masak`, `buah_mentah`, `buah_mengkal`, `overripe`, `abnormal`, `buah_busuk`, `tangkai_panjang`, `jangkos` (integer)
- `jumlah_jjg` (integer)
- `jumlah_brondolan_kg` (numeric)
- `foto_url` (text) - URL ImageKit untuk foto baru (`https://ik.imagekit.io/darlingapp/pentolsawitmanunggal/harvest/...`). Foto lama masih memakai `db-photo://{id}` yang menunjuk ke `harvest_photos`.
- `status` (text) - `submitted`, `approved`, `rejected`.
- `created_by` (text) - ID User pembuat.
- `nomor_panen` (text)
- `keterangan` (text)

### 1b. app_secrets
Menyimpan private key ImageKit di database, bukan di aplikasi.
- `name` (text, PK) - Untuk upload panen: `imagekit_private_key`.
- `value` (text) - Private key. Aplikasi tidak membaca kolom ini. Fungsi `imagekit_upload_signature(token, expire)` mengembalikan HMAC-SHA1 hex.

### 2. harvest_photos
Penyimpanan foto lama di database. Foto baru tidak lagi ditulis ke tabel ini; file diunggah ke ImageKit dan URL-nya disimpan di `harvest_records.foto_url`. Tabel ini tetap dipakai untuk record historis `db-photo://`.
- `id` (uuid, PK)
- `photo_data` (text) - Data foto dalam format Base64.
- `mime_type` (text) - Contoh: `image/jpeg`.
- `created_at` (timestamp)

## Offline Storage (SQLite)

Mobile app menggunakan SQLite (via `expo-sqlite`) untuk menyimpan data master secara lokal dan mengantrekan transaksi panen.

### Tabel Master (Local Mirror)
Tabel `divisi`, `gang`, `blok`, `pemanen`, dan `tph` direplikasi dari Neon ke SQLite untuk pencarian cepat saat offline.

### Tabel Antrean: `harvest_records_queue`
Menyimpan data panen yang belum terkirim ke server.
- `local_id` (integer, PK AUTOINCREMENT)
- Semua kolom dari `harvest_records` Neon.
- `foto_path` (text) - Path lokal ke file gambar di `documentDirectory/harvest_photos/`. File ini disalin segera setelah kamera atau galeri selesai, bukan URI cache sementara.
- `foto_mime_type` (text) - MIME type asli foto (contoh: `image/jpeg`, `image/png`, `image/webp`, `image/heic`). Kolom ini ditambahkan otomatis lewat migrasi SQLite.
- `status` (text) - `pending`, `synced`, `error`.
- `sync_error` (text) - Pesan error jika sinkronisasi gagal.

File foto lokal dihapus setelah item berhasil disinkronkan dan tidak ada item lain yang masih mereferensikan path yang sama. Jika record sudah ada di server tetapi belum memiliki foto, foto lokal akan dilampirkan ke record tersebut. Foto yang hilang/kosong menandai item sebagai `error` (bukan dilewati) agar dapat dicoba ulang.

## Performance Optimization

- **Indexes**: Telah diimplementasikan pada kolom `divisi_id`, `tanggal`, dan `status` untuk mempercepat query laporan.
- **Serverless Scaling**: Menggunakan fitur autoscaling Neon untuk menangani beban kerja variabel.
