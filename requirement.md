# Requirement Teknis Aplikasi PENTOL

## Tujuan Produk

Aplikasi PENTOL dipakai untuk operasional panen sawit dengan kebutuhan utama:
- tetap bisa input data saat internet tidak tersedia,
- sinkronisasi aman saat koneksi kembali,
- konsistensi data master dropdown antara online (Neon) dan offline (SQLite),
- dukungan alur kerja berdasarkan role.

## Requirement Fungsional Utama

### 1. Autentikasi & Otorisasi
- User login menggunakan Better Auth.
- Session user harus menentukan route dan menu sesuai role.
- Role minimal: `krani_panen`, `krani_buah`, `mandor`, `asisten`, `estate_manager`, `regional_gm`, `administrator`.
- Konfigurasi endpoint auth harus valid pada runtime mobile Expo Go; aplikasi tidak boleh fallback ke `localhost` karena akan memicu gagal login di perangkat fisik.
- Konfigurasi endpoint database Neon untuk sinkronisasi master/queue harus valid pada runtime mobile Expo Go agar proses sync tidak gagal dengan `Database configuration error`.
- Akun dummy yang didokumentasikan di `CREDENTIALS.md` dan `app/setup-users.tsx` harus benar-benar bisa login dengan kredensial yang tertulis; password hash di `neon_auth.account` wajib disinkronkan ulang bila akun diimpor atau di-reset.
- Email login harus sama persis dengan yang terdaftar (domain `@sawitmanunggal.com`). Typo domain seperti `@sawitmanuggal.com` harus dipahami sebagai kredensial salah (HTTP 401), bukan gangguan server.
- Halaman `setup-users` hanya membuat akun/profil baru dan tidak boleh dijadikan cara me-reset password akun yang sudah ada; reset password dummy dilakukan lewat `scripts/reset-dummy-passwords.mjs`.
- Saat konfigurasi database Neon belum tersedia di runtime, proses sync online harus dilewati secara aman (graceful skip) tanpa memunculkan error fatal ke user.

### 1b. Chat
- Fitur chat hanya boleh melakukan inisialisasi engine dan koneksi server saat perangkat memiliki koneksi internet.
- Jika halaman chat dibuka saat offline, proses inisialisasi chat harus dibatalkan dan user diberi notifikasi bahwa chat hanya bisa digunakan saat koneksi internet tersambung kembali.

