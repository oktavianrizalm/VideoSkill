#!/usr/bin/env node
/**
 * build-scenes.mjs <slug>
 * Generate index.html dengan elemen .clip inline langsung di #root
 * dari projects/<slug>/beats.json (+ auto-resolve waktu kata dari work/<slug>.json).
 *
 * Keunggulan inline .clip:
 *  - Di HyperFrames Preview Studio (localhost:3002), setiap elemen teks/foto/chip
 *    bisa langsung diklik di Canvas, digeser di Timeline, DAN diperpendek/diperpanjang
 *    durasinya tanpa membal kembali.
 */
import fs from "node:fs";
import path from "node:path";

const slug = process.argv[2];
if (!slug) {
  console.error("Pemakaian: node scripts/build-scenes.mjs <slug>");
  process.exit(1);
}

const ROOT = path.resolve(
  path.dirname(decodeURIComponent(new URL(import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, "$1")),
  ".."
);
const projDir = path.join(ROOT, "projects", slug);
const beatsPath = path.join(projDir, "beats.json");
const transcriptPath = path.join(ROOT, "work", `${slug}.json`);
const prepPath = path.join(ROOT, "work", `${slug}_prep.json`);

if (!fs.existsSync(beatsPath)) {
  console.error(`File tidak ditemukan: ${beatsPath}`);
  process.exit(1);
}

const readJson = (p) => JSON.parse(fs.readFileSync(p, "utf8").replace(/^\uFEFF/, ""));
const spec = readJson(beatsPath);
const prep = fs.existsSync(prepPath) ? readJson(prepPath) : {};
const words = [];
if (fs.existsSync(transcriptPath)) {
  const tr = readJson(transcriptPath);
  for (const seg of tr.segments || []) {
    for (const w of seg.words || []) {
      words.push({
        raw: (w.word || "").trim(),
        norm: (w.word || "").trim().toLowerCase().replace(/[^a-z0-9]/g, ""),
        start: Number(w.start || 0),
      });
    }
  }
}

function resolveSourceTime(val, after = 0, fallback = 0) {
  if (typeof val === "number") return val;
  if (typeof val === "string" && words.length) {
    const target = val.toLowerCase().replace(/[^a-z0-9]/g, "");
    const found = words.find((w) => w.start >= after - 0.1 && (w.norm === target || w.norm.includes(target)));
    if (found) return Number(found.start.toFixed(2));
  }
  return fallback;
}

const esc = (s) =>
  String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
const r2 = (n) => Number(n.toFixed(2));

const segments = [];
if (Array.isArray(spec.segments) && spec.segments.length) {
  let tlCursor = 0;
  let srcCursor = 0;
  for (const seg of spec.segments) {
    const srcIn = resolveSourceTime(seg.in, srcCursor, srcCursor);
    const srcOut = resolveSourceTime(seg.out, srcIn, prep.duration || 15);
    const dur = r2(Math.max(0.1, srcOut - srcIn));
    segments.push({ in: r2(srcIn), out: r2(srcOut), dur, tlStart: r2(tlCursor) });
    tlCursor = r2(tlCursor + dur);
    srcCursor = srcOut;
  }
}

function mapSourceToTimeline(srcTime) {
  if (!segments.length) return srcTime;
  for (const seg of segments) {
    if (srcTime >= seg.in - 0.15 && srcTime <= seg.out + 0.15) {
      const clamped = Math.max(seg.in, Math.min(seg.out, srcTime));
      return r2(seg.tlStart + (clamped - seg.in));
    }
  }
  return null;
}

function resolveTime(val, after = 0, fallback = 0) {
  if (typeof val === "number") return val;
  if (typeof val === "string" && words.length) {
    const target = val.toLowerCase().replace(/[^a-z0-9]/g, "");
    for (const w of words) {
      const tlTime = mapSourceToTimeline(w.start);
      if (tlTime !== null && tlTime >= after - 0.1 && (w.norm === target || w.norm.includes(target))) {
        return r2(tlTime);
      }
    }
  }
  return fallback;
}

const sfxClips = [];
const whooshFiles = ["assets/sfx/whoosh-short.mp3", "assets/sfx/whoosh.mp3"];
let sfxIdx = 0;
const addSfx = (src, start, dur, vol, track = 4) => {
  sfxIdx += 1;
  sfxClips.push(
    `<audio id="sfx-${sfxIdx}" class="clip" data-start="${r2(start)}" data-duration="${r2(dur)}" data-track-index="${track}" src="${src}" data-volume="${vol}"></audio>`
  );
};

const beats = spec.beats || [];
const backClips = [];
const frontClips = [];
const punchIns = [];

beats.forEach((b, idx) => {
  const num = idx + 1;
  const start = Number(b.start);
  const end = Number(b.end);
  const isLast = idx === beats.length - 1;

  if (idx > 0) {
    addSfx(whooshFiles[idx % whooshFiles.length], Math.max(0, start - 0.05), 0.55, 0.4, 4);
  }

  // --- BACK CLIP (kata besar di belakang kepala, mulai tepat saat kata diucapkan) ---
  const backWord = b.backWord || "";
  if (backWord) {
    const backAtAbs = resolveTime(b.backAtWord ?? b.backAt, start, start + 0.35);
    const backStart = r2(Math.max(start, Math.min(end - 0.3, backAtAbs)));
    const backDur = r2(Math.max(0.35, (isLast ? end + 1.68 : end) - backStart));
    const isSlam = Boolean(b.slam);
    const backSize = b.backSize || (backWord.length > 9 ? 185 : backWord.length > 6 ? 215 : 245);
    const backTop = b.backTop ?? (prep.bgMode === "keep-lower" ? 930 : b.photo ? 715 : 685);

    if (isSlam) {
      addSfx("assets/sfx/riser.mp3", Math.max(0, backAtAbs - 1.45), 1.4, 0.28, 5);
      addSfx("assets/sfx/impact-bass-1.mp3", Math.max(0, backAtAbs - 0.05), 1.1, 0.45, 4);
      punchIns.push({ at: backAtAbs, scale: 1.07, backAt: end });
      backClips.push(
        `<div id="b${num}-back" class="clip back back-wrap" data-start="${backStart}" data-duration="${backDur}" data-track-index="1" data-track-kind="graphics" data-layout-allow-overflow style="top:${backTop}px;">` +
          `<span class="word-slam" data-layout-allow-occlusion style="font-size:${backSize}px;">` +
          `<i class="hl" style="top:${Math.round(backSize * 0.5)}px;height:${Math.round(backSize * 0.52)}px;"></i>` +
          `<span>${esc(backWord)}</span></span></div>`
      );
    } else {
      addSfx("assets/sfx/typing.mp3", backAtAbs, 0.55, 0.32, 5);
      backClips.push(
        `<div id="b${num}-back" class="clip back back-word" data-start="${backStart}" data-duration="${backDur}" data-track-index="1" data-track-kind="graphics" data-layout-allow-occlusion data-layout-allow-overflow style="top:${backTop}px;font-size:${backSize}px;">${esc(backWord)}</div>`
      );
    }
  }

  // --- FRONT CLIPS (masing-masing elemen jadi .clip mandiri di timeline) ---
  const hasPhoto = Boolean(b.photo);
  const clipEnd = isLast ? r2(end + 1.68) : end;

  if (b.line) {
    const lAt = r2(Math.max(start, resolveTime(b.lineAtWord ?? b.lineAt, start, start + 0.25)));
    const lDur = r2(Math.max(0.4, clipEnd - lAt));
    frontClips.push(
      `<div id="b${num}-line" class="clip front fg-line" data-start="${lAt}" data-duration="${lDur}" data-track-index="2" data-track-kind="graphics">${esc(b.line)}</div>`
    );
  }

  if (hasPhoto) {
    const pAt = r2(Math.max(start + 0.05, resolveTime(b.photoAtWord ?? b.photoAt, start, start + 0.5)));
    const pDur = r2(Math.max(0.4, clipEnd - pAt));
    const pTop = b.line ? 410 : 295;
    const pH = b.line ? 255 : 245;
    const rot = num % 2 ? -1.5 : 1.5;
    frontClips.push(
      `<div id="b${num}-card" class="clip front fg-card" data-start="${pAt}" data-duration="${pDur}" data-track-index="7" data-track-kind="graphics" style="top:${pTop}px;height:${pH}px;--rot:${rot}deg;"><img src="assets/photos/${esc(b.photo)}" alt="" /></div>`
    );
  }

  if (b.serifAccent) {
    const sAt = r2(Math.max(start + 0.1, resolveTime(b.serifAtWord ?? b.serifAt, start, start + 0.6)));
    const sDur = r2(Math.max(0.4, clipEnd - sAt));
    frontClips.push(
      `<div id="b${num}-serif" class="clip front fg-serif" data-start="${sAt}" data-duration="${sDur}" data-track-index="8" data-track-kind="graphics" data-layout-allow-overflow>${esc(b.serifAccent)}</div>`
    );
  }

  const chips = b.chips || (b.chip ? [{ text: b.chip, at: b.chipAt, atWord: b.chipAtWord, dark: b.chipDark }] : []);
  if (chips.length) {
    const cTop = hasPhoto ? (b.line ? 675 : 555) : b.line ? 405 : 330;
    const chipSize = chips.length > 2 ? 50 : 64;
    chips.forEach((c, ci) => {
      const cAtAbs = resolveTime(c.atWord ?? c.at, start, start + 0.6 + ci * 0.8);
      const cStart = r2(Math.max(start + 0.05, Math.min(clipEnd - 0.35, cAtAbs)));
      const cDur = r2(Math.max(0.35, clipEnd - cStart));
      addSfx("assets/sfx/pop.mp3", cAtAbs, 0.5, 0.45, 4);
      const rot = ci % 2 ? 2 : -2;
      frontClips.push(
        `<div id="b${num}-chip-${ci}" class="clip front fg-chip-row" data-start="${cStart}" data-duration="${cDur}" data-track-index="${9 + ci}" data-track-kind="graphics" style="top:${cTop}px;">` +
          `<span class="chip${c.dark ? " dark" : ""}" style="font-size:${chipSize}px;--rot:${rot}deg;">${esc(c.text)}</span></div>`
      );
    });
  }

  if (b.subline) {
    const subAt = r2(Math.max(start + 0.1, resolveTime(b.sublineAtWord ?? b.sublineAt, start, start + 1.2)));
    const subDur = r2(Math.max(0.4, clipEnd - subAt));
    const subTop = hasPhoto ? 645 : 535;
    frontClips.push(
      `<div id="b${num}-sub" class="clip front fg-sub" data-start="${subAt}" data-duration="${subDur}" data-track-index="11" data-track-kind="graphics" style="top:${subTop}px;">${esc(b.subline)}</div>`
    );
  }

  if (b.burst) {
    const burstAtAbs = resolveTime(b.burstAtWord ?? b.burstAt, start, start + 0.8);
    addSfx("assets/sfx/sparkle.mp3", burstAtAbs, 0.9, 0.26, 5);
  }

  if (b.igHandle) {
    const igAt = r2(Math.max(start + 0.1, resolveTime(b.igAtWord ?? b.igAt, start, start + 1.5)));
    const igDur = r2(Math.max(0.5, clipEnd - igAt));
    frontClips.push(
      `<div id="b${num}-ig" class="clip front fg-igrow" data-start="${igAt}" data-duration="${igDur}" data-track-index="12" data-track-kind="graphics">` +
        `<div class="ig-icon"><div class="lens"></div><div class="dot"></div></div>` +
        `<span class="ig-handle">${esc(b.igHandle)}</span></div>`
    );
  }
});

const segDurTotal = segments.length ? r2(segments.reduce((acc, s) => acc + s.dur, 0)) : 0;
const footageDur = segments.length ? segDurTotal : Number(spec.footageDuration || prep.duration || 15);
const totalDur = r2(footageDur + 1.68);
const hasBgm = fs.existsSync(path.join(projDir, "assets", "music", "bgm.mp3"));
const bgmDur = Number(spec.bgmDuration || Math.min(totalDur, footageDur));
const isKeepOriginal = prep.bgMode === "keep-original";
const personSrc = isKeepOriginal ? "assets/person.mp4" : "assets/person.webm";
const personClipsHtml = segments.length
  ? segments
      .map(
        (s, i) =>
          `<video id="person-${i + 1}" class="clip person-clip" data-start="${s.tlStart}" data-duration="${s.dur}" data-media-start="${s.in}" data-track-index="0" src="${personSrc}" muted playsinline data-layout-allow-occlusion></video>`
      )
      .join("\n        ")
  : `<video id="person" class="clip" data-start="0" data-duration="${r2(footageDur)}" data-track-index="0" src="${personSrc}" muted playsinline data-layout-allow-occlusion></video>`;
const voClipsHtml = segments.length
  ? segments
      .map(
        (s, i) =>
          `<audio id="vo-${i + 1}" class="clip" data-start="${s.tlStart}" data-duration="${s.dur}" data-media-start="${s.in}" data-track-index="3" src="assets/voice.m4a" data-volume="1"></audio>`
      )
      .join("\n      ")
  : `<audio id="vo" class="clip" data-start="0" data-duration="${r2(footageDur)}" data-track-index="3" src="assets/voice.m4a" data-volume="1"></audio>`;

const punchLines = punchIns
  .map(
    (p) =>
      `      tl.to("#cam", { scale: ${p.scale}, duration: 0.32, ease: "power3.inOut" }, ${r2(p.at)});\n      tl.to("#cam", { scale: 1.0, duration: 0.35, ease: "power3.inOut" }, ${r2(p.backAt)});`
  )
  .join("\n");

const accentColor = spec.accent || "#c6f432";
const groundColor = spec.bg || "#f5f5f2";
const bgmVol = Number.isFinite(Number(spec.bgmVolume)) ? Number(spec.bgmVolume) : 0.14;

const indexHtml = `<!doctype html>
<html lang="id" data-resolution="portrait">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=1080, height=1920" />
    <script src="https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js"></script>
    <style>
      :root { --ground: ${groundColor}; --ink: #111111; --grey: #9a9a96; --lime: ${accentColor}; }
      * { margin: 0; padding: 0; box-sizing: border-box; }
      html, body { width: 1080px; height: 1920px; overflow: hidden; background: var(--ground); }
      #root { position: relative; width: 100%; height: 100%; overflow: hidden; }
      #bg { position: absolute; inset: 0; z-index: 0; background: radial-gradient(120% 60% at 50% 38%, #ffffff 0%, #f6f6f3 55%, #ecece8 100%); }
      #floor { position: absolute; left: 0; right: 0; bottom: 0; height: 520px; z-index: 0; background: linear-gradient(180deg, rgba(0,0,0,0) 0%, rgba(0,0,0,0.035) 100%); }
      #cam { position: absolute; inset: 0; z-index: 2; }
      #person, .person-clip { position: absolute; left: 0; top: 0; width: 1080px; height: 1920px; object-fit: contain; }
      .back { z-index: 1; }
      .front { z-index: 3; }

      @keyframes hfFadeUp { from { opacity: 0; transform: translateY(35px); } to { opacity: 1; transform: translateY(0); } }
      @keyframes hfPopCard { from { opacity: 0; transform: scale(0.85) rotate(0deg); } to { opacity: 1; transform: scale(1) rotate(var(--rot, 0deg)); } }
      @keyframes hfPopChip { from { opacity: 0; transform: scale(0.45) rotate(0deg); } to { opacity: 1; transform: scale(1) rotate(var(--rot, 0deg)); } }
      @keyframes hfSlam { from { opacity: 0; transform: scale(1.32); } to { opacity: 1; transform: scale(1); } }
      @keyframes hfHlGrow { from { transform: scaleX(0); } to { transform: scaleX(1); } }

      .back-wrap { position: absolute; left: 0; width: 100%; text-align: center; }
      .word-slam {
        display: inline-block; position: relative; isolation: isolate;
        font-family: "Inter", sans-serif; font-weight: 900; line-height: 1;
        letter-spacing: -0.06em; color: var(--ink);
        animation: hfSlam 0.22s cubic-bezier(0.2, 0.9, 0.3, 1) both;
      }
      .word-slam span { position: relative; z-index: 1; }
      .word-slam .hl {
        position: absolute; left: -26px; right: -26px; background: var(--lime);
        z-index: 0; transform-origin: 0 50%;
        animation: hfHlGrow 0.28s 0.06s cubic-bezier(0.2, 0.9, 0.3, 1) both;
      }
      .back-word {
        position: absolute; left: 0; width: 100%; text-align: center;
        font-family: "Inter", sans-serif; font-weight: 800; line-height: 1;
        letter-spacing: -0.06em; color: var(--ink);
        animation: hfFadeUp 0.25s cubic-bezier(0.2, 0.9, 0.3, 1) both;
      }
      .fg-line {
        position: absolute; left: 60px; right: 60px; top: 300px; text-align: center;
        font-family: "Inter", sans-serif; font-weight: 300; font-size: 62px; line-height: 1.15;
        letter-spacing: -0.03em; color: var(--ink);
        animation: hfFadeUp 0.26s ease-out both;
      }
      .fg-card {
        position: absolute; left: 260px; width: 560px;
        border-radius: 18px; border: 5px solid var(--ink); overflow: hidden; background: var(--ink);
        animation: hfPopCard 0.35s cubic-bezier(0.2, 1.35, 0.4, 1) both;
      }
      .fg-card img { width: 100%; height: 100%; object-fit: cover; display: block; }
      .fg-serif {
        position: absolute; left: 0; top: 410px; width: 100%; text-align: center;
        font-family: "Playfair Display", serif; font-style: italic; font-weight: 600; font-size: 135px; line-height: 1;
        letter-spacing: -0.02em; color: var(--ink);
        animation: hfFadeUp 0.3s ease-out both;
      }
      .fg-chip-row {
        position: absolute; left: 60px; right: 60px;
        display: flex; justify-content: center;
      }
      .chip {
        display: inline-block; background: var(--lime); color: var(--ink); padding: 8px 30px 14px;
        font-family: "Inter", sans-serif; font-weight: 800; line-height: 1;
        letter-spacing: -0.04em;
        animation: hfPopChip 0.34s cubic-bezier(0.2, 1.4, 0.4, 1) both;
      }
      .chip.dark { background: var(--ink); color: var(--lime); }
      .fg-sub {
        position: absolute; left: 60px; right: 60px; text-align: center;
        font-family: "Inter", sans-serif; font-weight: 600; font-size: 48px; line-height: 1.15;
        letter-spacing: -0.03em; color: var(--ink);
        animation: hfFadeUp 0.26s ease-out both;
      }
      .fg-igrow {
        position: absolute; left: 0; top: 615px; width: 100%;
        display: flex; justify-content: center; align-items: center; gap: 20px;
        animation: hfFadeUp 0.3s ease-out both;
      }
      .ig-icon { width: 84px; height: 84px; border: 8px solid var(--ink); border-radius: 24px; position: relative; background: #ffffff; }
      .ig-icon .lens { position: absolute; left: 50%; top: 50%; width: 36px; height: 36px; margin: -18px 0 0 -18px; border: 8px solid var(--ink); border-radius: 50%; }
      .ig-icon .dot { position: absolute; right: 11px; top: 11px; width: 10px; height: 10px; background: var(--ink); border-radius: 50%; }
      .ig-handle {
        display: inline-block; background: var(--ink); color: var(--lime); padding: 8px 28px 14px;
        font-family: "Inter", sans-serif; font-weight: 800; font-size: 56px; line-height: 1;
        letter-spacing: -0.04em;
      }
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="${totalDur}" data-width="1080" data-height="1920">
      <div id="bg"></div>
      <div id="floor"></div>
      <div id="cam" data-layout-allow-occlusion>
        ${personClipsHtml}
        <img id="person-hold" class="clip" data-start="${r2(footageDur)}" data-duration="1.68" data-track-index="0"
             src="assets/person_last.png" alt="" data-layout-allow-occlusion
             style="position:absolute;left:0;top:0;width:1080px;height:1920px;object-fit:contain" />
      </div>
      ${backClips.join("\n      ")}
      ${frontClips.join("\n      ")}
      ${voClipsHtml}
      ${sfxClips.join("\n      ")}
      ${hasBgm ? `<audio id="bgm" class="clip" data-start="0" data-duration="${r2(bgmDur)}" data-track-index="6" src="assets/music/bgm.mp3" data-volume="${bgmVol}"></audio>` : ""}
    </div>
    <script>
      const tl = gsap.timeline({ paused: true });
      tl.set("#cam", { transformOrigin: "50% 100%", scale: 1.0 }, 0);
${punchLines}
      tl.to("#cam", { scale: 1.03, duration: 1.68, ease: "sine.inOut" }, ${r2(footageDur)});
      window.__timelines["main"] = tl;
      tl.seek(0);
    </script>
  </body>
</html>
`;

fs.writeFileSync(path.join(projDir, "index.html"), indexHtml, "utf8");
console.log(`OK -> Generated ${backClips.length + frontClips.length} editable inline clips in projects/${slug}/index.html`);
