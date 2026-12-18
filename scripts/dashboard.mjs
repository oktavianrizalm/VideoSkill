#!/usr/bin/env node
/**
 * VideoSkill Local Dashboard (0 API Key, 0 External Dependencies)
 * Control Panel lokal untuk menyiapkan proyek bahan/<nama-project>,
 * upload drag-and-drop, jalankan transkrip + hapus latar lokal,
 * koreksi typo transkrip, salin prompt AI, dan putar hasil render.
 *
 * Jalankan:
 *   node scripts/dashboard.mjs
 * Buka di browser:
 *   http://localhost:3456
 */

import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const BAHAN_DIR = path.join(ROOT, "bahan");
const TEMPLATE_DIR = path.join(BAHAN_DIR, "_template");
const WORK_DIR = path.join(ROOT, "work");
const OUTPUT_DIR = path.join(ROOT, "output");
const PROJECTS_DIR = path.join(ROOT, "projects");

const PORT = Number(process.env.PORT || 3456);
const HOST = "127.0.0.1";
const VALID_SLOTS = new Set(["video", "foto", "musik", "referensi"]);
const VALID_LANGS = new Set(["id", "en", "auto"]);
const VALID_MODELS = new Set(["resnet50", "mobilenetv3"]);
const VALID_WHISPERS = new Set(["turbo", "small", "base"]);
const VALID_MODES = new Set(["full", "transcribe", "matte"]);
const VALID_BG_MODES = new Set(["remove-all", "keep-lower", "keep-original", "waist-up"]);
const ALLOWED_HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
const ALLOWED_ORIGINS = new Set([`http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`]);

function isSafeLocalRequest(req) {
  const host = String(req.headers.host || "").toLowerCase();
  if (host && !ALLOWED_HOSTS.has(host)) return false;
  if (req.method !== "GET" && req.method !== "HEAD") {
    const origin = String(req.headers.origin || "").toLowerCase();
    if (origin && !ALLOWED_ORIGINS.has(origin)) return false;
  }
  return true;
}

let currentJob = null;