### 2. Input Panen (Offline-First)
- Form input panen tetap bisa dipakai saat offline.
- Saat offline, data disimpan ke antrean lokal (`harvest_records_queue`).
- Saat online, data dikirim ke Neon dan status antrean diperbarui.
- Jika submit online gagal, wajib fallback ke antrean lokal.
- Foto panen wajib disimpan ke storage perangkat sebelum antrean lokal ditulis. Kegagalan menyimpan foto harus membatalkan proses simpan dan menampilkan pesan error; foto tidak boleh hilang secara diam-diam.
- Saat online, foto diunggah ke ImageKit (folder `harvest`) dan `harvest_records.foto_url` menyimpan URL ImageKit, bukan base64 di `harvest_photos`.
- Upload ImageKit memakai public key di aplikasi dan tanda tangan HMAC yang dihitung di database (`imagekit_upload_signature`). Private key tidak ikut ke bundle aplikasi.
- Foto lama berformat `db-photo://` tetap dibaca dari `harvest_photos`. Foto baru di laporan memakai URL ImageKit, dengan transformasi kecil untuk thumbnail.
- Pengambilan foto tidak boleh memaksa crop (`allowsEditing`). Activity crop Android gagal di sebagian perangkat (URI kamera tidak terbaca, penulisan EXIF, atau kehabisan memori) dan seluruh proses terlihat sebagai gagal mengambil foto.
- Picker tidak boleh diminta mengembalikan base64 di perangkat. Encoding base64 di modul native membuat perangkat RAM kecil kehabisan memori sebelum URI tersedia. Upload mengirim file lokal ke ImageKit. Base64 hanya dipakai bila URI file tidak ada.
- Jika kompresi (`quality` < 1) gagal, pengambilan diulang sekali tanpa kompresi ulang supaya file asli tetap bisa disalin.
- Setelah picker berhasil, file wajib disalin ke `documentDirectory/harvest_photos/` sebelum user melanjutkan. URI cache atau `content://` dari kamera/galeri tidak boleh menjadi satu-satunya salinan.
- User harus bisa memilih kamera atau galeri. Kegagalan kamera (izin ditolak atau tidak ada aplikasi kamera) tidak boleh menutup satu-satunya jalan melampirkan foto.
- Di Android 13 ke atas, penolakan izin media tidak boleh memblokir pemilih foto sistem.
- Pesan error foto wajib memakai kunci terjemahan yang ada (termasuk `input.error.title`), bukan kunci mentah.
- Nama file foto harus unik, dan keberadaan serta ukuran file wajib diverifikasi setelah penulisan.
- MIME type asli foto harus disimpan di antrean dan dipakai saat upload ke Neon (tidak boleh selalu dipaksa `image/jpeg`).
- Sebelum upload foto, sistem mengecek duplikat. Nomor panen yang terisi menjadi identitas record. Nomor panen kosong hanya dianggap duplikat bila tanggal, pemanen, blok, TPH, dan hasil panennya sama, supaya entri lain yang belum bernomor tetap tersimpan.
- Jika record yang sama sudah ada tetapi belum punya foto, foto baru dilampirkan ke record itu dan tidak dihapus sebagai duplikat.
- Blok dipilih dari dropdown berdasarkan `id`, dengan label nama dan tahun tanam. Simpan tidak boleh mencocokkan nama yang diketik.
- Tahun tanam tampil read-only dan terisi dari blok yang dipilih.
- TPH dipilih dari dropdown `id` yang hanya berisi TPH milik blok terpilih. Nomor panen adalah input angka terpisah dan tidak boleh diisi dari nomor TPH.
- Mengganti divisi mengosongkan gang, blok, tahun tanam, pemanen, dan TPH. Mengganti gang mengosongkan pemanen yang bukan anggota gang baru. Mengganti blok mengosongkan TPH yang bukan milik blok itu.
- Tanggal memakai format `YYYY-MM-DD` dan ditolak bila formatnya salah. Tombol hari ini mengembalikan tanggal perangkat.
- BJR bisa diisi di form. `hasil_panen_bjd` yang disimpan tetap `jumlah janjang × BJR`; BJR kosong dihitung 0 dan hasilnya terlihat di form sebelum simpan.
- Jumlah janjang wajib bilangan bulat lebih dari 0. Input desimal, koma, atau teks ditolak sebelum insert ke `jumlah_jjg`, baik online maupun antrean offline.
- File foto di `harvest_photos/` yang belum masuk antrean dan belum terunggah dihapus saat user meninggalkan form, menghapus foto, atau menutup dialog simpan yang tidak menahan file itu (termasuk simpan duplikat). Foto yang sudah masuk antrean tidak dihapus sampai sinkronisasi selesai.

### 3. Data Master Dropdown
- Dropdown `divisi`, `gang`, `blok`, `tph`, `pemanen` harus tersedia saat offline.
- Data master diambil dari Neon lalu dimirror ke SQLite.
- Setelah sync master sukses, data dropdown di UI harus di-refresh dari sumber terbaru.

### 4. Sinkronisasi Master
- Sync master harus atomic (all-or-nothing) di SQLite.
- Sync master tidak boleh berjalan paralel.
- Bila sync gagal, data lama tetap konsisten dan tidak setengah ter-update.
- Sync master harus kompatibel terhadap variasi schema Neon lintas environment (kolom legacy dan kolom terbaru) tanpa menyebabkan kegagalan total.
- Fallback query sinkronisasi master harus mempertimbangkan kasus query berhasil tetapi hasilnya kosong (mis. join terlalu ketat), lalu mencoba query alternatif agar data master tetap lengkap.
- Sinkronisasi master tidak boleh bergantung pada join untuk membentuk `divisi_id` pada master yang tidak menyimpan `divisi_id` (contoh: `pemanen`, `tph`); mapping harus dihitung dari relasi master lain agar dropdown tidak kosong.
- Mapping field master online ke SQLite harus deterministik agar hasil dropdown offline sama dengan online.
- Sebelum write ke SQLite, data master harus melalui normalisasi (deduplikasi, sanitasi nilai, validasi relasi) untuk mencegah rollback akibat data anomali.
- Sebelum `COMMIT`, wajib ada verifikasi integritas jumlah data master per tabel di SQLite sesuai hasil normalisasi untuk menjamin kelengkapan data dropdown offline.
- Mekanisme lock sinkronisasi wajib tahan terhadap kegagalan koneksi/inisialisasi (tidak boleh stuck) agar sync berikutnya tetap dapat berjalan.
- Semua trigger sinkronisasi harus menunggu proses sync aktif yang sama (`shared promise`) agar tidak terjadi false-success pada caller lain.
- Runtime SQLite wajib mengaktifkan `PRAGMA journal_mode=WAL` dan `PRAGMA foreign_keys=ON`.
- Operasi write massal master data harus memakai transaksi eksklusif (atau fallback transaksi manual yang setara) agar query lain tidak menyusup ke transaksi aktif.
- Saat SQLite mengembalikan kondisi `database is locked`, sinkronisasi master harus melakukan retry terukur (backoff) agar konflik sementara tidak langsung dianggap gagal permanen.
- Saat bootstrap sinkronisasi form input panen berjalan, pembacaan ulang cache dropdown harus ditunda agar tidak bentrok dengan transaksi write master.

