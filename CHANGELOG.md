# Changelog

## 2026-12-05

### Changed
- Versi aplikasi menjadi `1.0.2` agar APK baru dikenali sebagai update di perangkat yang sudah memasang build sebelumnya.
- Foto panen baru diunggah ke ImageKit, bukan disimpan sebagai base64 di `harvest_photos`. `foto_url` menyimpan URL `https://ik.imagekit.io/darlingapp/pentolsawitmanunggal/harvest/...`. Laporan memakai transformasi `tr=w-160,h-160` untuk thumbnail dan `tr=w-1600` saat foto dibuka. Record lama `db-photo://` tetap dibaca dari database.
- Upload membutuhkan `EXPO_PUBLIC_IMAGEKIT_PUBLIC_KEY`. Private key tidak ikut ke aplikasi. Tanda tangan dihitung di database lewat `imagekit_upload_signature`.

### Fixed
- Nomor panen kosong tidak lagi menelan entri panen lain pada hari, pemanen, blok, dan TPH yang sama. Duplikat tanpa nomor hanya terjadi bila hasil panennya juga sama.
- Jika record yang sama sudah tersimpan tanpa foto, foto baru dilampirkan, bukan dibuang saat dialog ditutup.
- Gagal menulis `foto_url` setelah upload tidak mengunggah file ImageKit baru pada percobaan berikutnya. URL yang sudah ada dipakai ulang.

## 2026-12-05

### Fixed
- Jumlah janjang sekarang wajib bilangan bulat lebih dari 0. Keyboard angka biasa dipakai, dan nilai seperti `12.5` atau `12,5` ditolak sebelum insert sehingga tidak lagi gagal diam-diam di kolom integer `jumlah_jjg` atau tersimpan terpotong.
- Foto lokal yang belum diantrekan atau diunggah dihapus saat user kembali, gestur keluar, menghapus foto, atau menutup dialog simpan yang tidak menahan file (termasuk data duplikat). Foto yang sudah masuk antrean tetap disimpan sampai sinkronisasi selesai.

## 2026-12-05

### Changed
- Memperbaiki pemakaian form input panen:
  - Blok dan TPH dipilih dari dropdown berdasarkan id. Label blok menampilkan nama dan tahun tanam. Tahun tanam menjadi read-only dan mengikuti blok, bukan daftar tahun 2008–2045 yang menyaring blok.
  - Nomor panen kembali menjadi input angka. Field yang berlabel Nomor TPH tidak lagi menulis ke `nomor_panen` dan mengosongkan `tph_id`.
  - Mengganti divisi mengosongkan gang, blok, tahun tanam, pemanen, dan TPH. Mengganti gang mengosongkan pemanen di luar gang itu. Mengganti blok mengosongkan TPH yang bukan miliknya.
  - BJR tampil di form. BJD yang disimpan tetap jumlah janjang dikali BJR, dan hasilnya terlihat sebelum simpan. Jumlah janjang ditandai wajib.
  - Tanggal punya tombol hari ini dan ditolak bila bukan `YYYY-MM-DD`. Nama krani tampil sebagai teks read-only. Tombol simpan menempel di bawah layar.
  - Dropdown bersama punya tinggi sentuh minimal 48, teks satu baris, serta keadaan nonaktif dengan petunjuk "pilih divisi/blok dulu".

## 2026-12-05

### Fixed
- Memperbaiki gagal mengambil/mengunggah foto panen di sebagian perangkat:
  - `allowsEditing` (crop 4:3) dihapus dari kamera dan galeri. Activity crop Android melempar error di sebagian perangkat saat URI kamera tidak terbaca, penulisan EXIF gagal, atau bitmap penuh tidak muat di memori, sehingga picker menolak seluruh hasil dan UI menampilkan "Gagal mengambil foto".
  - Picker tidak lagi meminta `base64` di perangkat. Encoding base64 di modul native membuat perangkat RAM kecil kehabisan memori sebelum file tersedia. Base64 dibaca dari salinan lokal hanya saat upload.
  - Jika kompresi gambar gagal, pengambilan diulang sekali tanpa kompresi ulang.
  - File foto disalin ke `documentDirectory/harvest_photos/` segera setelah picker berhasil, lalu ukurannya diverifikasi. URI cache/`content://` tidak lagi menjadi satu-satunya salinan.
  - Tombol foto membuka pilihan kamera atau galeri. Kegagalan kamera menawarkan galeri, dan sebaliknya.
  - Di Android 13+, penolakan izin media tidak lagi memblokir pemilih foto sistem. Akses galeri terbatas (`limited`) diterima.
  - Izin kamera iOS ditambahkan lewat `expo-image-picker` dan `ios.infoPlist` agar build mandiri tidak menolak kamera karena usage description kosong.