function slugify(name) {
  return String(name || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function isValidSlug(slug) {
  return /^[a-z0-9-]+$/.test(slug) && slug !== "_template";
}

function safeFilename(raw) {
  const base = path.basename(String(raw || "file")).replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").trim();
  return base || "upload.bin";
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

async function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) throw new Error("Payload terlalu besar");
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? JSON.parse(text) : {};
}

async function exists(p) {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

async function listSlotFiles(dir, slot = "") {
  if (!(await exists(dir))) return [];
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  const files = [];
  for (const e of entries) {
    if (!e.isFile() || e.name === ".gitkeep" || e.name.startsWith(".")) continue;
    if (slot === "referensi" && e.name === "links.txt") continue;
    const st = await fsp.stat(path.join(dir, e.name));
    files.push({ name: e.name, size: st.size, mtime: st.mtimeMs });
  }
  return files.sort((a, b) => a.name.localeCompare(b.name));
}

function normalizeRefUrl(raw) {
  let u = String(raw || "").trim();
  if (!u) return "";
  if (!/^https?:\/\//i.test(u)) u = "https://" + u;
  let parsed;
  try {
    parsed = new URL(u);
  } catch {
    return "";
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
  return parsed.toString();
}

async function readRefLinks(slug) {
  const p = path.join(BAHAN_DIR, slug, "referensi", "links.txt");
  if (!(await exists(p))) return [];
  const raw = await fsp.readFile(p, "utf8");
  return raw
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => /^https?:\/\//i.test(s));
}

async function writeRefLinks(slug, links) {
  const refDir = path.join(BAHAN_DIR, slug, "referensi");
  const p = path.join(refDir, "links.txt");
  await fsp.mkdir(refDir, { recursive: true });
  if (links.length === 0) {
    if (await exists(p)) await fsp.unlink(p);
  } else {
    await fsp.writeFile(p, links.join("\n") + "\n", "utf8");
  }
  // Sinkronkan juga ke baris Link Instagram / Reels Referensi di brief.md jika ada
  const briefPath = path.join(BAHAN_DIR, slug, "brief.md");
  if (await exists(briefPath)) {
    const brief = await fsp.readFile(briefPath, "utf8");
    const replacement =
      links.length > 0
        ? `- **Link Instagram / Reels Referensi:** ${links.join(", ")}`
        : `- **Link Instagram / Reels Referensi:** (tempel URL jika ada, atau taruh file \`.mp4\` di folder \`referensi/\`)`;
    const updated = brief.replace(
      /^- \*\*Link Instagram \/ Reels Referensi:\*\*.*$/m,
      replacement
    );
    if (updated !== brief) {
      await fsp.writeFile(briefPath, updated, "utf8");
    }
  }
}

async function getProjectSummary(slug) {
  const dir = path.join(BAHAN_DIR, slug);
  const [video, foto, musik, referensi, refLinks] = await Promise.all([
    listSlotFiles(path.join(dir, "video"), "video"),
    listSlotFiles(path.join(dir, "foto"), "foto"),
    listSlotFiles(path.join(dir, "musik"), "musik"),
    listSlotFiles(path.join(dir, "referensi"), "referensi"),
    readRefLinks(slug),
  ]);
  const briefPath = path.join(dir, "brief.md");
  const transcriptPath = path.join(WORK_DIR, `${slug}_transcript.txt`);
  const alphaPath = path.join(WORK_DIR, `${slug}_alpha.mov`);
  const matteCheckPath = path.join(WORK_DIR, `${slug}_matte_check.jpg`);
  const hfDir = path.join(PROJECTS_DIR, slug);

  const [hasBrief, hasTranscript, hasAlpha, hasMatteCheck, hasHfProject] = await Promise.all([
    exists(briefPath),
    exists(transcriptPath),
    exists(alphaPath),
    exists(matteCheckPath),
    exists(hfDir),
  ]);

  return {
    slug,
    relDir: `bahan/${slug}`,
    files: { video, foto, musik, referensi },
    refLinks,
    status: {
      hasVideo: video.length > 0,
      hasBrief,
      hasTranscript,
      hasAlpha,
      hasMatteCheck,
      hasHfProject,
    },
  };
}

async function listProjects() {
  await fsp.mkdir(BAHAN_DIR, { recursive: true });
  const entries = await fsp.readdir(BAHAN_DIR, { withFileTypes: true });
  const slugs = entries
    .filter((e) => e.isDirectory() && isValidSlug(e.name))
    .map((e) => e.name)
    .sort();
  return Promise.all(slugs.map(getProjectSummary));
}

async function listOutputs() {
  if (!(await exists(OUTPUT_DIR))) return [];
  const entries = await fsp.readdir(OUTPUT_DIR, { withFileTypes: true });
  const out = [];
  for (const e of entries) {
    if (!e.isFile() || !e.name.toLowerCase().endsWith(".mp4")) continue;
    const st = await fsp.stat(path.join(OUTPUT_DIR, e.name));
    out.push({ name: e.name, size: st.size, mtime: st.mtimeMs });
  }
  return out.sort((a, b) => b.mtime - a.mtime);
}

async function copyDirRecursive(src, dest) {
  await fsp.mkdir(dest, { recursive: true });
  const entries = await fsp.readdir(src, { withFileTypes: true });
  for (const e of entries) {
    const s = path.join(src, e.name);
    const d = path.join(dest, e.name);
    if (e.isDirectory()) {
      await copyDirRecursive(s, d);
    } else {
      await fsp.copyFile(s, d);
    }
  }
}

function streamFile(req, res, filePath, contentType) {
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    const range = req.headers.range;
    if (range) {
      const m = /bytes=(\d*)-(\d*)/.exec(range);
      const start = m && m[1] ? parseInt(m[1], 10) : 0;
      const end = m && m[2] ? parseInt(m[2], 10) : stat.size - 1;
      if (start >= stat.size || end >= stat.size || start > end) {
        res.writeHead(416, { "Content-Range": `bytes */${stat.size}` });
        res.end();
        return;
      }
      res.writeHead(206, {
        "Content-Range": `bytes ${start}-${end}/${stat.size}`,
        "Accept-Ranges": "bytes",
        "Content-Length": end - start + 1,
        "Content-Type": contentType,
      });
      fs.createReadStream(filePath, { start, end }).pipe(res);
    } else {
      res.writeHead(200, {
        "Content-Length": stat.size,
        "Accept-Ranges": "bytes",
        "Content-Type": contentType,
        "Cache-Control": "no-store",
      });
      fs.createReadStream(filePath).pipe(res);
    }
  });
}

function startPrepJob({ slug, mode, language, model, whisperModel, bgMode, keepBelow }) {
  if (currentJob && currentJob.status === "running") {
    throw new Error("Masih ada proses lain yang berjalan. Tunggu selesai atau klik Stop.");
  }
  const safeMode = VALID_MODES.has(mode) ? mode : "full";
  const safeLang = VALID_LANGS.has(language) ? language : "id";
  const safeModel = VALID_MODELS.has(model) ? model : "resnet50";
  const safeWhisper = VALID_WHISPERS.has(whisperModel) ? whisperModel : "turbo";
  const safeBgMode = VALID_BG_MODES.has(bgMode) ? bgMode : "";
  const kbNum = Number(keepBelow);
  const safeKeepBelow = Number.isFinite(kbNum) && kbNum > 5 && kbNum < 98 ? String(kbNum) : "";
  const isWin = process.platform === "win32";
  const relDir = path.join("bahan", slug);
  let cmd, args;

  if (isWin) {
    cmd = "powershell";
    args = [
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      path.join(ROOT, "scripts", "prep-project.ps1"),
      relDir,
      "-Language",
      safeLang,
      "-Model",
      safeModel,
      "-WhisperModel",
      safeWhisper,
    ];
    if (safeBgMode) args.push("-BgMode", safeBgMode);
    if (safeBgMode === "keep-lower" && safeKeepBelow) args.push("-KeepBelow", safeKeepBelow);
    if (safeMode === "transcribe") args.push("-SkipMatte");
    if (safeMode === "matte") args.push("-SkipTranscribe");
  } else {
    cmd = "bash";
    args = [
      path.join(ROOT, "scripts", "prep-project.sh"),
      relDir,
      "--language",
      safeLang,
      "--model",
      safeModel,
      "--whisper",
      safeWhisper,
    ];
    if (safeBgMode) args.push("--bg-mode", safeBgMode);
    if (safeBgMode === "keep-lower" && safeKeepBelow) args.push("--keep-below", safeKeepBelow);
    if (safeMode === "transcribe") args.push("--skip-matte");
    if (safeMode === "matte") args.push("--skip-transcribe");
  }

  const job = {
    id: Date.now().toString(36),
    slug,
    mode,
    status: "running",
    startedAt: new Date().toISOString(),
    endedAt: null,
    exitCode: null,
    logs: [`$ ${cmd} ${args.join(" ")}\n`],
    proc: null,
  };

  const child = spawn(cmd, args, { cwd: ROOT, windowsHide: true });
  job.proc = child;
  const pushLog = (chunk) => {
    const text = chunk.toString("utf8");
    job.logs.push(text);
    if (job.logs.length > 400) job.logs.splice(0, job.logs.length - 400);
  };
  child.stdout.on("data", pushLog);
  child.stderr.on("data", pushLog);
  child.on("close", (code) => {
    job.exitCode = code;
    job.status = code === 0 ? "done" : "error";
    job.endedAt = new Date().toISOString();
    job.proc = null;
  });
  child.on("error", (err) => {
    job.logs.push(`\nERROR: ${err.message}\n`);
    job.status = "error";
    job.endedAt = new Date().toISOString();
    job.proc = null;
  });

  currentJob = job;
  return serializeJob(job);
}

function startRenderJob(slug) {
  if (currentJob && currentJob.status === "running") {
    throw new Error("Masih ada proses lain yang berjalan. Tunggu selesai atau klik Stop.");
  }
  const isWin = process.platform === "win32";
  const outName = `${slug}_v1`;
  let cmd, args, cwd = ROOT;

  if (isWin) {
    cmd = "powershell";
    args = [
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      path.join(ROOT, "scripts", "render.ps1"),
      "-Project",
      slug,
      "-Name",
      outName,
    ];
  } else {
    const home = process.env.HOME || "";
    const cli = [
      path.join(home, ".claude", "skills", "hyperframes", "scripts", "plugin-cli.mjs"),
      path.join(home, ".gemini", "config", "skills", "hyperframes", "scripts", "plugin-cli.mjs"),
    ].find((p) => fs.existsSync(p));
    if (!cli) throw new Error("HyperFrames CLI tidak ditemukan.");
    cmd = process.execPath;
    args = [cli, "render", "--fps", "30", "--output", path.join(OUTPUT_DIR, `${outName}.mp4`)];
    cwd = path.join(PROJECTS_DIR, slug);
  }

  const job = {
    id: Date.now().toString(36),
    slug,
    mode: "render",
    status: "running",
    startedAt: new Date().toISOString(),
    endedAt: null,
    exitCode: null,
    logs: [`$ ${cmd} ${args.join(" ")}\n`],
    proc: null,
  };

  const child = spawn(cmd, args, { cwd, windowsHide: true });
  job.proc = child;
  const pushLog = (chunk) => {
    const text = chunk.toString("utf8");
    job.logs.push(text);
    if (job.logs.length > 400) job.logs.splice(0, job.logs.length - 400);
  };
  child.stdout.on("data", pushLog);
  child.stderr.on("data", pushLog);
  child.on("close", (code) => {
    job.exitCode = code;
    job.status = code === 0 ? "done" : "error";
    job.endedAt = new Date().toISOString();
    job.proc = null;
  });
  child.on("error", (err) => {
    job.logs.push(`\nERROR: ${err.message}\n`);
    job.status = "error";
    job.endedAt = new Date().toISOString();
    job.proc = null;
  });

  currentJob = job;
  return serializeJob(job);
}

async function listEditableHfFiles(slug) {
  const hfDir = path.join(PROJECTS_DIR, slug);
  if (!(await exists(hfDir))) return [];
  const files = [];
  for (const base of ["beats.json", "SPEC.md", "index.html"]) {
    if (await exists(path.join(hfDir, base))) files.push(base);
  }
  const compDir = path.join(hfDir, "compositions");
  if (await exists(compDir)) {
    const entries = await fsp.readdir(compDir, { withFileTypes: true });
    for (const e of entries) {
      if (e.isFile() && /\.(html|css|js)$/i.test(e.name)) {
        files.push(`compositions/${e.name}`);
      }
    }
  }
  return files;
}

function safeHfFilePath(slug, relName) {
  const hfDir = path.resolve(PROJECTS_DIR, slug);
  const cleanRel = String(relName || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!cleanRel || !/\.(json|md|html|css|js)$/i.test(cleanRel)) {
    throw new Error("Tipe file tidak diizinkan untuk diedit.");
  }
  const target = path.resolve(hfDir, cleanRel);
  const rel = path.relative(hfDir, target);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error("Path file tidak valid.");
  }
  return target;
}

function serializeJob(job) {
  if (!job) return null;
  return {
    id: job.id,
    slug: job.slug,
    mode: job.mode,
    status: job.status,
    startedAt: job.startedAt,
    endedAt: job.endedAt,
    exitCode: job.exitCode,
    log: job.logs.join(""),
  };
}

const HTML = /* html */ `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>VideoSkill Studio — Control Panel Lokal</title>
<style>
  :root {
    --bg: #F5F5F2;
    --surface: #FFFFFF;
    --surface-soft: #EFEFEA;
    --ink: #141413;
    --muted: #666660;
    --line: #E0E0D8;
    --accent: #B8FF3B;
    --accent-ink: #111805;
    --ok: #15803D;
    --warn: #B45309;
    --err: #B91C1C;
    --radius: 14px;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif;
    background: var(--bg);
    color: var(--ink);
    min-height: 100vh;
    display: grid;
    grid-template-columns: 290px 1fr;
  }
  aside {
    background: var(--surface);
    border-right: 1px solid var(--line);
    padding: 20px 16px;
    display: flex;
    flex-direction: column;
    gap: 16px;
    height: 100vh;
    position: sticky;
    top: 0;
    overflow-y: auto;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .brand-dot {
    width: 14px;
    height: 14px;
    border-radius: 4px;
    background: var(--accent);
    border: 1.5px solid var(--ink);
  }
  .brand h1 {
    font-size: 16px;
    margin: 0;
    letter-spacing: -0.02em;
  }
  .brand small {
    display: block;
    color: var(--muted);
    font-size: 11px;
    font-weight: 500;
  }
  .new-form {
    display: flex;
    gap: 6px;
  }
  .new-form input {
    flex: 1;
    min-width: 0;
    padding: 9px 11px;
    border: 1px solid var(--line);
    border-radius: 10px;
    font-size: 13px;
    background: var(--bg);
  }
  button {
    cursor: pointer;
    border: 1px solid var(--ink);
    background: var(--ink);
    color: #fff;
    padding: 8px 13px;
    border-radius: 10px;
    font-size: 13px;
    font-weight: 600;
    transition: transform .08s ease, opacity .15s ease;
  }
  button:hover { opacity: 0.9; }
  button:active { transform: scale(0.98); }
  button:disabled { opacity: 0.45; cursor: not-allowed; }
  button.accent {
    background: var(--accent);
    color: var(--accent-ink);
    border-color: var(--ink);
  }
  button.ghost {
    background: transparent;
    color: var(--ink);
    border-color: var(--line);
  }
  button.danger {
    background: #FEE2E2;
    color: var(--err);
    border-color: #FCA5A5;
  }
  .section-label {
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--muted);
    font-weight: 700;
    margin: 4px 0 0;
  }
  .proj-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .proj-item {
    text-align: left;
    background: var(--bg);
    border: 1px solid transparent;
    border-radius: 11px;
    padding: 10px 12px;
    color: var(--ink);
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .proj-item.active {
    background: var(--ink);
    color: #fff;
  }
  .proj-item .name { font-weight: 700; font-size: 13.5px; }
  .pills { display: flex; flex-wrap: wrap; gap: 4px; }
  .pill {
    font-size: 10px;
    padding: 2px 6px;
    border-radius: 999px;
    background: var(--surface-soft);
    color: var(--muted);
    font-weight: 600;
  }
  .pill.ok { background: #DCFCE7; color: var(--ok); }
  .proj-item.active .pill { background: rgba(255,255,255,0.14); color: #ddd; }
  .proj-item.active .pill.ok { background: var(--accent); color: var(--accent-ink); }

  main {
    padding: 26px 32px 60px;
    max-width: 1120px;
    width: 100%;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: 20px;
  }
  .card {
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 20px 22px;
  }
  .card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 14px;
    flex-wrap: wrap;
  }
  .step-tag {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 15px;
    font-weight: 700;
    margin: 0;
  }
  .step-num {
    width: 24px;
    height: 24px;
    border-radius: 7px;
    background: var(--accent);
    border: 1.5px solid var(--ink);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 12px;
    font-weight: 800;
  }
  .muted { color: var(--muted); font-size: 13px; }
  .drop-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
    gap: 12px;
    margin-bottom: 16px;
  }
  .dropzone {
    border: 1.5px dashed #C7C7BC;
    border-radius: 12px;
    padding: 14px;
    background: var(--bg);
    transition: border-color .15s, background .15s;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .dropzone.dragover {
    border-color: var(--ink);
    background: #F0FAD9;
  }
  .dropzone h4 { margin: 0; font-size: 13px; display: flex; justify-content: space-between; align-items: center; }
  .dropzone .hint { font-size: 11.5px; color: var(--muted); }
  .dropzone input[type=file] { display: none; }
  .file-list { display: flex; flex-direction: column; gap: 5px; margin-top: 4px; }
  .file-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: 8px;
    padding: 5px 8px;
    font-size: 12px;
  }
  .file-row span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .file-row button {
    padding: 2px 7px;
    font-size: 11px;
    border-radius: 6px;
  }
  .ref-link-form {
    display: flex;
    gap: 5px;
    margin-top: 2px;
  }
  .ref-link-form input {
    flex: 1;
    min-width: 0;
    padding: 6px 8px;
    border: 1px solid var(--line);
    border-radius: 8px;
    background: var(--surface);
    font-size: 12px;
    color: var(--ink);
  }
  .ref-link-form button {
    padding: 6px 9px;
    font-size: 11.5px;
    border-radius: 8px;
    white-space: nowrap;
  }
  .file-row a {
    color: var(--ink);
    text-decoration: underline;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 11.5px;
  }
  .pref-box {
    background: var(--bg);
    border: 1px solid var(--line);
    border-radius: 12px;
    padding: 14px 16px;
    margin-bottom: 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .pref-grid {
    display: grid;
    grid-template-columns: 1.2fr 0.55fr 1.25fr auto;
    gap: 10px;
    align-items: end;
  }
  .basic-grid-top {
    display: grid;
    grid-template-columns: 1.4fr 0.85fr 0.75fr 1fr;
    gap: 10px;
    align-items: end;
  }
  .basic-grid-bottom {
    display: grid;
    grid-template-columns: 1fr 1.3fr;
    gap: 10px;
    align-items: end;
  }
  .pref-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 12px;
    color: var(--muted);
    font-weight: 600;
  }
  .pref-field select, .pref-field input {
    width: 100%;
    padding: 8px 10px;
    border: 1px solid var(--line);
    border-radius: 9px;
    background: var(--surface);
    font-size: 13px;
    color: var(--ink);
  }
  @media (max-width: 900px) {
    .pref-grid, .basic-grid-top, .basic-grid-bottom { grid-template-columns: 1fr; }
  }
  .editor-panel {
    margin-top: 14px;
    border: 1px solid var(--line);
    border-radius: 12px;
    padding: 16px;
    background: var(--bg);
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .tab-bar { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  .tab-btn {
    background: var(--surface);
    color: var(--ink);
    border: 1px solid var(--line);
    padding: 6px 12px;
    border-radius: 8px;
    font-size: 12.5px;
    font-weight: 600;
  }
  .tab-btn.active { background: var(--ink); color: #fff; border-color: var(--ink); }
  .beat-list { display: flex; flex-direction: column; gap: 8px; max-height: 420px; overflow-y: auto; }
  .beat-row {
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: 10px;
    padding: 10px 12px;
    display: grid;
    grid-template-columns: 0.7fr 1.2fr 1.2fr 0.6fr 0.6fr 0.9fr auto;
    gap: 8px;
    align-items: end;
  }
  @media (max-width: 980px) {
    .beat-row { grid-template-columns: 1fr 1fr; }
  }
  textarea {
    width: 100%;
    min-height: 210px;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 12.5px;
    line-height: 1.5;
    padding: 12px;
    border: 1px solid var(--line);
    border-radius: 10px;
    background: #FAFAF8;
    color: var(--ink);
    resize: vertical;
  }
  .controls-row {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    align-items: center;
  }
  select, input.text {
    padding: 8px 10px;
    border: 1px solid var(--line);
    border-radius: 9px;
    background: var(--bg);
    font-size: 13px;
  }
  pre.terminal {
    background: #141413;
    color: #E5E7EB;
    padding: 14px;
    border-radius: 11px;
    font-size: 12px;
    line-height: 1.45;
    max-height: 240px;
    overflow: auto;
    white-space: pre-wrap;
    word-break: break-word;
    margin: 12px 0 0;
  }
  .two-col {
    display: grid;
    grid-template-columns: 1.2fr 0.8fr;
    gap: 16px;
    margin-top: 14px;
  }
  .matte-preview img {
    width: 100%;
    border-radius: 10px;
    border: 1px solid var(--line);
    display: block;
  }
  .prompt-box {
    background: #141413;
    color: var(--accent);
    padding: 14px 16px;
    border-radius: 11px;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 14px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
  }
  .output-grid {
    display: grid;
    grid-template-columns: 260px 1fr;
    gap: 16px;
    align-items: start;
  }
  .output-list { display: flex; flex-direction: column; gap: 6px; }
  .output-btn {
    text-align: left;
    background: var(--bg);
    color: var(--ink);
    border: 1px solid var(--line);
    padding: 9px 11px;
    border-radius: 10px;
    font-size: 12.5px;
    font-weight: 600;
  }
  .output-btn.active { background: var(--ink); color: #fff; border-color: var(--ink); }
  video {
    width: 100%;
    max-height: 520px;
    background: #000;
    border-radius: 12px;
  }
  .toast {
    position: fixed;
    right: 20px;
    bottom: 20px;
    background: var(--ink);
    color: #fff;
    padding: 10px 16px;
    border-radius: 10px;
    font-size: 13px;
    font-weight: 600;
    opacity: 0;
    transform: translateY(10px);
    transition: all .2s ease;
    pointer-events: none;
    z-index: 99;
  }
  .toast.show { opacity: 1; transform: translateY(0); }
  .empty-state {
    text-align: center;
    padding: 64px 20px;
    color: var(--muted);
  }
  @media (max-width: 900px) {
    body { grid-template-columns: 1fr; }
    aside { height: auto; position: static; }
    .two-col, .output-grid { grid-template-columns: 1fr; }
  }
</style>
</head>
<body>
  <aside>
    <div class="brand">
      <div class="brand-dot"></div>
      <div>
        <h1>VideoSkill Studio</h1>
        <small>100% Lokal &bull; 0 API Key</small>
      </div>
    </div>

    <form class="new-form" id="newProjForm">
      <input id="newProjInput" placeholder="Nama proyek baru (mis. promo-mei)" required />
      <button type="submit" class="accent">+ Buat</button>
    </form>

    <div class="section-label">Proyek di bahan/</div>
    <div class="proj-list" id="projList"></div>

    <div style="margin-top:auto; font-size:11.5px; color:var(--muted); border-top:1px solid var(--line); padding-top:12px;">
      Alur kerja:<br/>
      1. Upload bahan & isi brief<br/>
      2. Jalankan Prep Lokal<br/>
      3. Copy prompt ke Antigravity / Claude<br/>
      4. Cek hasil di Output
    </div>
  </aside>

  <main id="main"></main>
  <div class="toast" id="toast"></div>

<script>
const state = {
  projects: [],
  outputs: [],
  selectedSlug: null,
  selectedOutput: null,
  briefText: "",
  transcriptText: "",
  briefAppliedBySlug: {},
  briefSavedBySlug: {},
  editorData: null,
  editorTab: "beats",
  editorFile: "",
  editorFileText: "",
  editorOpen: false,
  job: null,
  pollTimer: null,
};

function toast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove("show"), 2600);
}

function fmtBytes(b) {
  if (b < 1024) return b + " B";
  if (b < 1024 * 1024) return (b / 1024).toFixed(1) + " KB";
  return (b / (1024 * 1024)).toFixed(1) + " MB";
}

function escHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

async function api(url, opts = {}) {
  const r = await fetch(url, opts);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || "Permintaan gagal");
  return data;
}

async function loadAll(keepSelection = true) {
  const [pRes, oRes, jRes] = await Promise.all([
    api("/api/projects"),
    api("/api/outputs"),
    api("/api/jobs/current"),
  ]);
  state.projects = pRes.projects || [];
  state.outputs = oRes.outputs || [];
  state.job = jRes.job || null;

  if (!keepSelection || !state.projects.some(p => p.slug === state.selectedSlug)) {
    state.selectedSlug = state.projects[0]?.slug || null;
  }
  if (!state.selectedOutput && state.outputs.length) {
    state.selectedOutput = state.outputs[0].name;
  }
  renderSidebar();
  if (state.selectedSlug) {
    await loadProjectTexts(state.selectedSlug);
  }
  renderMain();
  if (state.job && state.job.status === "running") startPolling();
}

async function loadProjectTexts(slug) {
  const [b, t] = await Promise.all([
    api(\`/api/projects/\${slug}/brief\`),
    api(\`/api/projects/\${slug}/transcript\`),
  ]);
  state.briefText = b.content || "";
  state.transcriptText = t.content || "";
}

function renderSidebar() {
  const list = document.getElementById("projList");
  if (!state.projects.length) {
    list.innerHTML = '<div class="muted" style="padding:8px 4px;">Belum ada proyek.<br/>Buat proyek baru di atas.</div>';
    return;
  }
  list.innerHTML = state.projects.map(p => {
    const active = p.slug === state.selectedSlug ? "active" : "";
    return \`
      <button class="proj-item \${active}" onclick="selectProject('\${p.slug}')">
        <div class="name">\${p.slug}</div>
        <div class="pills">
          <span class="pill \${p.status.hasVideo ? 'ok' : ''}">Video</span>
          <span class="pill \${p.status.hasTranscript ? 'ok' : ''}">Transkrip</span>
          <span class="pill \${p.status.hasAlpha ? 'ok' : ''}">Matte</span>
        </div>
      </button>
    \`;
  }).join("");
}

window.selectProject = async (slug) => {
  state.selectedSlug = slug;
  renderSidebar();
  await loadProjectTexts(slug);
  renderMain();
};

function renderMain() {
  const main = document.getElementById("main");
  const proj = state.projects.find(p => p.slug === state.selectedSlug);
  const outputCard = renderOutputCard();

  if (!proj) {
    main.innerHTML = \`
      <div class="card empty-state">
        <h2 style="margin-top:0;color:var(--ink);">Selamat datang di VideoSkill Studio</h2>
        <p>Buat proyek baru di panel kiri (misal <code>promo-mei</code>) untuk menyalin template <code>bahan/_template/</code> secara otomatis.</p>
      </div>
      \${outputCard}
    \`;
    return;
  }

  const slots = [
    { key: "video", title: "Video Utama", hint: "Footage orang bicara (.mp4/.mov)", accept: "video/*" },
    { key: "foto", title: "Foto / Logo", hint: "Logo, B-roll, foto produk (.png/.jpg)", accept: "image/*" },
    { key: "musik", title: "Musik Latar", hint: "Opsional (.mp3/.wav/.m4a)", accept: "audio/*" },
    { key: "referensi", title: "Video Referensi", hint: "Tempel link IG/Reels atau upload .mp4", accept: "video/*" },
  ];

  const dropzonesHtml = slots.map(s => {
    const files = proj.files[s.key] || [];
    const links = s.key === "referensi" ? (proj.refLinks || []) : [];
    const linkFormHtml = s.key === "referensi" ? \`
      <form class="ref-link-form" onsubmit="addRefLink(event, '\${proj.slug}')">
        <input type="text" id="refLinkInput" placeholder="https://instagram.com/reel/..." />
        <button type="submit" class="accent">+ Link</button>
      </form>
    \` : "";
    const linksHtml = links.map(url => {
      const shortUrl = url.replace(/^https?:\\/\\/(www\\.)?/i, "");
      return \`
        <div class="file-row">
          <a href="\${escHtml(url)}" target="_blank" rel="noopener noreferrer" title="\${escHtml(url)}">🔗 \${escHtml(shortUrl)}</a>
          <button class="ghost" onclick="deleteRefLink('\${proj.slug}',\${JSON.stringify(url)})">×</button>
        </div>
      \`;
    }).join("");
    const filesHtml = files.map(f => \`
      <div class="file-row">
        <span title="\${escHtml(f.name)}">\${escHtml(f.name)} <small class="muted">(\${fmtBytes(f.size)})</small></span>
        <button class="ghost" onclick="deleteFile('\${proj.slug}','\${s.key}',\${JSON.stringify(f.name)})">×</button>
      </div>
    \`).join("");
    const listHtml = (linksHtml || filesHtml)
      ? linksHtml + filesHtml
      : '<div class="hint">Belum ada file' + (s.key === "referensi" ? ' atau link' : '') + '</div>';
    return \`
      <div class="dropzone" data-slot="\${s.key}"
           ondragover="onDragOver(event)" ondragleave="onDragLeave(event)" ondrop="onDrop(event, '\${proj.slug}', '\${s.key}')">
        <h4>
          <span>\${s.title}</span>
          <button type="button" class="ghost" style="padding:4px 8px;font-size:11.5px;" onclick="this.closest('.dropzone').querySelector('input[type=file]').click()">+ Pilih</button>
        </h4>
        <div class="hint">\${s.hint}</div>
        \${linkFormHtml}
        <input type="file" accept="\${s.accept}" multiple onchange="onPickFiles(event, '\${proj.slug}', '\${s.key}')" />
        <div class="file-list">\${listHtml}</div>
      </div>
    \`;
  }).join("");

  const isRunning = state.job && state.job.status === "running";
  const jobLog = state.job && state.job.slug === proj.slug ? state.job.log : "";
  const promptText = \`Buatkan video dari bahan/\${proj.slug} pakai /studio-reel\`;
  const matteImgUrl = proj.status.hasMatteCheck ? \`/api/projects/\${proj.slug}/matte-check?t=\${Date.now()}\` : "";
  const parsedPref = parseBriefPrefs(state.briefText);
  const parsedBasic = parseBriefBasic(state.briefText);
  const needsAlpha = parsedPref.bgMode !== "keep-original";
  const isBriefApplied = !!state.briefAppliedBySlug[proj.slug];
  const isBriefSaved = !!state.briefSavedBySlug[proj.slug];
  const isStep2Ready = !isRunning && proj.status.hasTranscript && (!needsAlpha || proj.status.hasAlpha);
  const canRunPrep = !isRunning && proj.status.hasVideo && isBriefSaved;

  main.innerHTML = \`
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
      <div>
        <h2 style="margin:0;letter-spacing:-0.02em;">Proyek: \${proj.slug}</h2>
        <div class="muted">Folder lokal: <code>bahan/\${proj.slug}/</code></div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="ghost" onclick="loadAll(true)">Muat Ulang Status</button>
        <button class="danger" \${isRunning ? 'disabled' : ''} onclick="deleteProject('\${proj.slug}')">Hapus Proyek</button>
      </div>
    </div>

    <section class="card">
      <div class="card-head">
        <h3 class="step-tag"><span class="step-num">1</span> Bahan Media & Brief</h3>
        <span class="muted">Drag & drop file ke kotak di bawah</span>
      </div>
      <div class="drop-grid">\${dropzonesHtml}</div>

      <div class="pref-box">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;">
          <strong style="font-size:13px;">Informasi Dasar Video</strong>
          <span class="muted" style="font-size:12px;">Otomatis tersimpan ke bagian Informasi Dasar, Gaya, &amp; CTA di brief.md</span>
        </div>
        <div class="basic-grid-top">
          <label class="pref-field">
            Nama / Topik Video
            <input id="basicTopic" type="text" value="\${escHtml(parsedBasic.topic)}" oninput="markBriefDirty('\${proj.slug}')" placeholder="Contoh: Promo PMB ITPLN Gelombang 2" />
          </label>
          <label class="pref-field">
            Rasio Video
            <select id="basicRatio" onchange="markBriefDirty('\${proj.slug}')">
              <option value="9:16" \${parsedBasic.ratio === '9:16' ? 'selected' : ''}>9:16 (Reels / TikTok / Shorts)</option>
              <option value="16:9" \${parsedBasic.ratio === '16:9' ? 'selected' : ''}>16:9 (YouTube Landscape)</option>
              <option value="1:1" \${parsedBasic.ratio === '1:1' ? 'selected' : ''}>1:1 (Feed Square)</option>
            </select>
          </label>
          <label class="pref-field">
            Bahasa Transkrip
            <select id="basicLang" onchange="markBriefDirty('\${proj.slug}')">
              <option value="id" \${parsedBasic.lang === 'id' ? 'selected' : ''}>Indonesia (id)</option>
              <option value="en" \${parsedBasic.lang === 'en' ? 'selected' : ''}>Inggris (en)</option>
              <option value="auto" \${parsedBasic.lang === 'auto' ? 'selected' : ''}>Otomatis (auto)</option>
            </select>
          </label>
          <label class="pref-field">
            Batas Durasi Maksimal
            <div style="display:flex;gap:6px;align-items:center;">
              <select id="basicMaxDurPreset" onchange="onMaxDurChange(); markBriefDirty('\${proj.slug}')" style="flex:1;min-width:0;">
                <option value="asli" \${parsedBasic.maxDurPreset === 'asli' ? 'selected' : ''}>Asli (tanpa batas)</option>
                <option value="15" \${parsedBasic.maxDurPreset === '15' ? 'selected' : ''}>Maks 15 detik</option>
                <option value="30" \${parsedBasic.maxDurPreset === '30' ? 'selected' : ''}>Maks 30 detik</option>
                <option value="45" \${parsedBasic.maxDurPreset === '45' ? 'selected' : ''}>Maks 45 detik</option>
                <option value="60" \${parsedBasic.maxDurPreset === '60' ? 'selected' : ''}>Maks 60 detik</option>
                <option value="custom" \${parsedBasic.maxDurPreset === 'custom' ? 'selected' : ''}>Custom (detik)</option>
              </select>
              <input id="basicMaxDurCustom" type="number" min="5" max="600" value="\${parsedBasic.maxDurCustom}"
                     oninput="markBriefDirty('\${proj.slug}')"
                     style="width:76px;\${parsedBasic.maxDurPreset === 'custom' ? '' : 'display:none;'}"
                     placeholder="dtk" title="Durasi maksimal dalam detik" />
            </div>
          </label>
        </div>
        <div class="basic-grid-bottom">
          <label class="pref-field">
            Catatan Gaya / Mood (opsional)
            <input id="basicMood" type="text" value="\${escHtml(parsedBasic.mood)}" oninput="markBriefDirty('\${proj.slug}')" placeholder="Contoh: cepat & energik / profesional & tenang" />
          </label>
          <label class="pref-field">
            CTA Penutup — 1,5 detik terakhir (opsional)
            <input id="basicCta" type="text" value="\${escHtml(parsedBasic.cta)}" oninput="markBriefDirty('\${proj.slug}')" placeholder="Contoh: Daftar sekarang di link bio!" />
          </label>
        </div>
      </div>

      <div class="pref-box">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;">
          <strong style="font-size:13px;">Preferensi Latar Belakang &amp; Catatan Tambahan</strong>
          <span class="muted" style="font-size:12px;">Atur agar kursi/sofa tidak ikut terhapus atau pertahankan latar asli</span>
        </div>
        <div class="pref-grid">
          <label class="pref-field">
            Mode Latar Belakang
            <select id="prefBgMode" onchange="onBgModeChange(); markBriefDirty('\${proj.slug}')">
              <option value="remove-all" \${parsedPref.bgMode === 'remove-all' ? 'selected' : ''}>Hapus latar penuh (default — berdiri / setengah badan)</option>
              <option value="keep-lower" \${parsedPref.bgMode === 'keep-lower' ? 'selected' : ''}>Pertahankan kursi/sofa bawah, hapus tembok atas saja</option>
              <option value="keep-original" \${parsedPref.bgMode === 'keep-original' ? 'selected' : ''}>Jangan hapus latar (ruangan &amp; kursi asli utuh)</option>
              <option value="waist-up" \${parsedPref.bgMode === 'waist-up' ? 'selected' : ''}>Hapus latar penuh + crop setengah badan (waist-up)</option>
            </select>
          </label>
          <label class="pref-field" id="prefKeepBelowWrap" style="\${parsedPref.bgMode === 'keep-lower' ? '' : 'opacity:0.45;'}">
            Batas Kursi (%)
            <input id="prefKeepBelow" type="number" min="20" max="90" value="\${parsedPref.keepBelow}" oninput="markBriefDirty('\${proj.slug}')" \${parsedPref.bgMode === 'keep-lower' ? '' : 'disabled'} title="Persentase dari atas frame; di bawah angka ini dipertahankan utuh" />
          </label>
          <label class="pref-field">
            Preferensi Tambahan (opsional)
            <input id="prefExtraNote" type="text" value="\${escHtml(parsedPref.extraNote)}" oninput="markBriefDirty('\${proj.slug}')" placeholder="Mis. jangan hapus sofanya, teks besar di belakang kepala" />
          </label>
          <button type="button" class="accent" onclick="applyAllToBrief('\${proj.slug}')">Terapkan</button>
        </div>
      </div>

      <div class="card-head" style="margin-bottom:8px;">
        <strong style="font-size:13.5px;">brief.md</strong>
        <button id="btnSaveBrief" class="accent" \${isBriefApplied ? '' : 'disabled'} onclick="saveBrief('\${proj.slug}')">Simpan Brief</button>
      </div>
      <textarea id="briefEditor"></textarea>
    </section>

    <section class="card">
      <div class="card-head">
        <h3 class="step-tag"><span class="step-num">2</span> Persiapan Bahan Lokal (Transkrip + Hapus BG)</h3>
        <span class="muted">Jalan 100% di komputer lokal — hemat kuota AI</span>
      </div>
      <div class="controls-row">
        <label class="muted">Bahasa:
          <select id="optLang">
            <option value="id" \${parsedBasic.lang === 'id' ? 'selected' : ''}>Indonesia (id)</option>
            <option value="en" \${parsedBasic.lang === 'en' ? 'selected' : ''}>Inggris (en)</option>
            <option value="auto" \${parsedBasic.lang === 'auto' ? 'selected' : ''}>Otomatis (auto)</option>
          </select>
        </label>
        <label class="muted">Model Hapus BG:
          <select id="optModel">
            <option value="resnet50" selected>resnet50 (Rapi)</option>
            <option value="mobilenetv3">mobilenetv3 (Cepat di CPU)</option>
          </select>
        </label>
        <label class="muted">Whisper:
          <select id="optWhisper">
            <option value="turbo" selected>turbo (Akurat)</option>
            <option value="small">small (Cepat)</option>
          </select>
        </label>
      </div>
      <div class="controls-row" style="margin-top:12px;">
        <button id="btnPrepFull" class="accent" \${canRunPrep ? '' : 'disabled'} onclick="runPrep('\${proj.slug}','full')">▶ Jalankan Prep Lengkap</button>
        <button id="btnPrepTranscribe" class="ghost" \${canRunPrep ? '' : 'disabled'} onclick="runPrep('\${proj.slug}','transcribe')">Transkrip Saja</button>
        <button id="btnPrepMatte" class="ghost" \${canRunPrep ? '' : 'disabled'} onclick="runPrep('\${proj.slug}','matte')">Hapus BG Saja</button>
        \${isRunning ? '<button class="danger" onclick="stopJob()">■ Stop Proses</button>' : ''}
      </div>
      <div id="step2GateHint" class="muted" style="margin-top:8px;color:var(--warn);\${!proj.status.hasVideo || !isBriefSaved ? '' : 'display:none;'}">\${!proj.status.hasVideo ? 'Upload minimal 1 video utama di Langkah 1 dulu.' : 'Klik "Terapkan" lalu "Simpan Brief" di Langkah 1 terlebih dahulu.'}</div>
      \${jobLog ? \`<pre class="terminal" id="jobLog"></pre>\` : ''}

      <div class="two-col">
        <div>
          <div class="card-head" style="margin-bottom:8px;">
            <strong style="font-size:13.5px;">Editor Koreksi Typo Transkrip (<code>work/\${proj.slug}_transcript.txt</code>)</strong>
            <button class="ghost" onclick="saveTranscript('\${proj.slug}')" \${proj.status.hasTranscript ? '' : 'disabled'}>Simpan Transkrip</button>
          </div>
          <textarea id="transcriptEditor" placeholder="Belum ada transkrip. Jalankan Prep Lengkap atau Transkrip Saja."></textarea>
        </div>
        <div class="matte-preview">
          <strong style="font-size:13.5px;display:block;margin-bottom:8px;">Cek Hasil Hapus Latar</strong>
          \${matteImgUrl
            ? \`<img src="\${matteImgUrl}" alt="Cek hasil hapus latar" />\`
            : '<div class="dropzone" style="text-align:center;padding:36px 12px;"><span class="muted">Belum ada preview hapus latar.<br/>Jalankan Prep untuk melihat hasilnya.</span></div>'}
        </div>
      </div>
    </section>

    <section class="card">
      <div class="card-head">
        <h3 class="step-tag"><span class="step-num">3</span> Kirim ke AI Agent (Antigravity / Claude Code)</h3>
        <span class="muted">Cukup tempel 1 baris ini di chat</span>
      </div>
      <div class="prompt-box" style="\${isStep2Ready ? '' : 'opacity:0.55;'}">
        <span id="promptText">\${promptText}</span>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="accent" \${isStep2Ready ? '' : 'disabled'} onclick="copyPrompt()">Salin Prompt untuk AI</button>
          \${proj.status.hasHfProject ? \`<button class="ghost" style="background:#262932;color:#ffffff;border-color:#525866;" onclick="openHfPreview('\${proj.slug}')">▶ Buka Preview Studio</button>\` : ''}
          \${proj.status.hasHfProject ? \`<button class="ghost" style="background:#262932;color:#B8FF3B;border-color:#525866;" onclick="toggleSceneEditor('\${proj.slug}')">\${state.editorOpen ? 'Tutup Editor Studio' : '✎ Edit Scene & Teks'}</button>\` : ''}
          \${proj.status.hasHfProject ? \`<button class="ghost" \${isRunning ? 'disabled' : ''} style="background:#262932;color:#ffffff;border-color:#525866;" onclick="runRender('\${proj.slug}')">🎬 Render Final (MP4)</button>\` : ''}
        </div>
      </div>
      \${!isStep2Ready ? \`<div class="muted" style="margin-top:8px;color:var(--warn);">\${isRunning ? 'Menunggu proses di Langkah 2 selesai...' : 'Selesaikan proses di Langkah 2 (Transkrip &amp; Hapus BG) dulu sebelum menyalin prompt.'}</div>\` : ''}
      \${proj.status.hasHfProject && state.editorOpen ? renderSceneEditorPanel(proj.slug) : ''}
      \${state.job && state.job.slug === proj.slug && state.job.mode === 'render' && jobLog ? \`<pre class="terminal" id="renderLog" style="margin-top:12px;">\${escHtml(jobLog)}</pre>\` : ''}
    </section>

    \${outputCard}
  \`;

  document.getElementById("briefEditor").value = state.briefText;
  document.getElementById("transcriptEditor").value = state.transcriptText;
  const logEl = document.getElementById("jobLog");
  if (logEl) {
    logEl.textContent = jobLog;
    logEl.scrollTop = logEl.scrollHeight;
  }
}

function renderOutputCard() {
  const listHtml = state.outputs.length
    ? state.outputs.map(o => \`
        <button class="output-btn \${o.name === state.selectedOutput ? 'active' : ''}" onclick="selectOutput(\${JSON.stringify(o.name)})">
          \${escHtml(o.name)}<br/><small style="opacity:.75;font-weight:400;">\${fmtBytes(o.size)}</small>
        </button>
      \`).join("")
    : '<div class="muted">Belum ada file MP4 di folder <code>output/</code>.</div>';

  const playerHtml = state.selectedOutput
    ? \`<video controls playsinline src="/api/outputs/\${encodeURIComponent(state.selectedOutput)}"></video>\`
    : '<div class="dropzone" style="text-align:center;padding:40px;"><span class="muted">Pilih video di sebelah kiri untuk memutar.</span></div>';

  return \`
    <section class="card">
      <div class="card-head">
        <h3 class="step-tag"><span class="step-num">4</span> Pemutar Hasil Render (<code>output/</code>)</h3>
        <button class="ghost" onclick="loadAll(true)">Refresh Output</button>
      </div>
      <div class="output-grid">
        <div class="output-list">\${listHtml}</div>
        <div>\${playerHtml}</div>
      </div>
    </section>
  \`;
}

window.selectOutput = (name) => {
  state.selectedOutput = name;
  renderMain();
};

window.openHfPreview = async (slug) => {
  toast("Menyiapkan Preview Studio...");
  try {
    const res = await api(\`/api/projects/\${slug}/preview\`, { method: "POST" });
    if (res.url) window.open(res.url, "_blank");
  } catch (err) {
    toast("Gagal membuka preview: " + err.message);
  }
};

function renderSceneEditorPanel(slug) {
  const ed = state.editorData;
  if (!ed) return '<div class="editor-panel"><span class="muted">Memuat file proyek...</span></div>';
  const hasBeats = !!ed.hasBeats && ed.beats;
  const activeTab = hasBeats ? state.editorTab : "file";

  let bodyHtml = "";
  if (activeTab === "beats" && hasBeats) {
    const b = ed.beats;
    const beatsArr = Array.isArray(b.beats) ? b.beats : [];
    const rowsHtml = beatsArr.map((item, idx) => \`
      <div class="beat-row">
        <label class="pref-field">Layout/Tipe
          <input type="text" value="\${escHtml(item.type || item.layout || 'big-word')}" onchange="updateBeatField(\${idx}, 'type', this.value)" />
        </label>
        <label class="pref-field">Teks Besar / Judul
          <input type="text" value="\${escHtml(item.bigWord || item.title || item.text || '')}" oninput="updateBeatField(\${idx}, 'bigWord', this.value)" />
        </label>
        <label class="pref-field">Chip / Subteks
          <input type="text" value="\${escHtml(item.chip || item.subtitle || '')}" oninput="updateBeatField(\${idx}, 'chip', this.value)" />
        </label>
        <label class="pref-field">Mulai (dtk/kata)
          <input type="text" value="\${escHtml(item.start ?? '')}" oninput="updateBeatField(\${idx}, 'start', this.value)" />
        </label>
        <label class="pref-field">Selesai
          <input type="text" value="\${escHtml(item.end ?? '')}" oninput="updateBeatField(\${idx}, 'end', this.value)" />
        </label>
        <label class="pref-field">Foto / SFX
          <input type="text" value="\${escHtml(item.photo || item.sfx || '')}" oninput="updateBeatField(\${idx}, item.photo !== undefined ? 'photo' : 'sfx', this.value)" />
        </label>
        <button type="button" class="danger" style="padding:7px 9px;" onclick="removeBeatRow(\${idx})">×</button>
      </div>
    \`).join("");

    bodyHtml = \`
      <div class="controls-row">
        <label class="pref-field" style="min-width:130px;">Warna Accent
          <input type="text" value="\${escHtml(b.accent || '#B8FF3B')}" oninput="state.editorData.beats.accent = this.value" />
        </label>
        <label class="pref-field" style="min-width:130px;">Warna Latar
          <input type="text" value="\${escHtml(b.bg || '#F5F5F2')}" oninput="state.editorData.beats.bg = this.value" />
        </label>
        <label class="pref-field" style="min-width:110px;">Volume Musik
          <input type="number" step="0.02" min="0" max="1" value="\${escHtml(b.bgmVolume ?? 0.14)}" oninput="state.editorData.beats.bgmVolume = Number(this.value)" />
        </label>
        <div style="margin-left:auto;display:flex;gap:8px;align-items:end;">
          <button type="button" class="ghost" onclick="addBeatRow()">+ Tambah Beat</button>
          <button type="button" class="accent" onclick="saveBeatsAndRebuild('\${slug}')">Terapkan &amp; Rebuild Preview</button>
        </div>
      </div>
      <div class="beat-list">\${rowsHtml || '<div class="muted">Belum ada beat.</div>'}</div>
    \`;
  } else {
    const options = (ed.files || []).map(f => \`<option value="\${escHtml(f)}" \${f === state.editorFile ? 'selected' : ''}>\${escHtml(f)}</option>\`).join("");
    bodyHtml = \`
      <div class="controls-row" style="justify-content:space-between;">
        <label class="muted">Pilih File Scene:
          <select id="hfFileSelect" onchange="loadHfFile('\${slug}', this.value)" style="margin-left:6px;">\${options}</select>
        </label>
        <button type="button" class="accent" onclick="saveHfFile('\${slug}')">Simpan File &amp; Update Preview</button>
      </div>
      <textarea id="hfFileEditor" style="min-height:280px;">\${escHtml(state.editorFileText)}</textarea>
    \`;
  }

  return \`
    <div class="editor-panel">
      <div class="tab-bar" style="justify-content:space-between;">
        <div class="tab-bar">
          \${hasBeats ? \`<button type="button" class="tab-btn \${activeTab === 'beats' ? 'active' : ''}" onclick="switchEditorTab('\${slug}','beats')">Editor Cepat (beats.json)</button>\` : ''}
          <button type="button" class="tab-btn \${activeTab === 'file' ? 'active' : ''}" onclick="switchEditorTab('\${slug}','file')">Editor File Scene (HTML / SPEC)</button>
        </div>
        <span class="muted" style="font-size:12px;">Perubahan langsung me-refresh Preview Studio di <code>localhost:3002</code> (tanpa kuota AI)</span>
      </div>
      \${bodyHtml}
    </div>
  \`;
}

window.toggleSceneEditor = async (slug) => {
  state.editorOpen = !state.editorOpen;
  if (state.editorOpen) {
    try {
      const data = await api(\`/api/projects/\${slug}/editor\`);
      state.editorData = data;
      state.editorTab = data.hasBeats ? "beats" : "file";
      const defaultFile = data.files.find(f => f === "beats.json") || data.files.find(f => f === "SPEC.md") || data.files[0] || "";
      if (defaultFile) {
        state.editorFile = defaultFile;
        const fRes = await api(\`/api/projects/\${slug}/hf-file?name=\${encodeURIComponent(defaultFile)}\`);
        state.editorFileText = fRes.content || "";
      }
    } catch (err) {
      toast("Gagal memuat editor: " + err.message);
      state.editorOpen = false;
    }
  }
  renderMain();
};

window.switchEditorTab = async (slug, tab) => {
  state.editorTab = tab;
  if (tab === "file" && !state.editorFile && state.editorData?.files?.length) {
    await loadHfFile(slug, state.editorData.files[0]);
    return;
  }
  renderMain();
};

window.loadHfFile = async (slug, name) => {
  state.editorFile = name;
  const fRes = await api(\`/api/projects/\${slug}/hf-file?name=\${encodeURIComponent(name)}\`);
  state.editorFileText = fRes.content || "";
  renderMain();
};

window.saveHfFile = async (slug) => {
  const content = document.getElementById("hfFileEditor")?.value ?? "";
  try {
    await api(\`/api/projects/\${slug}/hf-file?name=\${encodeURIComponent(state.editorFile)}\`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content }),
    });
    state.editorFileText = content;
    toast("File " + state.editorFile + " tersimpan! Preview Studio otomatis ter-update.");
  } catch (err) {
    toast("Gagal menyimpan: " + err.message);
  }
};

window.updateBeatField = (idx, key, val) => {
  const arr = state.editorData?.beats?.beats;
  if (!arr || !arr[idx]) return;
  const num = Number(val);
  arr[idx][key] = (key === "start" || key === "end") && val !== "" && !Number.isNaN(num) ? num : val;
};

window.addBeatRow = () => {
  if (!state.editorData?.beats) return;
  if (!Array.isArray(state.editorData.beats.beats)) state.editorData.beats.beats = [];
  state.editorData.beats.beats.push({ type: "big-word", bigWord: "TEKS BARU", chip: "", start: 0, end: 2 });
  renderMain();
};

window.removeBeatRow = (idx) => {
  const arr = state.editorData?.beats?.beats;
  if (!arr) return;
  arr.splice(idx, 1);
  renderMain();
};

window.saveBeatsAndRebuild = async (slug) => {
  try {
    toast("Menyimpan & membangun ulang scene...");
    await api(\`/api/projects/\${slug}/beats\`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ beats: state.editorData.beats }),
    });
    toast("Scene diperbarui! Preview Studio otomatis ter-refresh.");
  } catch (err) {
    toast("Gagal rebuild: " + err.message);
  }
};

window.runRender = async (slug) => {
  try {
    const res = await api(\`/api/projects/\${slug}/render\`, { method: "POST" });
    state.job = res.job;
    renderMain();
    startPolling();
    toast("Render final MP4 dimulai...");
  } catch (err) {
    toast("Gagal render: " + err.message);
  }
};

document.getElementById("newProjForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = document.getElementById("newProjInput");
  const name = input.value.trim();
  if (!name) return;
  try {
    const res = await api("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    input.value = "";
    state.selectedSlug = res.project.slug;
    toast("Proyek dibuat: " + res.project.slug);
    await loadAll(true);
  } catch (err) {
    toast("Gagal: " + err.message);
  }
});

window.onDragOver = (e) => { e.preventDefault(); e.currentTarget.classList.add("dragover"); };
window.onDragLeave = (e) => { e.currentTarget.classList.remove("dragover"); };
window.onDrop = async (e, slug, slot) => {
  e.preventDefault();
  e.currentTarget.classList.remove("dragover");
  if (e.dataTransfer.files?.length) await uploadFiles(slug, slot, e.dataTransfer.files);
};
window.onPickFiles = async (e, slug, slot) => {
  if (e.target.files?.length) await uploadFiles(slug, slot, e.target.files);
  e.target.value = "";
};

async function uploadFiles(slug, slot, fileList) {
  for (const file of fileList) {
    toast(\`Mengunggah \${file.name}...\`);
    const r = await fetch(\`/api/projects/\${slug}/upload/\${slot}\`, {
      method: "POST",
      headers: { "X-Filename": encodeURIComponent(file.name) },
      body: file,
    });
    if (!r.ok) {
      const d = await r.json().catch(() => ({}));
      toast("Upload gagal: " + (d.error || file.name));
      return;
    }
  }
  toast("Upload selesai!");
  await loadAll(true);
}

window.deleteFile = async (slug, slot, filename) => {
  if (!confirm(\`Hapus file "\${filename}" dari \${slot}/?\`)) return;
  await api(\`/api/projects/\${slug}/files/\${slot}/\${encodeURIComponent(filename)}\`, { method: "DELETE" });
  toast("File dihapus");
  await loadAll(true);
};

window.deleteProject = async (slug) => {
  if (!confirm(\`Hapus permanen proyek "\${slug}" (bahan/, work/, dan projects/)?\`)) return;
  try {
    await api(\`/api/projects/\${slug}\`, { method: "DELETE" });
    state.selectedSlug = null;
    toast("Proyek dihapus: " + slug);
    await loadAll(true);
  } catch (err) {
    toast("Gagal menghapus: " + err.message);
  }
};

window.addRefLink = async (e, slug) => {
  e.preventDefault();
  const inp = document.getElementById("refLinkInput");
  const url = inp.value.trim();
  if (!url) return;
  try {
    await api(\`/api/projects/\${slug}/ref-links\`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    });
    inp.value = "";
    toast("Link referensi ditambahkan & disinkronkan ke brief.md");
    await loadAll(true);
  } catch (err) {
    toast("Gagal: " + err.message);
  }
};

window.deleteRefLink = async (slug, url) => {
  try {
    await api(\`/api/projects/\${slug}/ref-links\`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    });
    toast("Link referensi dihapus");
    await loadAll(true);
  } catch (err) {
    toast("Gagal: " + err.message);
  }
};

function cleanBriefVal(raw) {
  const s = String(raw || "").replace(/<!--[\s\S]*?-->/g, "").trim();
  if (!s || /^\\((contoh|mis\\.|taruh|tempel)/i.test(s) || s === "-") return "";
  return s;
}

function parseBriefBasic(text) {
  const s = String(text || "");
  const mTopic = s.match(/Nama \\/ Topik Video:\\*\\*[ \\t]*(.*)/i);
  const mRatio = s.match(/Rasio Video:\\*\\*[ \\t]*\`?([0-9]+:[0-9]+)\`?/i);
  const mLang = s.match(/Bahasa Transkrip:\\*\\*[ \\t]*\`?([a-zA-Z]+)\`?/i);
  const mMaxDur = s.match(/Batas Durasi Maksimal[^:]*:\\*\\*[ \\t]*\`?([a-zA-Z0-9.]+)\`?/i);
  const mMood = s.match(/Catatan Gaya \\/ Mood:\\*\\*[ \\t]*(.*)/i);
  const mCta = s.match(/CTA Penutup[^:]*:\\*\\*[ \\t]*(.*)/i);

  const ratio = mRatio && ["9:16", "16:9", "1:1"].includes(mRatio[1]) ? mRatio[1] : "9:16";
  const langRaw = mLang ? mLang[1].toLowerCase() : "id";
  const lang = ["id", "en", "auto"].includes(langRaw) ? langRaw : "id";
  const rawMaxDur = mMaxDur ? mMaxDur[1].trim().toLowerCase() : "asli";
  let maxDurPreset = "asli";
  let maxDurCustom = 30;
  if (["15", "30", "45", "60"].includes(rawMaxDur)) {
    maxDurPreset = rawMaxDur;
    maxDurCustom = Number(rawMaxDur);
  } else if (rawMaxDur && rawMaxDur !== "asli") {
    const n = Math.round(Number(rawMaxDur));
    if (Number.isFinite(n) && n >= 5 && n <= 600) {
      maxDurPreset = "custom";
      maxDurCustom = n;
    }
  }
  return {
    topic: cleanBriefVal(mTopic ? mTopic[1] : ""),
    ratio,
    lang,
    maxDurPreset,
    maxDurCustom,
    mood: cleanBriefVal(mMood ? mMood[1] : ""),
    cta: cleanBriefVal(mCta ? mCta[1] : ""),
  };
}

window.onMaxDurChange = () => {
  const preset = document.getElementById("basicMaxDurPreset").value;
  const customInp = document.getElementById("basicMaxDurCustom");
  if (!customInp) return;
  customInp.style.display = preset === "custom" ? "" : "none";
};

window.updateGateButtons = (slug) => {
  const proj = state.projects.find(p => p.slug === slug);
  const isRunning = state.job && state.job.status === "running";
  const applied = !!state.briefAppliedBySlug[slug];
  const saved = !!state.briefSavedBySlug[slug];
  const canPrep = !isRunning && !!proj?.status?.hasVideo && saved;

  const btnSave = document.getElementById("btnSaveBrief");
  if (btnSave) btnSave.disabled = !applied;
  for (const id of ["btnPrepFull", "btnPrepTranscribe", "btnPrepMatte"]) {
    const b = document.getElementById(id);
    if (b) b.disabled = !canPrep;
  }
  const hint = document.getElementById("step2GateHint");
  if (hint) {
    if (!proj?.status?.hasVideo) {
      hint.textContent = "Upload minimal 1 video utama di Langkah 1 dulu.";
      hint.style.display = "";
    } else if (!saved) {
      hint.textContent = 'Klik "Terapkan" lalu "Simpan Brief" di Langkah 1 terlebih dahulu.';
      hint.style.display = "";
    } else {
      hint.style.display = "none";
    }
  }
};

window.markBriefDirty = (slug) => {
  state.briefAppliedBySlug[slug] = false;
  state.briefSavedBySlug[slug] = false;
  updateGateButtons(slug);
};

window.applyAllToBrief = (slug) => {
  const topic = document.getElementById("basicTopic").value.trim();
  const ratio = document.getElementById("basicRatio").value;
  const lang = document.getElementById("basicLang").value;
  const maxDurPreset = document.getElementById("basicMaxDurPreset").value;
  const maxDurCustomRaw = Math.round(Number(document.getElementById("basicMaxDurCustom").value));
  const maxDurVal = maxDurPreset === "custom"
    ? String(Number.isFinite(maxDurCustomRaw) && maxDurCustomRaw >= 5 ? Math.min(600, maxDurCustomRaw) : 30)
    : maxDurPreset;
  const mood = document.getElementById("basicMood").value.trim();
  const cta = document.getElementById("basicCta").value.trim();
  const bgMode = document.getElementById("prefBgMode").value;
  const keepBelow = document.getElementById("prefKeepBelow").value || "62";
  const extraNote = document.getElementById("prefExtraNote").value.trim();

  const optLang = document.getElementById("optLang");
  if (optLang) optLang.value = lang;

  const ed = document.getElementById("briefEditor");
  let txt = ed.value || "# Brief Video\\n";

  const topicLine = "- **Nama / Topik Video:** " + (topic || "(contoh: Promo PMB ITPLN Gelombang 2)");
  const ratioLine = "- **Rasio Video:** \`" + ratio + "\`";
  const langLine = "- **Bahasa Transkrip:** \`" + lang + "\`";
  const maxDurLine = "- **Batas Durasi Maksimal (detik):** \`" + maxDurVal + "\`";
  const moodLine = "- **Catatan Gaya / Mood:** " + (mood || "(contoh: cepat & energik / profesional & tenang)");
  const ctaLine = "- **CTA Penutup (1,5 detik terakhir):** " + (cta || "(mis. \\"Daftar sekarang di link bio!\\" / \\"Follow untuk tips lainnya\\")");
  const bgLine = "- **Mode Latar Belakang:** \`" + bgMode + "\`";
  const kbLine = "- **Batas Pertahankan Bawah (%):** \`" + keepBelow + "\`";
  const noteLine = "- **Preferensi Tambahan:** " + (extraNote || "-");

  const upsert = (pattern, line, sectionHeading) => {
    if (pattern.test(txt)) {
      txt = txt.replace(pattern, line);
    } else if (sectionHeading && txt.includes(sectionHeading)) {
      txt = txt.replace(sectionHeading, sectionHeading + "\\n" + line);
    } else {
      txt = txt.trimEnd() + (sectionHeading ? "\\n\\n" + sectionHeading + "\\n" : "\\n") + line + "\\n";
    }
  };

  upsert(/^- \\*\\*Nama \\/ Topik Video:\\*\\*.*$/m, topicLine, "## 1. Informasi Dasar");
  upsert(/^- \\*\\*Rasio Video:\\*\\*.*$/m, ratioLine, "## 1. Informasi Dasar");
  upsert(/^- \\*\\*Bahasa Transkrip:\\*\\*.*$/m, langLine, "## 1. Informasi Dasar");
  upsert(/^- \\*\\*Batas Durasi Maksimal[^:]*:\\*\\*.*$/m, maxDurLine, "## 1. Informasi Dasar");
  upsert(/^- \\*\\*Catatan Gaya \\/ Mood:\\*\\*.*$/m, moodLine, "## 2. Referensi Gaya");
  upsert(/^- \\*\\*Mode Latar Belakang:\\*\\*.*$/m, bgLine, "## 3. Identitas Brand, Latar Belakang, & Warna");
  upsert(/^- \\*\\*Batas Pertahankan Bawah \\(%\\):\\*\\*.*$/m, kbLine, "## 3. Identitas Brand, Latar Belakang, & Warna");
  upsert(/^- \\*\\*CTA Penutup[^:]*:\\*\\*.*$/m, ctaLine, "## 4. Teks Wajib & Call to Action (CTA)");
  upsert(/^- \\*\\*Preferensi Tambahan:\\*\\*.*$/m, noteLine, "## 5. Catatan Tambahan untuk AI");

  ed.value = txt;
  state.briefText = txt;
  state.briefAppliedBySlug[slug] = true;
  state.briefSavedBySlug[slug] = false;
  updateGateButtons(slug);
  toast("Diterapkan ke brief.md — klik Simpan Brief untuk melanjutkan ke Tahap 2");
};

function parseBriefPrefs(text) {
  const s = String(text || "");
  const mBg = s.match(/Mode Latar Belakang:\\*\\*\\s*\`?([a-z-]+)\`?/i);
  const mKb = s.match(/Batas Pertahankan Bawah \\(%\\):\\*\\*\\s*\`?([0-9.]+)\`?/i);
  const mNote = s.match(/Preferensi Tambahan:\\*\\*\\s*(.*)/i);
  const bgMode = mBg && ["remove-all", "keep-lower", "keep-original", "waist-up"].includes(mBg[1].toLowerCase())
    ? mBg[1].toLowerCase()
    : "remove-all";
  const kbVal = mKb ? Math.round(Number(mKb[1])) : 62;
  const keepBelow = Number.isFinite(kbVal) && kbVal >= 20 && kbVal <= 90 ? kbVal : 62;
  const extraNote = mNote ? mNote[1].trim() : "";
  return { bgMode, keepBelow, extraNote };
}

window.onBgModeChange = () => {
  const mode = document.getElementById("prefBgMode").value;
  const wrap = document.getElementById("prefKeepBelowWrap");
  const inp = document.getElementById("prefKeepBelow");
  const isLower = mode === "keep-lower";
  inp.disabled = !isLower;
  wrap.style.opacity = isLower ? "1" : "0.45";
};

window.saveBrief = async (slug) => {
  const content = document.getElementById("briefEditor").value;
  await api(\`/api/projects/\${slug}/brief\`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content }),
  });
  state.briefText = content;
  state.briefSavedBySlug[slug] = true;
  updateGateButtons(slug);
  toast("brief.md tersimpan! Tahap 2 siap dijalankan.");
};

window.saveTranscript = async (slug) => {
  const content = document.getElementById("transcriptEditor").value;
  await api(\`/api/projects/\${slug}/transcript\`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content }),
  });
  state.transcriptText = content;
  toast("Transkrip tersimpan!");
};

window.runPrep = async (slug, mode) => {
  try {
    const language = document.getElementById("optLang").value;
    const model = document.getElementById("optModel").value;
    const whisperModel = document.getElementById("optWhisper").value;
    const bgMode = document.getElementById("prefBgMode")?.value || "remove-all";
    const keepBelow = document.getElementById("prefKeepBelow")?.value || "62";
    const res = await api(\`/api/projects/\${slug}/prep\`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode, language, model, whisperModel, bgMode, keepBelow }),
    });
    state.job = res.job;
    renderMain();
    startPolling();
    toast("Proses lokal dimulai...");
  } catch (err) {
    toast("Gagal: " + err.message);
  }
};

window.stopJob = async () => {
  await api("/api/jobs/stop", { method: "POST" });
  toast("Proses dihentikan");
  await loadAll(true);
};

function startPolling() {
  clearInterval(state.pollTimer);
  state.pollTimer = setInterval(async () => {
    const res = await api("/api/jobs/current");
    state.job = res.job;
    const logEl = document.getElementById("jobLog");
    if (logEl && state.job && state.job.mode !== "render") {
      logEl.textContent = state.job.log;
      logEl.scrollTop = logEl.scrollHeight;
    }
    const rLogEl = document.getElementById("renderLog");
    if (rLogEl && state.job && state.job.mode === "render") {
      rLogEl.textContent = state.job.log;
      rLogEl.scrollTop = rLogEl.scrollHeight;
    }
    if (!state.job || state.job.status !== "running") {
      clearInterval(state.pollTimer);
      toast(state.job?.status === "done" ? (state.job?.mode === "render" ? "Render MP4 selesai!" : "Prep lokal selesai!") : "Proses berakhir");
      await loadAll(true);
    }
  }, 1500);
}

window.copyPrompt = async () => {
  const txt = document.getElementById("promptText").textContent;
  try {
    await navigator.clipboard.writeText(txt);
    toast("Prompt tersalin! Tempel di Antigravity / Claude Code.");
  } catch {
    toast("Salin manual: " + txt);
  }
};

loadAll(false);
</script>
</body>
</html>`;

const server = http.createServer(async (req, res) => {
  try {
    if (!isSafeLocalRequest(req)) {
      return sendJson(res, 403, { error: "Permintaan lintas-origin tidak diizinkan." });
    }
    const url = new URL(req.url, `http://${HOST}:${PORT}`);
    const pathname = url.pathname;

    if (req.method === "GET" && pathname === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(HTML);
      return;
    }

    if (req.method === "GET" && pathname === "/api/health") {
      return sendJson(res, 200, { ok: true, root: ROOT });
    }

    if (req.method === "GET" && pathname === "/api/projects") {
      return sendJson(res, 200, { projects: await listProjects() });
    }

    if (req.method === "POST" && pathname === "/api/projects") {
      const body = await readJsonBody(req);
      const slug = slugify(body.name);
      if (!isValidSlug(slug)) {
        return sendJson(res, 400, { error: "Nama proyek hanya boleh huruf, angka, spasi, atau tanda minus." });
      }
      const dest = path.join(BAHAN_DIR, slug);
      if (await exists(dest)) {
        return sendJson(res, 409, { error: `Proyek '${slug}' sudah ada.` });
      }
      if (await exists(TEMPLATE_DIR)) {
        await copyDirRecursive(TEMPLATE_DIR, dest);
      } else {
        for (const s of VALID_SLOTS) await fsp.mkdir(path.join(dest, s), { recursive: true });
        await fsp.writeFile(path.join(dest, "brief.md"), "# Brief Video\n", "utf8");
      }
      return sendJson(res, 201, { project: await getProjectSummary(slug) });
    }

    // Routes scoped to /api/projects/:slug/...
    const projMatch = pathname.match(/^\/api\/projects\/([a-z0-9-]+)(?:\/(.*))?$/);
    if (projMatch) {
      const slug = projMatch[1];
      const rest = projMatch[2] || "";
      if (!isValidSlug(slug)) return sendJson(res, 400, { error: "Slug tidak valid" });
      const projDir = path.join(BAHAN_DIR, slug);
      if (!(await exists(projDir))) return sendJson(res, 404, { error: "Proyek tidak ditemukan" });

      // Delete entire project: DELETE /api/projects/:slug
      if (req.method === "DELETE" && rest === "") {
        if (currentJob && currentJob.status === "running" && currentJob.slug === slug) {
          return sendJson(res, 409, { error: "Hentikan proses prep yang sedang berjalan terlebih dahulu." });
        }
        if (globalThis.__hfPreviewProc && globalThis.__hfPreviewSlug === slug) {
          try { globalThis.__hfPreviewProc.kill(); } catch {}
          globalThis.__hfPreviewProc = null;
          globalThis.__hfPreviewSlug = null;
        }
        await fsp.rm(projDir, { recursive: true, force: true });
        const hfDir = path.join(PROJECTS_DIR, slug);
        if (await exists(hfDir)) await fsp.rm(hfDir, { recursive: true, force: true });
        if (await exists(WORK_DIR)) {
          for (const f of await fsp.readdir(WORK_DIR)) {
            if (f === `${slug}.json` || f.startsWith(`${slug}_`)) {
              await fsp.rm(path.join(WORK_DIR, f), { force: true });
            }
          }
        }
        return sendJson(res, 200, { ok: true });
      }

      // Upload raw binary stream: POST /api/projects/:slug/upload/:slot
      const upMatch = rest.match(/^upload\/([a-z]+)$/);
      if (req.method === "POST" && upMatch) {
        const slot = upMatch[1];
        if (!VALID_SLOTS.has(slot)) return sendJson(res, 400, { error: "Slot tidak valid" });
        const rawName = decodeURIComponent(String(req.headers["x-filename"] || "upload.bin"));
        const filename = safeFilename(rawName);
        const slotDir = path.join(projDir, slot);
        await fsp.mkdir(slotDir, { recursive: true });
        const target = path.join(slotDir, filename);
        await new Promise((resolve, reject) => {
          const ws = fs.createWriteStream(target);
          req.pipe(ws);
          ws.on("finish", resolve);
          ws.on("error", reject);
          req.on("error", reject);
        });
        return sendJson(res, 200, { ok: true, filename });
      }

      // Delete file: DELETE /api/projects/:slug/files/:slot/:name
      const delMatch = rest.match(/^files\/([a-z]+)\/(.+)$/);
      if (req.method === "DELETE" && delMatch) {
        const slot = delMatch[1];
        if (!VALID_SLOTS.has(slot)) return sendJson(res, 400, { error: "Slot tidak valid" });
        const filename = safeFilename(decodeURIComponent(delMatch[2]));
        const target = path.join(projDir, slot, filename);
        if (await exists(target)) await fsp.unlink(target);
        return sendJson(res, 200, { ok: true });
      }

      // Reference links (Instagram / Reels URL): POST / DELETE /api/projects/:slug/ref-links
      if (rest === "ref-links") {
        if (req.method === "POST") {
          const body = await readJsonBody(req);
          const cleanUrl = normalizeRefUrl(body.url);
          if (!cleanUrl) return sendJson(res, 400, { error: "URL tidak valid. Contoh: https://www.instagram.com/reel/..." });
          const current = await readRefLinks(slug);
          if (!current.includes(cleanUrl)) {
            current.push(cleanUrl);
            await writeRefLinks(slug, current);
          }
          return sendJson(res, 200, { ok: true, refLinks: current });
        }
        if (req.method === "DELETE") {
          const body = await readJsonBody(req);
          const targetUrl = String(body.url || "").trim();
          const current = await readRefLinks(slug);
          const next = current.filter((u) => u !== targetUrl);
          await writeRefLinks(slug, next);
          return sendJson(res, 200, { ok: true, refLinks: next });
        }
      }

      // Brief GET/PUT
      if (rest === "brief") {
        const briefPath = path.join(projDir, "brief.md");
        if (req.method === "GET") {
          const content = (await exists(briefPath)) ? await fsp.readFile(briefPath, "utf8") : "";
          return sendJson(res, 200, { content });
        }
        if (req.method === "PUT") {
          const body = await readJsonBody(req);
          await fsp.writeFile(briefPath, String(body.content || ""), "utf8");
          return sendJson(res, 200, { ok: true });
        }
      }

      // Transcript GET/PUT
      if (rest === "transcript") {
        const tPath = path.join(WORK_DIR, `${slug}_transcript.txt`);
        if (req.method === "GET") {
          const content = (await exists(tPath)) ? await fsp.readFile(tPath, "utf8") : "";
          return sendJson(res, 200, { content });
        }
        if (req.method === "PUT") {
          const body = await readJsonBody(req);
          await fsp.mkdir(WORK_DIR, { recursive: true });
          await fsp.writeFile(tPath, String(body.content || ""), "utf8");
          return sendJson(res, 200, { ok: true });
        }
      }

      // Matte preview image
      if (req.method === "GET" && rest === "matte-check") {
        const imgPath = path.join(WORK_DIR, `${slug}_matte_check.jpg`);
        return streamFile(req, res, imgPath, "image/jpeg");
      }

      // Run prep job
      if (req.method === "POST" && rest === "prep") {
        const body = await readJsonBody(req);
        const job = startPrepJob({
          slug,
          mode: body.mode || "full",
          language: body.language || "id",
          model: body.model || "resnet50",
          whisperModel: body.whisperModel || "turbo",
          bgMode: body.bgMode || "",
          keepBelow: body.keepBelow || "",
        });
        return sendJson(res, 200, { job });
      }

      // Start HyperFrames preview server directly from dashboard
      if (req.method === "POST" && rest === "preview") {
        const hfDir = path.join(PROJECTS_DIR, slug);
        if (!fs.existsSync(path.join(hfDir, "index.html"))) {
          return sendJson(res, 400, { error: "Proyek HyperFrames belum dibuat." });
        }
        const home = process.env.USERPROFILE || process.env.HOME || "";
        const cliCandidates = [
          path.join(home, ".claude", "skills", "hyperframes", "scripts", "plugin-cli.mjs"),
          path.join(home, ".gemini", "config", "skills", "hyperframes", "scripts", "plugin-cli.mjs"),
        ];
        const cli = cliCandidates.find((p) => fs.existsSync(p));
        if (!cli) {
          return sendJson(res, 404, { error: "HyperFrames CLI tidak ditemukan." });
        }
        const ping3002 = () => new Promise((resolve) => {
          const reqPing = http.get("http://127.0.0.1:3002/", (rPing) => { rPing.resume(); resolve(true); });
          reqPing.on("error", () => resolve(false));
          reqPing.setTimeout(400, () => { reqPing.destroy(); resolve(false); });
        });

        if (globalThis.__hfPreviewSlug === slug && globalThis.__hfPreviewProc && !globalThis.__hfPreviewProc.killed) {
          if (await ping3002()) {
            return sendJson(res, 200, { ok: true, url: `http://localhost:3002/#project/${slug}` });
          }
        }

        if (globalThis.__hfPreviewProc) {
          try { globalThis.__hfPreviewProc.kill(); } catch {}
          globalThis.__hfPreviewProc = null;
        }
        try {
          await new Promise((resKill) => {
            const k = spawn(process.execPath, [cli, "preview", "--kill-all"], { cwd: hfDir, stdio: "ignore" });
            k.on("exit", resKill);
            setTimeout(resKill, 3000);
          });
        } catch {}

        globalThis.__hfPreviewSlug = slug;
        let errLog = "";
        const child = spawn(
          process.execPath,
          [cli, "preview", "--foreground", "--force-new", "--no-open", "--port", "3002"],
          { cwd: hfDir, stdio: ["ignore", "pipe", "pipe"], detached: false }
        );
        child.stderr.on("data", (d) => { errLog += d.toString(); });
        child.on("exit", () => {
          if (globalThis.__hfPreviewProc === child) globalThis.__hfPreviewProc = null;
        });
        globalThis.__hfPreviewProc = child;

        // Tunggu sampai port 3002 benar-benar siap (maks 15 detik)
        let ready = false;
        for (let i = 0; i < 30; i++) {
          await new Promise((r) => setTimeout(r, 500));
          if (child.exitCode !== null) break;
          ready = await ping3002();
          if (ready) break;
        }
        if (!ready) {
          return sendJson(res, 500, { error: "Preview gagal start di port 3002. " + errLog.slice(-300) });
        }
        return sendJson(res, 200, { ok: true, url: `http://localhost:3002/#project/${slug}` });
      }

      // Scene editor metadata & files
      if (req.method === "GET" && rest === "editor") {
        const files = await listEditableHfFiles(slug);
        const beatsPath = path.join(PROJECTS_DIR, slug, "beats.json");
        let beats = null;
        const hasBeats = await exists(beatsPath);
        if (hasBeats) {
          try {
            beats = JSON.parse((await fsp.readFile(beatsPath, "utf8")).replace(/^\uFEFF/, ""));
          } catch {
            beats = null;
          }
        }
        return sendJson(res, 200, { files, hasBeats: !!beats, beats });
      }

      // Read/write individual file inside projects/<slug>/
      if (rest === "hf-file") {
        const relName = u.searchParams.get("name") || "";
        const target = safeHfFilePath(slug, relName);
        if (req.method === "GET") {
          if (!(await exists(target))) return sendJson(res, 404, { error: "File tidak ditemukan" });
          return sendJson(res, 200, { name: relName, content: await fsp.readFile(target, "utf8") });
        }
        if (req.method === "PUT") {
          const body = await readJsonBody(req);
          await fsp.writeFile(target, String(body.content ?? ""), "utf8");
          return sendJson(res, 200, { ok: true });
        }
      }

      // Save beats.json and rebuild compositions via build-scenes.mjs
      if (req.method === "PUT" && rest === "beats") {
        const body = await readJsonBody(req);
        if (!body.beats || typeof body.beats !== "object") {
          return sendJson(res, 400, { error: "Format beats.json tidak valid." });
        }
        const beatsPath = path.join(PROJECTS_DIR, slug, "beats.json");
        await fsp.writeFile(beatsPath, JSON.stringify(body.beats, null, 2) + "\n", "utf8");
        const buildScript = path.join(ROOT, "scripts", "build-scenes.mjs");
        if (await exists(buildScript)) {
          await new Promise((resolve, reject) => {
            const p = spawn(process.execPath, [buildScript, slug], { cwd: ROOT, windowsHide: true });
            let err = "";
            p.stderr.on("data", (d) => { err += d.toString(); });
            p.on("close", (code) => (code === 0 ? resolve() : reject(new Error(err || `build-scenes exit ${code}`))));
            p.on("error", reject);
          });
        }
        return sendJson(res, 200, { ok: true });
      }

      // Direct render final MP4 from dashboard
      if (req.method === "POST" && rest === "render") {
        const job = startRenderJob(slug);
        return sendJson(res, 200, { job });
      }
    }

    if (req.method === "GET" && pathname === "/api/jobs/current") {
      return sendJson(res, 200, { job: serializeJob(currentJob) });
    }

    if (req.method === "POST" && pathname === "/api/jobs/stop") {
      if (currentJob && currentJob.proc) {
        currentJob.proc.kill();
        currentJob.status = "stopped";
        currentJob.endedAt = new Date().toISOString();
        currentJob.logs.push("\n[Dihentikan oleh pengguna]\n");
      }
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === "GET" && pathname === "/api/outputs") {
      return sendJson(res, 200, { outputs: await listOutputs() });
    }

    const outMatch = pathname.match(/^\/api\/outputs\/(.+)$/);
    if (req.method === "GET" && outMatch) {
      const filename = safeFilename(decodeURIComponent(outMatch[1]));
      const filePath = path.join(OUTPUT_DIR, filename);
      return streamFile(req, res, filePath, "video/mp4");
    }

    res.writeHead(404);
    res.end("Not found");
  } catch (err) {
    sendJson(res, 500, { error: err.message || "Internal server error" });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`VideoSkill Studio Dashboard berjalan di http://localhost:${PORT}`);
  console.log(`Workspace: ${ROOT}`);
  console.log("Tekan Ctrl+C untuk berhenti.");
});
