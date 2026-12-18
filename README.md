# VideoSkill Studio

Ubah footage orang bicara menjadi **reel vertikal 9:16 bergaya studio** (latar polos bersih, *kinetic typography* gaya *aslaniedits*, SFX, foto pendukung, dan musik latar) yang dirender menggunakan **HyperFrames**.

> **100% Lokal & 0 API Key Berbayar**  
> Pekerjaan berat/mekanis (transkrip per kata & hapus latar belakang) dijalankan 100% di komputer lokal agar hemat kuota AI. Otak kreatifnya tetap **AI Agent** yang sudah kamu pakai (**Antigravity** atau **Claude Code**) melalui skill `/studio-reel`.

![Tampilan VideoSkill Studio Dashboard](docs/dashboard-preview.png)

---

## Ringkasan Alur Pekerjaan (Workflow)

```mermaid
flowchart LR
    A["1. Siapkan Bahan & Brief\n(bahan/<nama-project>/)"] --> B["2. Prep Lokal (0 Kuota AI)\nffprobe + Whisper + RVM"]
    B --> C["2b. Koreksi Typo Transkrip\n& Cek Preview Hapus Latar"]
    C --> D["3. Edit oleh AI Agent\n/studio-reel -> SPEC & Scene"]
    D --> E["4. Preview, Revisi via Chat\n& Render Final (-14 LUFS)"]
```

Inti desain workflow ini adalah **memisahkan pekerjaan mekanis dari pekerjaan kreatif**:
1. **Lokal (0 Kuota AI):** Menyiapkan struktur folder proyek, membaca durasi/resolusi video (`ffprobe`), membuat transkrip per kata (`whisper`) + ringkasan kalimat (`_summary.txt`), menghapus latar belakang orang (`RobustVideoMatting`), mengonversi aset siap-pakai (`person.webm` dengan *auto-crop* subjek, `voice.m4a`, `person_last.png`, `bgm.mp3`), dan mengoptimalkan ukuran foto.
2. **AI Agent (Kreatif):** Membaca `brief.md` dan ringkasan transkrip, lalu menyusun `SPEC.md` dan `beats.json` (yang di-generate ke scene HyperFrames oleh `scripts/build-scenes.mjs` dengan resolusi timestamp kata otomatis), mengecek *safe zone* Reels, dan menyajikan preview.

### Efisiensi Token: Full AI Agent vs Dashboard

![Perbandingan Penggunaan Token](docs/token-comparison.png)

Karena pekerjaan mekanis (transkrip, hapus background, konversi media, resize foto, dan *scaffolding* scene lewat `beats.json`) dikerjakan 100% di komputer lokal, penggunaan token AI Agent berkurang hingga **~77–80%** dibanding meminta AI mengerjakan semuanya dari nol tanpa dashboard.

---

## 1. Instalasi Pertama Kali

Jalankan sekali saja setelah `git clone`.

### Windows 10 / 11
Butuh `winget` (bawaan Windows 11; di Windows 10 pasang *App Installer* dari Microsoft Store) dan Git.

```powershell
git clone https://github.com/oktavianrizalm/VideoSkill.git
cd VideoSkill
powershell -ExecutionPolicy Bypass -File setup.ps1          # pasang semua (Python venv, torch, RVM, faster-whisper, HyperFrames, ~2 GB)
powershell -ExecutionPolicy Bypass -File setup.ps1 -Check   # (opsional) pastikan semua status [ok]
```

### macOS (Apple Silicon)

```bash
git clone https://github.com/oktavianrizalm/VideoSkill.git
cd VideoSkill
./setup.sh                      # pasang semua (Python venv, torch, RVM, mlx-whisper, HyperFrames, ~2 GB)
./setup.sh --check              # (opsional) pastikan semua status ✓
```