- Menambahkan kunci terjemahan yang tampil mentah di form input panen: `input.error.title`, `input.section.notes`, `input.hint.photo`, `input.placeholder.addNotes`, plus pesan izin galeri dan kamera tidak tersedia.

### Notes
- Perbaikan alur picker berlaku pada bundle JavaScript saat ini.
- String izin kamera/galeri iOS baru aktif setelah build native berikutnya.

## 2026-12-05

### Fixed
- Memperbaiki login akun dummy yang sudah terdaftar tetapi selalu gagal:
  - Password hash di `neon_auth.account` untuk tujuh akun dummy tidak lagi cocok dengan kredensial yang didokumentasikan (`panen123`, `buah123`, `mandor123`, dan seterusnya), sehingga endpoint `sign-in/email` mengembalikan HTTP 401 meskipun email benar.
  - Hash password ketujuh akun dummy dibuat ulang memakai skema scrypt Better Auth dan diverifikasi langsung ke endpoint Neon Auth; seluruh akun kini mengembalikan HTTP 200.
  - Ditambahkan `scripts/reset-dummy-passwords.mjs` untuk menyinkronkan ulang password akun dummy dengan `CREDENTIALS.md` dan `app/setup-users.tsx` (`--check` hanya memverifikasi login).
- Menambahkan catatan troubleshooting login akun dummy:
  - Email harus persis `@sawitmanunggal.com`; varian typo seperti `@sawitmanuggal.com` akan ditolak HTTP 401.
  - Halaman `setup-users` hanya membuat akun/profil baru dan tidak me-reset password akun yang sudah ada, jadi menjalankan ulang halaman setup tidak memulihkan password dummy yang sudah berubah.

### Notes
- Verifikasi: sign-in ketujuh akun dummy berhasil (HTTP 200) melalui endpoint Neon Auth.
- `npm run typecheck` dan `npm run lint` dijalankan setelah perubahan dokumentasi dan script.

## 2026-12-03

### Fixed
- Memperbaiki kegagalan simpan foto panen setelah upgrade Expo SDK 54:
  - Import `expo-file-system` di `app/input-panen.tsx` dan `lib/offline/sync.ts` diganti menjadi `expo-file-system/legacy`; API legacy (`documentDirectory`, `getInfoAsync`, `writeAsStringAsync`, `copyAsync`, `readAsStringAsync`, `deleteAsync`) melempar error saat runtime pada API utama SDK 54 sehingga foto tidak pernah tersimpan.
  - Foto offline kini memakai nama file unik (`photo_<timestamp>_<random>.<ext>`) agar tidak saling menimpa.
  - Setelah menulis file, keberadaan dan ukuran file diverifikasi; jika gagal, proses simpan dibatalkan dengan pesan error yang terlihat (tidak lagi menelan error secara diam-diam).
  - MIME type asli foto (JPEG/PNG/WebP/HEIC) disimpan di state dan antrean SQLite (`foto_mime_type`), tidak lagi selalu dipaksa `image/jpeg`.
- Memperbaiki duplikasi dan foto yatim (orphan) saat sinkronisasi:
  - Pengecekan duplikat dilakukan sebelum upload foto, baik pada submit online maupun `syncHarvestQueue`.
  - Jika record sudah ada tetapi belum punya foto, foto lokal akan dilampirkan ke record tersebut.
  - Foto yang sudah terlanjur di-upload akan dihapus kembali (best-effort) jika insert record gagal.
  - File foto lokal dihapus setelah item antrean berhasil disinkronkan.
  - Foto yang hilang/kosong sekarang menandai item sebagai `error` dengan pesan jelas agar bisa dicoba ulang, bukan dilewati diam-diam.
