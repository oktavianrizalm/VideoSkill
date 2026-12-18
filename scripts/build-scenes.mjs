#!/usr/bin/env node
/**
 * build-scenes.mjs <slug>
 * Generate HyperFrames compositions (b*-back.html, b*-front.html) + index.html
 * dari 1 file ringkas projects/<slug>/beats.json (+ auto-resolve waktu kata dari work/<slug>.json).
 *
 * Menghemat output token AI hingga ~75% dan menjamin safe-zone & kontrak HyperFrames.
 */
import fs from "node:fs";
import path from "node:path";

const slug = process.argv[2];
if (!slug) {
  console.error("Pemakaian: node scripts/build-scenes.mjs <slug>");
  process.exit(1);
}

const ROOT = path.resolve(path.dirname(decodeURIComponent(new URL(import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, "$1")), "..");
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

const esc = (s) => String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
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

const SCRAMBLE_FN = `
      function scramble(tl, el, finalText, at, dur) {
        const G = "#%&@$*+=?!<>/01xzqkw";
        const st = { p: 0 };
        tl.fromTo(st, { p: 0 }, {
          p: 1, duration: dur, ease: "none",
          onUpdate: function () {
            const n = finalText.length, fr = Math.floor(this.time() * 24);
            let s = "";
            for (let i = 0; i < n; i++) {
              const ch = finalText[i];
              if (ch === " " || st.p * (n + 1) > i + 1) { s += ch; continue; }
              const h = (((i + 3) * 73856093) ^ ((fr + 7) * 19349663)) >>> 0;
              s += G[h % G.length];
            }
            el.textContent = s;
          },
        }, at);
      }`;

const compDir = path.join(projDir, "compositions");
fs.mkdirSync(compDir, { recursive: true });

const sfxClips = [];
const whooshFiles = ["assets/sfx/whoosh-short.mp3", "assets/sfx/whoosh.mp3"];
let sfxIdx = 0;
const addSfx = (src, start, dur, vol, track = 4) => {
  sfxIdx += 1;
  sfxClips.push(`<audio id="sfx-${sfxIdx}" class="clip" data-start="${r2(start)}" data-duration="${r2(dur)}" data-track-index="${track}" src="${src}" data-volume="${vol}"></audio>`);
};

const beats = spec.beats || [];
const backHosts = [];
const frontHosts = [];
const punchIns = [];

beats.forEach((b, idx) => {
  const num = idx + 1;
  const start = Number(b.start);
  const end = Number(b.end);
  const dur = r2(end - start);
  const isLast = idx === beats.length - 1;
  const exitAt = r2(Math.max(0.4, dur - 0.22));

  if (idx > 0) {
    addSfx(whooshFiles[idx % whooshFiles.length], Math.max(0, start - 0.05), 0.55, 0.4, 4);
  }

  // --- BACK SCENE ---
  const backId = `b${num}-back`;
  const backWord = b.backWord || "";
  const backAtAbs = resolveTime(b.backAtWord ?? b.backAt, start, start + 0.35);
  const backAt = r2(Math.max(0.05, backAtAbs - start));
  const isSlam = Boolean(b.slam);
  const backSize = b.backSize || (backWord.length > 9 ? 185 : backWord.length > 6 ? 215 : 245);
  const backTop = b.backTop ?? (prep.bgMode === "keep-lower" ? 930 : (b.photo ? 715 : 685));

  let backHtml = "";
  if (isSlam) {
    addSfx("assets/sfx/riser.mp3", Math.max(0, backAtAbs - 1.45), 1.4, 0.28, 5);
    addSfx("assets/sfx/impact-bass-1.mp3", Math.max(0, backAtAbs - 0.05), 1.1, 0.45, 4);
    punchIns.push({ at: backAtAbs, scale: 1.07, backAt: end });
    backHtml = `<template>
  <style>
    #root { position: absolute; inset: 0; }
    #wrap { position: absolute; left: 0; top: ${backTop}px; width: 100%; text-align: center; }
    #word {
      display: inline-block; position: relative; isolation: isolate;
      font-family: "Inter", sans-serif; font-weight: 900; font-size: ${backSize}px; line-height: 1;
      letter-spacing: -0.06em; color: #111111; opacity: 0;
    }
    #word span { position: relative; z-index: 1; }
    #hl { position: absolute; left: -26px; right: -26px; top: ${Math.round(backSize * 0.5)}px; height: ${Math.round(backSize * 0.52)}px; background: #c6f432; z-index: 0; transform-origin: 0 50%; }
  </style>
  <div id="root" data-composition-id="${backId}" data-width="1080" data-height="1920">
    <div id="wrap" data-layout-allow-overflow>
      <span id="word" data-layout-allow-occlusion><i id="hl"></i><span>${esc(backWord)}</span></span>
    </div>
  </div>
  <script>
    (function () {
      const tl = gsap.timeline({ paused: true });
      tl.fromTo("#word", { opacity: 0, scale: 1.35 }, { opacity: 1, scale: 1, duration: 0.22, ease: "power4.out" }, ${r2(Math.max(0, backAt - 0.08))});
      tl.fromTo("#hl", { scaleX: 0 }, { scaleX: 1, duration: 0.30, ease: "power3.out" }, ${backAt});
      tl.fromTo("#wrap", { x: 0 }, { x: 10, duration: 0.05, ease: "none", yoyo: true, repeat: 3 }, ${r2(Math.max(0, backAt - 0.05))});
      ${isLast ? "" : `tl.to("#word", { opacity: 0, scale: 0.88, duration: 0.18, ease: "power2.in" }, ${exitAt});`}
      window.__timelines["${backId}"] = tl;
    })();
  </script>
</template>`;
  } else {
    addSfx("assets/sfx/typing.mp3", backAtAbs, 0.55, 0.32, 5);
    backHtml = `<template>
  <style>
    #root { position: absolute; inset: 0; }
    #w {
      position: absolute; left: 0; top: ${backTop}px; width: 100%; text-align: center;
      font-family: "Inter", sans-serif; font-weight: 800; font-size: ${backSize}px; line-height: 1;
      letter-spacing: -0.06em; color: #111111; opacity: 0;
    }
  </style>
  <div id="root" data-composition-id="${backId}" data-width="1080" data-height="1920">
    <div id="w" data-layout-allow-occlusion data-layout-allow-overflow>${esc(backWord)}</div>
  </div>
  <script>
    (function () {${SCRAMBLE_FN}
      const tl = gsap.timeline({ paused: true });
      const w = document.querySelector("#w");
      tl.fromTo(w, { opacity: 0, y: 40 }, { opacity: 1, y: 0, duration: 0.25, ease: "power3.out" }, ${backAt});
      scramble(tl, w, ${JSON.stringify(backWord)}, ${backAt}, 0.5);
      ${isLast ? "" : `tl.to(w, { opacity: 0, scale: 0.85, duration: 0.18, ease: "power2.in" }, ${exitAt});`}
      window.__timelines["${backId}"] = tl;
    })();
  </script>
</template>`;
  }
  fs.writeFileSync(path.join(compDir, `${backId}.html`), backHtml + "\n", "utf8");
  backHosts.push(`<div id="${backId}" class="back" data-composition-id="${backId}" data-composition-src="compositions/${backId}.html" data-start="${start}" data-duration="${dur}" data-track-index="1" data-track-kind="graphics" data-width="1080" data-height="1920"></div>`);

  // --- FRONT SCENE ---
  const frontId = `b${num}-front`;
  const hasPhoto = Boolean(b.photo);
  const items = [];
  const scripts = [];
  const fadeOutIds = [];

  if (b.line) {
    const lAt = r2(Math.max(0, resolveTime(b.lineAtWord ?? b.lineAt, start, start + 0.25) - start));
    items.push(`<div id="l1">${esc(b.line)}</div>`);
    fadeOutIds.push("#l1");
    scripts.push(`tl.fromTo("#l1", { opacity: 0, y: 35 }, { opacity: 1, y: 0, duration: 0.28, ease: "power3.out" }, ${lAt});`);
  }

  if (hasPhoto) {
    const pAt = r2(Math.max(0.1, resolveTime(b.photoAtWord ?? b.photoAt, start, start + 0.5) - start));
    const pTop = b.line ? 410 : 295;
    const pH = b.line ? 255 : 245;
    items.push(`<div id="card" data-top="${pTop}" data-h="${pH}"><img src="assets/photos/${esc(b.photo)}" alt="" /></div>`);
    fadeOutIds.push("#card");
    scripts.push(`tl.fromTo("#card", { opacity: 0, scale: 0.85, rotation: ${num % 2 ? -3 : 3} }, { opacity: 1, scale: 1, rotation: ${num % 2 ? -1.5 : 1.5}, duration: 0.38, ease: "back.out(1.6)" }, ${pAt});`);
  }

  if (b.serifAccent) {
    const sAt = r2(Math.max(0.2, resolveTime(b.serifAtWord ?? b.serifAt, start, start + 0.6) - start));
    items.push(`<div id="serif" data-layout-allow-overflow>${esc(b.serifAccent)}</div>`);
    fadeOutIds.push("#serif");
    scripts.push(`tl.fromTo("#serif", { opacity: 0, y: 45 }, { opacity: 1, y: 0, duration: 0.35, ease: "power3.out" }, ${sAt});`);
  }

  const chips = b.chips || (b.chip ? [{ text: b.chip, at: b.chipAt, atWord: b.chipAtWord, dark: b.chipDark }] : []);
  if (chips.length) {
    const cTop = hasPhoto ? (b.line ? 675 : 555) : (b.line ? 405 : 330);
    const chipHtml = chips.map((c, ci) => `<span id="c${ci}" class="chip${c.dark ? " dark" : ""}">${esc(c.text)}</span>`).join("");
    items.push(`<div id="chips" style="top:${cTop}px">${chipHtml}</div>`);
    fadeOutIds.push("#chips");
    chips.forEach((c, ci) => {
      const cAtAbs = resolveTime(c.atWord ?? c.at, start, start + 0.6 + ci * 0.8);
      const cAt = r2(Math.max(0.1, cAtAbs - start));
      addSfx("assets/sfx/pop.mp3", cAtAbs, 0.5, 0.45, 4);
      scripts.push(`tl.fromTo("#c${ci}", { opacity: 0, scale: 0.4, rotation: ${ci % 2 ? 8 : -8} }, { opacity: 1, scale: 1, rotation: ${ci % 2 ? 2 : -2}, duration: 0.36, ease: "back.out(1.8)" }, ${cAt});`);
    });
  }

  if (b.subline) {
    const subAt = r2(Math.max(0.2, resolveTime(b.sublineAtWord ?? b.sublineAt, start, start + 1.2) - start));
    const subTop = hasPhoto ? 645 : 535;
    items.push(`<div id="l2" style="top:${subTop}px">${esc(b.subline)}</div>`);
    fadeOutIds.push("#l2");
    scripts.push(`tl.fromTo("#l2", { opacity: 0, y: 25 }, { opacity: 1, y: 0, duration: 0.28, ease: "power3.out" }, ${subAt});`);
  }

  if (b.burst) {
    const burstAtAbs = resolveTime(b.burstAtWord ?? b.burstAt, start, start + 0.8);
    const burstAt = r2(Math.max(0.1, burstAtAbs - start));
    addSfx("assets/sfx/sparkle.mp3", burstAtAbs, 0.9, 0.26, 5);
    items.push(`<div id="pxs" data-layout-ignore><div class="px"></div><div class="px k"></div><div class="px"></div><div class="px"></div><div class="px k"></div><div class="px"></div><div class="px"></div><div class="px k"></div></div>`);
    scripts.push(`const v = [[-360,-70],[-240,100],[280,-90],[360,80],[180,130],[-140,-120],[140,-130],[-400,40]];
      document.querySelectorAll("#pxs .px").forEach((el, i) => {
        tl.fromTo(el, { opacity: 0, x: 0, y: 0, scale: 0.2, rotation: 0 }, { opacity: 1, x: v[i][0], y: v[i][1], scale: 1, rotation: (i % 2 ? 45 : -30), duration: 0.45, ease: "power3.out" }, ${burstAt} + i * 0.015);
        tl.to(el, { opacity: 0, scale: 0.4, duration: 0.25, ease: "power2.in" }, ${r2(burstAt + 0.55)} + i * 0.01);
      });`);
  }

  if (b.igHandle) {
    const igAt = r2(Math.max(0.2, resolveTime(b.igAtWord ?? b.igAt, start, start + 1.5) - start));
    items.push(`<div id="igrow"><div id="ig"><div class="lens"></div><div class="dot"></div></div><span id="handle">${esc(b.igHandle)}</span></div>`);
    scripts.push(`tl.fromTo("#ig", { opacity: 0, scale: 0.3, rotation: -25 }, { opacity: 1, scale: 1, rotation: 0, duration: 0.36, ease: "back.out(2)" }, ${igAt});`);
    scripts.push(`tl.fromTo("#handle", { opacity: 0, scale: 0.4, rotation: 10 }, { opacity: 1, scale: 1, rotation: -2, duration: 0.38, ease: "back.out(1.8)" }, ${r2(igAt + 0.25)});`);
  }

  const cardTop = b.line ? 410 : 295;
  const cardH = b.line ? 255 : 245;
  const frontHtml = `<template>
  <style>
    #root { position: absolute; inset: 0; }
    #l1 {
      position: absolute; left: 60px; right: 60px; top: 300px; text-align: center;
      font-family: "Inter", sans-serif; font-weight: 300; font-size: 62px; line-height: 1.15;
      letter-spacing: -0.03em; color: #111111; opacity: 0;
    }
    #card {
      position: absolute; left: 260px; top: ${cardTop}px; width: 560px; height: ${cardH}px;
      border-radius: 18px; border: 5px solid #111111; overflow: hidden; background: #111111; opacity: 0;
    }
    #card img { width: 100%; height: 100%; object-fit: cover; display: block; }
    #serif {
      position: absolute; left: 0; top: 410px; width: 100%; text-align: center;
      font-family: "Playfair Display", serif; font-style: italic; font-weight: 600; font-size: 135px; line-height: 1;
      letter-spacing: -0.02em; color: #111111; opacity: 0;
    }
    #chips {
      position: absolute; left: 60px; right: 60px;
      display: flex; flex-wrap: wrap; justify-content: center; gap: 16px;
    }
    .chip {
      display: inline-block; background: #c6f432; color: #111111; padding: 8px 30px 14px;
      font-family: "Inter", sans-serif; font-weight: 800; font-size: ${chips.length > 2 ? 50 : 64}px; line-height: 1;
      letter-spacing: -0.04em; opacity: 0;
    }
    .chip.dark { background: #111111; color: #c6f432; }
    #l2 {
      position: absolute; left: 60px; right: 60px; text-align: center;
      font-family: "Inter", sans-serif; font-weight: 600; font-size: 48px; line-height: 1.15;
      letter-spacing: -0.03em; color: #111111; opacity: 0;
    }
    #igrow {
      position: absolute; left: 0; top: 615px; width: 100%;
      display: flex; justify-content: center; align-items: center; gap: 20px;
    }
    #ig { width: 84px; height: 84px; border: 8px solid #111111; border-radius: 24px; position: relative; background: #ffffff; opacity: 0; }
    #ig .lens { position: absolute; left: 50%; top: 50%; width: 36px; height: 36px; margin: -18px 0 0 -18px; border: 8px solid #111111; border-radius: 50%; }
    #ig .dot { position: absolute; right: 11px; top: 11px; width: 10px; height: 10px; background: #111111; border-radius: 50%; }
    #handle {
      display: inline-block; background: #111111; color: #c6f432; padding: 8px 28px 14px;
      font-family: "Inter", sans-serif; font-weight: 800; font-size: 56px; line-height: 1;
      letter-spacing: -0.04em; opacity: 0;
    }
    .px { position: absolute; width: 28px; height: 28px; background: #c6f432; opacity: 0; left: 540px; top: 430px; }
    .px.k { background: #111111; width: 14px; height: 14px; }
  </style>
  <div id="root" data-composition-id="${frontId}" data-width="1080" data-height="1920">
    ${items.join("\n    ")}
  </div>
  <script>
    (function () {
      const tl = gsap.timeline({ paused: true });
      ${scripts.join("\n      ")}
      ${isLast || !fadeOutIds.length ? "" : `tl.to(${JSON.stringify(fadeOutIds)}, { opacity: 0, y: -40, duration: 0.18, ease: "power2.in" }, ${exitAt});`}
      window.__timelines["${frontId}"] = tl;
    })();
  </script>
</template>`;
  fs.writeFileSync(path.join(compDir, `${frontId}.html`), frontHtml + "\n", "utf8");
  frontHosts.push(`<div id="${frontId}" class="front" data-composition-id="${frontId}" data-composition-src="compositions/${frontId}.html" data-start="${start}" data-duration="${dur}" data-track-index="2" data-track-kind="graphics" data-width="1080" data-height="1920"></div>`);
});

const segDurTotal = segments.length ? r2(segments.reduce((acc, s) => acc + s.dur, 0)) : 0;
const footageDur = segments.length ? segDurTotal : Number(spec.footageDuration || prep.duration || 15);
const totalDur = r2(footageDur + 1.68);
const hasBgm = fs.existsSync(path.join(projDir, "assets", "music", "bgm.mp3"));
const bgmDur = Number(spec.bgmDuration || Math.min(totalDur, footageDur));
const isKeepOriginal = prep.bgMode === "keep-original";
const personSrc = isKeepOriginal ? "assets/person.mp4" : "assets/person.webm";
const personClipsHtml = segments.length
  ? segments.map((s, i) => `<video id="person-${i + 1}" class="clip person-clip" data-start="${s.tlStart}" data-duration="${s.dur}" data-media-start="${s.in}" data-track-index="0" src="${personSrc}" muted playsinline data-layout-allow-occlusion></video>`).join("\n        ")
  : `<video id="person" class="clip" data-start="0" data-duration="${r2(footageDur)}" data-track-index="0" src="${personSrc}" muted playsinline data-layout-allow-occlusion></video>`;
const voClipsHtml = segments.length
  ? segments.map((s, i) => `<audio id="vo-${i + 1}" class="clip" data-start="${s.tlStart}" data-duration="${s.dur}" data-media-start="${s.in}" data-track-index="3" src="assets/voice.m4a" data-volume="1"></audio>`).join("\n      ")
  : `<audio id="vo" class="clip" data-start="0" data-duration="${r2(footageDur)}" data-track-index="3" src="assets/voice.m4a" data-volume="1"></audio>`;

const punchLines = punchIns.map(
  (p) => `      tl.to("#cam", { scale: ${p.scale}, duration: 0.32, ease: "power3.inOut" }, ${r2(p.at)});\n      tl.to("#cam", { scale: 1.0, duration: 0.35, ease: "power3.inOut" }, ${r2(p.backAt)});`
).join("\n");

const indexHtml = `<!doctype html>
<html lang="id" data-resolution="portrait">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=1080, height=1920" />
    <script src="https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js"></script>
    <style>
      :root { --ground: #f5f5f2; --ink: #111111; --grey: #9a9a96; --lime: #c6f432; }
      * { margin: 0; padding: 0; box-sizing: border-box; }
      html, body { width: 1080px; height: 1920px; overflow: hidden; background: var(--ground); }
      #root { position: relative; width: 100%; height: 100%; overflow: hidden; }
      #bg { position: absolute; inset: 0; z-index: 0; background: radial-gradient(120% 60% at 50% 38%, #ffffff 0%, #f6f6f3 55%, #ecece8 100%); }
      #floor { position: absolute; left: 0; right: 0; bottom: 0; height: 520px; z-index: 0; background: linear-gradient(180deg, rgba(0,0,0,0) 0%, rgba(0,0,0,0.035) 100%); }
      #cam { position: absolute; inset: 0; z-index: 2; }
      #person, .person-clip { position: absolute; left: 0; top: 0; width: 1080px; height: 1920px; object-fit: contain; }
      .back { z-index: 1; }
      .front { z-index: 3; }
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
      ${backHosts.join("\n      ")}
      ${frontHosts.join("\n      ")}
      ${voClipsHtml}
      ${sfxClips.join("\n      ")}
      ${hasBgm ? `<audio id="bgm" class="clip" data-start="0" data-duration="${r2(bgmDur)}" data-track-index="6" src="assets/music/bgm.mp3" data-volume="0.14"></audio>` : ""}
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
console.log(`OK -> Generated ${beats.length * 2} scenes + index.html in projects/${slug}/`);