Catatan perbedaan platform:
- **Transkrip:** Windows memakai `faster-whisper`, macOS memakai `mlx-whisper` (format JSON keluaran sama).
- **Hapus Latar:** Otomatis memakai GPU NVIDIA (CUDA) di Windows atau Apple GPU (MPS) di Mac. Jika Windows tanpa GPU NVIDIA, proses berjalan di CPU (~3–8 menit per 15 detik video; pilih model `mobilenetv3` agar lebih cepat).
- **Skill:** Di Windows ditautkan dengan *junction* (tidak butuh hak Administrator).

---

## 2. Alur Kerja 4 Langkah (Cara Pakai Sehari-hari)

Kamu bisa menjalankan workflow ini lewat **Dashboard Lokal (visual, klik & drag-and-drop)** atau langsung lewat **Terminal**.

### Cara A — Menggunakan Dashboard Lokal (Direkomendasikan)

Jalankan Control Panel lokal (1 file Node.js, tanpa instalasi paket tambahan, tanpa API key):

```bash
node scripts/dashboard.mjs
```

Buka **`http://localhost:3456`** di browser, lalu ikuti 4 langkah di layar:

#### Langkah 1 — Buat Proyek, Upload Bahan, & Isi `brief.md`
1. Ketik nama proyek di sidebar kiri (misalnya `promo-mei`) lalu klik **`+ Buat`** — folder `bahan/promo-mei/` otomatis dibuat dari `bahan/_template/`.
2. Masukkan bahan dengan *drag & drop* atau tombol **`+ Pilih`** ke 4 kotak yang tersedia:
   - **Video Utama (`video/`)** — footage utama orang bicara (`.mp4` / `.mov`).
   - **Foto / Logo (`foto/`)** — foto pendukung, B-roll, atau logo (`.png` / `.jpg` / `.webp`).
   - **Musik Latar (`musik/`)** — lagu latar opsional (`.mp3` / `.wav` / `.m4a`).
   - **Video Referensi (`referensi/`)** — tempel **link Instagram / Reels** lewat input **`+ Link`** (otomatis tersimpan ke `referensi/links.txt` & tersinkron ke `brief.md`), dan/atau upload file `.mp4` cadangan jika link IG membutuhkan login.
3. Atur **Preferensi Latar Belakang & Catatan Tambahan** (sangat berguna untuk footage narasumber yang sedang duduk di kursi/sofa agar tidak terlihat melayang):
   - **`remove-all`** *(default)* — hapus latar penuh (cocok untuk posisi berdiri atau setengah badan).
   - **`keep-lower`** — pertahankan kursi/sofa bagian bawah dan hapus tembok bagian atas saja (atur **Batas Kursi (%)**, misal `62%` dari atas frame).
   - **`keep-original`** — jangan hapus latar (ruangan & kursi asli tetap utuh 100%, proses prep juga lebih cepat).
   - **`waist-up`** — hapus latar penuh + arahan ke AI agar meng-crop setengah badan ke atas.
   - Tambahkan **Preferensi Tambahan** jika ada arahan khusus, lalu klik **`Terapkan`**.
4. Lengkapi **`brief.md`** di bawahnya (rasio `9:16` / `16:9`, warna brand, teks wajib, dan CTA penutup), lalu klik **`Simpan Brief`**.

#### Langkah 2 — Jalankan Persiapan Lokal (Transkrip + Hapus BG)
1. Pilih bahasa transkrip (`id` / `en` / `auto`), model hapus latar (`resnet50` untuk hasil paling rapi, `mobilenetv3` lebih cepat di CPU), dan model Whisper (`turbo` / `small`).
2. Klik **`▶ Jalankan Prep Lengkap`** (atau jalankan terpisah: *Transkrip Saja* / *Hapus BG Saja*).
3. Pantau log proses secara langsung. Setelah selesai (otomatis menghasilkan transkrip, ringkasan kalimat, hasil hapus latar, dan aset media siap-pakai di `projects/<nama-project>/assets/`):
   - Periksa hasil potongan latar pada gambar **Cek Hasil Hapus Latar**.
   - Perbaiki typo nama brand atau istilah khusus di **Editor Koreksi Typo Transkrip**, lalu klik **`Simpan Transkrip`**.