- Memperbaiki tampilan foto pada halaman laporan:
  - Query foto massal (semua `photo_data`) dihapus; laporan hanya memuat metadata foto sehingga payload jauh lebih kecil dan cepat.
  - Foto `db-photo://` baru diambil dari tabel `harvest_photos` saat user membuka satu baris/record.
  - Placeholder, indikator loading, dan pesan "Foto tidak tersedia" ditambahkan untuk foto yang hilang.
- Menambahkan migrasi SQLite otomatis untuk kolom `foto_mime_type` pada `harvest_records_queue` (cek `PRAGMA table_info` + `ALTER TABLE`) agar database lokal lama tetap kompatibel.

### Notes
- `npm run typecheck` lulus tanpa error.
- `npm run lint` lulus tanpa error (hanya warning existing).

## 2026-04-21

### Fixed
- Memperbaiki `performInitialSync` yang berjalan ulang setiap kali status koneksi berubah:
  - `isOffline` dihapus dari dependency `useCallback` pada `refreshMasterDataForForm` dan diganti dengan `isOfflineRef` (ref yang selalu terupdate) agar callback tidak dibuat ulang saat koneksi berubah.
  - `useEffect` sinkronisasi tidak lagi re-run dan tidak lagi memanggil `performInitialSync` berulang kali akibat perubahan konektivitas.
- Memperbaiki debounce timer reconnect yang selalu dibatalkan sebelum sempat berjalan:
  - Akar masalah sama dengan di atas: `useEffect([refreshMasterDataForForm])` menjalankan cleanup yang membatalkan `reconnectDebounceTimer` tepat saat timer baru saja diset oleh callback NetInfo, karena kedua event (state `isOffline` berubah dan timer di-set) terjadi bersamaan.
  - Dengan `isOfflineRef`, `refreshMasterDataForForm` tidak lagi berubah saat koneksi pulih sehingga cleanup tidak lagi membatalkan timer reconnect.
- Memperbaiki `forceOffline: true` yang melewati in-memory cache secara tidak sengaja:
  - Cache in-memory di `hooks.ts` sekarang selalu dicek terlebih dahulu, tidak peduli nilai `forceOffline`.
  - `forceOffline` hanya menentukan apakah query ke Neon DB boleh dilakukan, bukan apakah cache boleh dibaca.
  - Mencegah pembacaan SQLite yang tidak perlu saat data segar sudah tersedia di cache.
- Memperbaiki timer leak pada `queryWithTimeout`:
  - `setTimeout` di dalam `timeoutPromise` sekarang selalu dibersihkan via `.finally(() => clearTimeout(timerId))` saat query berhasil sebelum timeout.
  - Mencegah akumulasi timer menggantung pada setiap siklus pemuatan data (hingga 8 timer per load divisi).
- Menambahkan `clearCache()` di semua jalur post-sync pada `input-panen.tsx`:
  - Setelah `syncMasterData()` di `performInitialSync` (background sync awal).
  - Setelah `syncMasterData()` di reconnect debounce handler.
  - Di dalam `SQLite.addDatabaseChangeListener` callback sebelum `refreshMasterDataForForm()`.
  - Memastikan cache Neon DB di-invalidasi setelah setiap sync agar UI membaca data terbaru, sesuai requirement "data dropdown harus di-refresh dari sumber terbaru setelah sync sukses".
- Memperbaiki fallback query `getPemanen` dan `getTPH` di `hooks.ts` yang mereferensikan kolom tidak valid di skema NeonDB saat ini:
  - `getPemanen` fallback: mengganti `p.divisi_id`, `p.operator_code`, `p.active` (tidak ada di NeonDB) dengan `p.nik`, `p.status_aktif`, `g.divisi_id` via LEFT JOIN — konsisten dengan skema NeonDB aktual dan primary query.
  - `getTPH` fallback: mengganti `t.divisi_id`, `t.nomor_tph`, `t.active` (tidak ada di NeonDB) dengan `t.name as nomor_tph`, `b.divisi_id` via LEFT JOIN — konsisten dengan skema NeonDB aktual dan primary query.
  - Fallback sebelumnya selalu gagal dengan `column does not exist` jika primary query gagal, menyebabkan log error yang menyesatkan dan tanpa manfaat nyata.