### 5. Sinkronisasi Queue Panen
- Item antrean status `pending/error` harus dicoba sinkron ulang saat online.
- Pengecekan duplikat memakai aturan yang sama dengan submit online, dan dilakukan sebelum upload foto.
- Record ditulis dulu tanpa foto. Foto diunggah setelah record ada, dengan MIME type asli dari antrean.
- Jika record sudah ada di server tetapi belum memiliki foto, foto lokal harus dilampirkan ke record tersebut agar tidak hilang.
- URL ImageKit yang sudah terunggah disimpan di antrean sebelum `foto_url` ditulis. Jika update gagal, percobaan berikutnya memakai URL yang sama dan tidak mengunggah file baru.
- File foto lokal harus dihapus setelah item berhasil disinkronkan.
- Foto yang hilang/kosong harus menandai item sebagai `error` dengan pesan jelas agar dapat dicoba ulang, bukan dilewati diam-diam.
- Gagal sinkron harus menyimpan pesan error per item agar bisa ditinjau.

### 7. Foto Panen di Laporan
- Laporan tidak boleh memuat seluruh data foto (base64) sekaligus.
- Laporan tidak memuat payload foto sekaligus. Thumbnail ImageKit diminta dengan `tr=w-160,h-160`. Foto lama `db-photo://` tetap diambil dari `harvest_photos` hanya saat satu record dibuka.
- Tampilan harus memiliki placeholder, indikator loading, dan pesan "Foto tidak tersedia" saat foto tidak dapat dimuat.
- MIME type foto harus dipakai saat membentuk data URI agar PNG/WebP/HEIC tidak salah dirender.

### 6. Monitoring Sinkronisasi
- Tersedia halaman untuk melihat jumlah data lokal dan trigger download master.
- User bisa melihat status antrean pending/error/synced.

## Requirement Non-Fungsional

### Keandalan
- Operasi sinkronisasi harus idempotent dan tahan retry.
- Perubahan koneksi jaringan tidak boleh menyebabkan crash.
- Kegagalan jaringan saat login harus menghasilkan pesan error yang jelas dan dapat ditindaklanjuti user.

### Performa
- Query master data harus efisien untuk dipakai di perangkat mobile.
- Render dropdown harus responsif untuk data puluhan hingga ratusan item.
- Query laporan tidak boleh mengambil seluruh payload foto sekaligus; foto harus dimuat lazy per record yang dibuka.

### Keamanan
- Secret (token, API key, connection string) tidak boleh ditulis di repository.
- Hindari logging data sensitif.

### Maintainability
- Semua perubahan perilaku aplikasi harus diikuti update dokumentasi.
- Struktur kode mengikuti modul: route, service/db, offline sync, reusable component.
- Sebelum proses build/release, proyek harus lolos pemeriksaan `expo-doctor` untuk memastikan config dan dependency sesuai dengan Expo SDK.
- Query master online dan query sinkronisasi master wajib dijaga tetap sejalan agar hasil data dropdown identik antara mode online dan offline.
- Data dropdown form input panen harus dibaca dari sumber lokal yang konsisten setelah sync untuk menghindari cache campuran saat jaringan fluktuatif.
- Cache dropdown wajib memiliki invalidasi berbasis perubahan SQLite (database change listener) agar UI tidak menampilkan data stale setelah sinkronisasi.

## Aturan Perubahan (Wajib)

Jika ada perubahan pada:
- fitur,
- alur kerja aplikasi,
- UX/UI,
- mekanisme sinkronisasi/data,

maka wajib memperbarui:
- `requirement.md`
- `CHANGELOG.md`

## Kriteria Selesai untuk Perubahan Sinkronisasi

Perubahan sinkronisasi dianggap selesai jika:
1. Tidak ada data master parsial setelah proses sync.
2. Dropdown offline konsisten dengan data master Neon.
3. Queue panen tetap berfungsi untuk mode offline.
4. Laporan perubahan dicatat di `CHANGELOG.md`.