#### Langkah 3 — Kirim ke AI Agent (1 Baris Prompt)
1. Tombol **`Salin Prompt untuk AI`** akan otomatis aktif setelah proses Langkah 2 selesai. Klik untuk menyalin:
   ```text
   Buatkan video dari bahan/<nama-project> pakai /studio-reel
   ```
2. Tempel di chat **Antigravity** atau **Claude Code** yang membuka folder repo ini.
3. AI Agent akan otomatis membaca `brief.md` dan ringkasan transkrip, menyusun `SPEC.md` + `beats.json` (lalu men-generate scene HyperFrames lewat `scripts/build-scenes.mjs`), mengecek *safe zone* Reels, dan memberikan tautan preview.
4. Setelah proyek HyperFrames selesai dibuat, tombol **`▶ Buka Preview Studio`** akan muncul di Langkah 3 untuk langsung membuka preview di port `3002`.

#### Langkah 4 — Revisi & Render Final
1. Minta revisi langsung lewat chat biasa (ganti warna, posisi teks, durasi, penempatan foto/logo, dll.).
2. Jika sudah cocok, minta AI melakukan render final (atau jalankan `.\scripts\render.ps1 -Project <nama-project> -Name <nama-project>_v1`).
3. Putar hasil akhirnya langsung di **Pemutar Hasil Render (`output/`)** pada panel Langkah 4 di dashboard.

---

### Cara B — Menggunakan Terminal (CLI)

Jika lebih nyaman tanpa browser:

1. **Copy template folder:**
   ```powershell
   # Windows
   Copy-Item -Recurse bahan\_template bahan\promo-mei
   # Mac
   cp -R bahan/_template bahan/promo-mei
   ```
   Masukkan media ke `video/`, `foto/`, `musik/`, `referensi/`, lalu isi `brief.md`.

2. **Jalankan persiapan lokal:**
   ```powershell
   # Windows (default hapus latar penuh, atau otomatis mengikuti Mode Latar Belakang di brief.md)
   .\scripts\prep-project.ps1 bahan\promo-mei

   # Contoh: pertahankan kursi/sofa di bawah 62% frame, hapus tembok atas saja
   .\scripts\prep-project.ps1 bahan\promo-mei -BgMode keep-lower -KeepBelow 62

   # Contoh: jangan hapus latar asli (ruangan & kursi tetap utuh)
   .\scripts\prep-project.ps1 bahan\promo-mei -BgMode keep-original

   # Mac
   ./scripts/prep-project.sh bahan/promo-mei
   ./scripts/prep-project.sh bahan/promo-mei --bg-mode keep-lower --keep-below 62
   ```
   Koreksi typo (jika ada) di `work/promo-mei_transcript.txt` dan cek `work/promo-mei_matte_check.jpg`.

3. **Minta AI mengedit** di Antigravity / Claude Code:
   ```text
   Buatkan video dari bahan/promo-mei pakai /studio-reel
   ```

4. **Revisi via chat & render final** ke `output/promo-mei_v1.mp4`.

---

## 3. Struktur Repository