## 2026-04-11

### Added
- Menambahkan dokumentasi requirement teknis aplikasi di `requirement.md`.
- Menyusun ulang dokumentasi frontend untuk panduan arsitektur dan alur offline-first di `docs/Frontend.md`.
- Menyusun ulang dokumentasi backend untuk panduan data flow, sinkronisasi, dan operasional di `docs/Backend.md`.

### Changed
- Memperkuat sinkronisasi master offline:
  - menambahkan guard agar sync master tidak berjalan paralel,
  - menambahkan transaksi SQLite agar sync master atomic,
  - mengubah strategi refresh master lokal menjadi refresh penuh dataset untuk mencegah data parsial.
- Memperbaiki alur refresh data dropdown di form input panen:
  - menambahkan invalidasi cache master data setelah sync,
  - menambahkan force refresh data divisi/gang/blok/pemanen/tph setelah sync awal, reconnect, dan periodic sync.
- Menambahkan fallback query schema pada sinkronisasi master Neon -> SQLite untuk kompatibilitas kolom lama/baru:
  - divisi (`rayon_id` atau `region_name`),
  - pemanen (`nik/status_aktif` atau `operator_code/active`),
  - tph (`name` atau `nomor_tph`).
- Menyaring data master invalid/null-critical sebelum insert ke SQLite agar proses sync tidak gagal total akibat baris rusak.
- Menyamakan strategi query online di hook offline-data dengan fallback schema yang sama seperti sinkronisasi master.
- Menambahkan normalisasi data master sebelum write ke SQLite:
  - deduplikasi per `id`,
  - validasi relasi parent-child (`divisi -> gang/blok -> pemanen/tph`),
  - sanitasi nilai kosong agar tidak memicu constraint error.
- Menambahkan verifikasi integritas hasil write master data di SQLite sebelum `COMMIT`:
  - membandingkan jumlah data lokal per tabel dengan jumlah data hasil normalisasi,
  - membatalkan transaksi jika ada mismatch agar tidak menghasilkan snapshot lokal yang tidak sesuai.
- Memperbaiki binding parameter SQLite agar `NULL` tetap disimpan sebagai `NULL` (tidak dipaksa menjadi string kosong).
- Memperbaiki mekanisme lock sinkronisasi (`syncMasterData` dan `syncHarvestQueue`) agar:
  - tidak stuck saat koneksi DB gagal sebelum proses utama,
  - caller berikutnya menunggu proses sync aktif yang sama (shared promise) alih-alih return semu.
- Menyetel ulang penutupan client DB agar kegagalan `end()` tidak mengunci status sinkronisasi.
- Mengubah pengambilan data dropdown di form input panen menjadi sumber lokal SQLite yang konsisten untuk mencegah cache campuran online/offline saat jaringan tidak stabil.
- Mengaktifkan konfigurasi runtime SQLite:
  - `PRAGMA journal_mode=WAL`,
  - `PRAGMA foreign_keys=ON`,
  - `enableChangeListener` saat membuka database lokal.
