# VideoSkill (studio-editor): aturan proyek

- Folder ini untuk membuat reel Instagram 9:16 (atau 16:9 sesuai `brief.md`) gaya aslaniedits dari footage orang.
- Untuk tugas edit/buat reel, selalu pakai skill `studio-reel` (slash command `/studio-reel`),
  dan skill `hyperframes` untuk aturan komposisi + render.
- Struktur bahan standar per proyek ada di `bahan/<nama-project>/` (`video/`, `foto/`, `musik/`, `referensi/`, `brief.md`), disalin dari `bahan/_template/`.
- Jika hasil prep lokal (`work/<slug>_transcript.txt`, `work/<slug>_alpha.mov`, `work/<slug>_prep.json`) sudah tersedia, langsung pakai tanpa menjalankan ulang transkrip/matte.
- Contoh gaya: https://www.instagram.com/p/DfZivEts0Fz/ dan
  https://www.instagram.com/aslaniedits/reel/Dfp71y-s_R-/ ; hasil contoh jadi:
  `output/pmb-itpln_v1.mp4`, sumbernya `projects/pmb-itpln/`.
- Balas pengguna dalam Bahasa Indonesia.
- Jangan pakai API LLM berbayar atau kredit berbayar (HeyGen, Higgsfield, dll.) tanpa izin pengguna.
- Naskah promosi harus aman: jangan overclaim (mis. jangan janji "pasti langsung kerja").
- Jangan hapus file di `bahan/`, `footage/`, `output/`, `ref/`.