| Folder / File | Fungsi |
| --- | --- |
| `bahan/_template/` | Template proyek standar (`video/`, `foto/`, `musik/`, `referensi/`, `brief.md`) |
| `scripts/dashboard.mjs` | Control Panel lokal berbasis browser (`http://localhost:3456`, 0 API key) |
| `scripts/prep-project.ps1`, `prep-project.sh` | Script 1-perintah persiapan bahan lokal (Windows & Mac) |
| `scripts/prep_media.py` | Auto-crop subjek, konversi `person.webm`, `voice.m4a`, `bgm.mp3`, & optimasi foto |
| `scripts/build-scenes.mjs` | Generator scene HyperFrames dari `beats.json` + resolusi timestamp kata otomatis |
| `scripts/matte.py`, `scripts/transcribe.py` | Engine hapus latar (*RobustVideoMatting*) & transkrip per kata (*Whisper*) |
| `scripts/render.ps1` | Render proyek HyperFrames + normalisasi audio ke `-14 LUFS` |
| `.agents/skills/studio-reel/` | Skill `/studio-reel`: aturan gaya, katalog scene, & alur kerja AI |
| `.agents/rules/` | Aturan proyek untuk Antigravity |
| `setup.ps1`, `setup.sh` | Installer otomatis dependensi lokal untuk Windows dan macOS |
| `template/` | Template proyek HyperFrames kosong `1080x1920` |
| `projects/pmb-itpln/` | Contoh proyek reel lengkap (sumber scene yang bisa dipakai ulang) |
| `output/pmb-itpln_v1.mp4` | Video contoh hasil render |
| `docs/dashboard-preview.png` | Screenshot tampilan VideoSkill Studio Dashboard |
| `docs/token-comparison.png` | Grafik perbandingan penggunaan token Full AI Agent vs Dashboard |

> **Privasi Media (`.gitignore`):** Folder `.venv/`, `models/`, semua proyek di `bahan/*` (kecuali `bahan/_template/`), `work/`, `footage/`, `music/`, `ref/`, dan `output/*` (kecuali video contoh) **tidak akan ikut ter-push ke GitHub**.

---

## 4. Tools & Teknologi yang Digunakan (Otomatis Terpasang)

Semua tools di bawah ini **otomatis terpasang** saat menjalankan `setup.ps1` (Windows) atau `./setup.sh` (Mac):

| Kategori | Tool / Library | Fungsi |
| --- | --- | --- |
| **Tools Sistem** | **FFmpeg & FFprobe** | Pemrosesan audio/video, konversi VP9 alpha (`person.webm`), pemotongan musik, dan normalisasi loudness `-14 LUFS` |
| | **Node.js (LTS)** | Menjalankan Dashboard Lokal (`scripts/dashboard.mjs`), generator scene, dan **HyperFrames CLI** |
| | **Python** (`3.12` Win / `3.14` Mac) | Menjalankan virtualenv lokal `.venv/` untuk engine AI transkrip & hapus latar |
| | **Git** | Clone repo & mengunduh repository **RobustVideoMatting** |
| **Hapus Latar (Lokal)** | **PyTorch (`torch`, `torchvision`)** | Framework deep learning (otomatis memakai GPU NVIDIA CUDA di Windows atau Apple MPS di Mac; fallback ke CPU) |
| | **RobustVideoMatting (RVM)** | Model penghapus latar video (`rvm_resnet50.pth` & `rvm_mobilenetv3.pth`) tanpa green screen |
| **Transkrip (Lokal)** | **faster-whisper** (Win) / **mlx-whisper** (Mac) | Transkrip audio per kata (*word-level timestamps*) menggunakan model Whisper secara lokal |
| | **OpenCV, PyAV, PIMS, NumPy** | Pembacaan & pemrosesan frame video |
| **Komposisi & Render** | **HyperFrames (`npx hyperframes skills update`)** | Engine animasi HTML/CSS/GSAP ke video MP4 + paket aset SFX gratis (`whoosh`, `pop`, `riser`, dll.) |
| **Orkestrasi Lokal** | **VideoSkill Dashboard (`scripts/dashboard.mjs`)** | Control Panel localhost (`http://localhost:3456`) 0 API key, tanpa dependensi npm tambahan |
| | **Skill `/studio-reel`** | Ditautkan otomatis (*junction*/*symlink*) ke Claude Code (`~/.claude/skills/`) dan Antigravity (`~/.gemini/`) |

---

## 5. Memperbarui Repo

Jika ada pembaruan skill, template, atau dashboard di repo ini:

```bash
git pull
```

Karena skill terhubung lewat *symlink*/*junction*, pembaruan akan langsung aktif di Antigravity / Claude Code tanpa perlu setup ulang.