- Mengubah write transaction sinkronisasi master ke mode transaksi eksklusif (dengan fallback aman) agar operasi sinkronisasi tetap terisolasi dari query async lain.
- Menambahkan invalidasi cache dropdown berbasis `SQLite.addDatabaseChangeListener` untuk tabel master (`divisi`, `gang`, `blok`, `pemanen`, `tph`).
- Menambahkan shim type lokal untuk `@tencentcloud/chat-uikit-react-native` dan alias path TypeScript agar typecheck aplikasi tidak memproses deklarasi tipe bawaan package yang tidak kompatibel.
- Menyesuaikan dependency React Hooks pada `chat.tsx`, `input-panen.tsx`, dan `app/_layout.tsx` agar inisialisasi sinkronisasi/chat lebih konsisten dan tidak memicu warning dependency kritis.
- Menyesuaikan konfigurasi auth client mobile agar endpoint Better Auth tidak fallback ke `localhost` di Expo Go, dengan fallback URL runtime yang kompatibel device.
- Menambahkan konfigurasi `expo.extra.neonAuthUrl` pada `app.json` agar URL auth tetap tersedia saat env lokal belum dimuat.
- Menyesuaikan konfigurasi database client mobile agar endpoint Neon database untuk sinkronisasi tidak gagal di Expo Go saat env runtime tidak termuat.
- Menambahkan guard sinkronisasi master/queue untuk melakukan graceful skip saat konfigurasi database Neon belum tersedia di runtime, sehingga tidak memicu error berulang di layar input panen.
- Menambahkan retry bertahap pada transaksi write master saat SQLite melaporkan `database is locked`.
- Menunda refresh dropdown berbasis listener selama fase bootstrap sinkronisasi awal di form input panen untuk mengurangi konflik baca/tulis SQLite.
- Menambahkan guard koneksi internet pada halaman chat agar inisialisasi TUIKit/Chat engine tidak dijalankan saat offline, sehingga tidak memunculkan error UserSig.
- Menambahkan fallback query master data yang mempertimbangkan hasil kosong (bukan hanya error) untuk tabel `blok`, `pemanen`, dan `tph` agar sinkronisasi tetap kompatibel saat variasi schema/relasi menyebabkan query join menghasilkan 0 row.
- Menyesuaikan pengambilan master data `pemanen` dan `tph` agar tidak bergantung pada join untuk memperoleh `divisi_id`; pemetaan `divisi_id` dihitung dari relasi lokal (`pemanen.gang_id -> gang.divisi_id`, `tph.blok_id -> blok.divisi_id`) untuk mencegah dropdown kosong saat data relasi parsial.
- Menyesuaikan konfigurasi `app.json` agar lolos validasi schema Expo:
  - menghapus `android.minSdkVersion` (mengandalkan `expo-build-properties`),
  - mengganti `icon`, `android.adaptiveIcon.foregroundImage`, dan `splash.image` ke asset PNG.
- Menyelaraskan dependency dengan versi yang diharapkan oleh Expo SDK:
  - menurunkan `react-native-worklets` ke versi yang kompatibel,
  - menghapus `@types/react-native` (tipe sudah dibundel oleh `react-native`).
- Menyesuaikan Android `compileSdkVersion` dan `targetSdkVersion` ke 35 untuk memenuhi requirement dependency AndroidX terbaru saat build release/preview.

### Fixed
- Mengurangi risiko dropdown offline tampil tidak lengkap akibat:
  - data master lokal parsial setelah sync gagal di tengah,
  - cache dropdown yang stale setelah download/sinkron data master.
- Mengurangi risiko perbedaan isi dropdown online vs offline saat terjadi variasi struktur kolom Neon antar environment.
- Memperbaiki kegagalan login `network error` di Expo Go akibat fallback endpoint auth yang tidak bisa diakses dari perangkat fisik.
- Memperbaiki kegagalan sinkronisasi master/queue (`Database connection string is missing` / `Database configuration error`) di Expo Go dengan fallback konfigurasi runtime database.
- Mengurangi error startup form input panen terkait `NativeDatabase.execAsync ... database is locked` saat sync master berjalan bersamaan dengan pembacaan data dropdown.
- Mengurangi error saat membuka halaman chat di kondisi offline dengan membatalkan proses inisialisasi chat dan menampilkan notifikasi offline.
- Memperbaiki stabilitas ambil/upload foto di Android build dengan menyimpan foto offline lewat penulisan base64 ke storage aplikasi dan memastikan permission galeri diminta sebelum membuka image picker.

### Notes
- Verifikasi command proyek berhasil dijalankan: `npm run typecheck` lulus tanpa error, `npm run lint` lulus dengan warning existing (tanpa error).
- `npx expo-doctor` lulus tanpa temuan.
