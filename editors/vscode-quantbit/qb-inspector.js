"use strict";

const cp = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const TARGETS = [
  { id: "macos-arm64", label: "macOS ARM64", group: "Desktop / Server", ext: "" },
  { id: "linux-x64", label: "Linux x64", group: "Desktop / Server", ext: "" },
  { id: "linux-arm64", label: "Linux ARM64", group: "Desktop / Server", ext: "" },
  { id: "win-x64", label: "Windows x64", group: "Desktop / Server", ext: ".exe" },
  { id: "linux-riscv64", label: "Linux RISC-V 64", group: "Desktop / Server", ext: "" },
  { id: "wasm32", label: "WebAssembly 32", group: "Web / Portable", ext: ".wasm" },
  { id: "freestanding-arm64", label: "Bare-Metal ARM64", group: "Bare-Metal / MCU", ext: ".bin" },
  { id: "freestanding-x64", label: "Bare-Metal x64", group: "Bare-Metal / MCU", ext: ".bin" },
  { id: "freestanding-riscv64", label: "Bare-Metal RV64", group: "Bare-Metal / MCU", ext: ".bin" },
  { id: "freestanding-rv32", label: "MCU RV32IM", group: "Bare-Metal / MCU", ext: ".elf" }
];

function detectHostTarget() {
  if (process.platform === "darwin" && process.arch === "arm64") return "macos-arm64";
  if (process.platform === "win32") return "win-x64";
  if (process.platform === "linux" && process.arch === "arm64") return "linux-arm64";
  if (process.platform === "linux" && process.arch === "riscv64") return "linux-riscv64";
  return "linux-x64";
}

function escHtml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatBytes(n) {
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(2)} KB (${n.toLocaleString()} B)`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB (${n.toLocaleString()} B)`;
}

function parseQstmcStats(text) {
  const stats = {
    scalarized: 0,
    exact_last_use: 0,
    loop_hoisted: 0,
    slab_coalesced: 0,
    bump_promoted: 0,
    defer_ordered: 0,
    borrowed_fns: 0,
    escaped_kept: 0,
    present: false
  };
  const m = /\[q-stmc\]\s+conserved:\s*(.+)/.exec(String(text || ""));
  if (!m) return stats;
  stats.present = true;
  for (const part of m[1].trim().split(/\s+/)) {
    const [k, v] = part.split("=");
    if (k && Object.prototype.hasOwnProperty.call(stats, k)) {
      stats[k] = parseInt(v, 10) || 0;
    }
  }
  return stats;
}

function analyzeQuantBitFile(qbqExe, filePath, targetId) {
  const hostTarget = detectHostTarget();
  const tgt = TARGETS.find((t) => t.id === targetId) || TARGETS.find((t) => t.id === hostTarget) || TARGETS[0];
  const outPath = path.join(os.tmpdir(), `qb_inspect_${process.pid}_${Date.now()}${tgt.ext}`);
  const isHost = tgt.id === hostTarget;

  const args = ["--qstmc", "--qstmc-stats"];
  if (!isHost) args.push("--target", tgt.id);
  args.push(filePath, outPath);

  const t0 = Date.now();
  const comp = cp.spawnSync(qbqExe, args, { cwd: path.dirname(filePath), encoding: "utf8", timeout: 25000 });
  const compileMs = Date.now() - t0;

  const combined = `${comp.stdout || ""}\n${comp.stderr || ""}`;
  const qstmc = parseQstmcStats(combined);

  let binaryBytes = 0;
  let runMs = null;
  let runExit = null;
  let runOut = "";
  let errorMsg = "";

  if (comp.status === 0 && fs.existsSync(outPath)) {
    try {
      binaryBytes = fs.statSync(outPath).size;
      if (isHost) {
        if (process.platform !== "win32") fs.chmodSync(outPath, 0o755);
        const r0 = Date.now();
        const run = cp.spawnSync(outPath, [], { cwd: path.dirname(filePath), encoding: "utf8", timeout: 4000 });
        runMs = Date.now() - r0;
        runExit = run.status;
        runOut = (run.stdout || run.stderr || "").slice(0, 1200);
      }
    } catch (e) {
      errorMsg = e && e.message ? e.message : String(e);
    }
  } else {
    errorMsg = (comp.stderr || comp.stdout || `qbq exited with status ${comp.status}`).trim();
  }

  try { if (fs.existsSync(outPath)) fs.unlinkSync(outPath); } catch (_) {}

  const srcText = fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf8") : "";
  const lines = srcText ? srcText.split("\n").length : 0;

  return {
    ok: comp.status === 0 && binaryBytes > 0,
    fileName: path.basename(filePath),
    filePath,
    lines,
    target: tgt.id,
    targetLabel: tgt.label,
    isHost,
    compileMs,
    binaryBytes,
    runMs,
    runExit,
    runOut,
    qstmc,
    errorMsg
  };
}

function renderInspectorHtml(report) {
  const q = report.qstmc || {};
  const totalConserved =
    (q.scalarized || 0) +
    (q.exact_last_use || 0) +
    (q.loop_hoisted || 0) +
    (q.slab_coalesced || 0) +
    (q.bump_promoted || 0) +
    (q.defer_ordered || 0);

  const memRows = [
    ["Scalarized Allocs (0-Heap)", q.scalarized || 0, "#14b8a6"],
    ["Exact Last-Use Frees", q.exact_last_use || 0, "#38bdf8"],
    ["Loop-Hoisted Buffers", q.loop_hoisted || 0, "#60a5fa"],
    ["L1 Slab Coalesced", q.slab_coalesced || 0, "#818cf8"],
    ["Bump-Arena Promoted", q.bump_promoted || 0, "#a78bfa"],
    ["Defer-Ordered Cleanups", q.defer_ordered || 0, "#34d399"],
    ["Borrowed Functions", q.borrowed_fns || 0, "#2dd4bf"],
    ["Escaped Heap Kept", q.escaped_kept || 0, "#f59e0b"]
  ];
  const maxVal = Math.max(1, ...memRows.map((r) => r[1]));

  const targetBtns = TARGETS.map((t) => {
    const active = t.id === report.target ? "active" : "";
    return `<button class="tgt ${active}" data-target="${escHtml(t.id)}">${escHtml(t.label)}</button>`;
  }).join("");

  const statusPill = report.ok
    ? `<span class="pill ok">VERIFIED NATIVE BUILD</span>`
    : `<span class="pill err">BUILD DIAGNOSTIC</span>`;

  const errorBlock = report.errorMsg
    ? `<div class="card errbox"><div class="label">Compiler Output</div><pre>${escHtml(report.errorMsg)}</pre></div>`
    : "";

  const runPreview = report.isHost && report.ok
    ? `<div class="card"><div class="label">Execution Output (exit=${report.runExit})</div><pre>${escHtml(report.runOut || "(no stdout)")}</pre></div>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<style>
  :root { --bg:#0b0f17; --card:#111827; --bd:#1f2937; --fg:#e5e7eb; --mut:#94a3b8; --acc:#14b8a6; --acc2:#38bdf8; }
  * { box-sizing:border-box; }
  body { margin:0; padding:18px; background:var(--bg); color:var(--fg); font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif; font-size:13px; }
  .top { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:14px; }
  .title { font-size:16px; font-weight:700; display:flex; align-items:center; gap:10px; }
  .pill { font-size:11px; padding:3px 9px; border-radius:999px; font-weight:600; letter-spacing:0.3px; }
  .pill.ok { background:rgba(20,184,166,.16); color:#2dd4bf; border:1px solid rgba(20,184,166,.4); }
  .pill.err { background:rgba(239,68,68,.16); color:#f87171; border:1px solid rgba(239,68,68,.4); }
  .actions { display:flex; gap:8px; flex-wrap:wrap; }
  .btn { background:#1e293b; color:var(--fg); border:1px solid #334155; padding:6px 12px; border-radius:7px; cursor:pointer; font-size:12px; font-weight:600; }
  .btn:hover { border-color:var(--acc); color:#fff; }
  .btn.primary { background:linear-gradient(135deg,#0d9488,#2563eb); border:none; color:#fff; }
  .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(170px,1fr)); gap:10px; margin-bottom:14px; }
  .card { background:var(--card); border:1px solid var(--bd); border-radius:10px; padding:13px 15px; margin-bottom:12px; }
  .label { font-size:11px; text-transform:uppercase; letter-spacing:0.6px; color:var(--mut); margin-bottom:6px; font-weight:600; }
  .val { font-size:20px; font-weight:700; color:#f8fafc; font-family:ui-monospace,SFMono-Regular,Menlo,monospace; }
  .sub { font-size:11px; color:var(--mut); margin-top:4px; }
  .bar-row { display:grid; grid-template-columns:190px 1fr 48px; align-items:center; gap:10px; margin:7px 0; }
  .bar-track { height:8px; background:#1e293b; border-radius:99px; overflow:hidden; }
  .bar-fill { height:100%; border-radius:99px; }
  .num { text-align:right; font-family:ui-monospace,Menlo,monospace; font-weight:600; }
  .tgts { display:flex; flex-wrap:wrap; gap:7px; margin-top:6px; }
  .tgt { background:#0f172a; color:#cbd5e1; border:1px solid #263244; padding:5px 10px; border-radius:6px; cursor:pointer; font-size:12px; }
  .tgt:hover { border-color:var(--acc2); color:#fff; }
  .tgt.active { background:rgba(56,189,248,.16); border-color:#38bdf8; color:#e0f2fe; font-weight:600; }
  pre { margin:0; background:#090d14; border:1px solid #1e293b; border-radius:7px; padding:10px; overflow:auto; font-family:ui-monospace,Menlo,monospace; font-size:12px; color:#cbd5e1; white-space:pre-wrap; }
  .errbox pre { color:#fca5a5; border-color:rgba(239,68,68,.35); }
</style>
</head>
<body>
  <div class="top">
    <div class="title">
      <span>QuantBit Build &amp; Memory Inspector</span>
      ${statusPill}
    </div>
    <div class="actions">
      <button class="btn primary" id="runBtn">▶ Run</button>
      <button class="btn" id="dbgBtn">🐞 Debug</button>
      <button class="btn" id="flowBtn">Live Flow Studio</button>
      <button class="btn" id="refBtn">↻ Refresh</button>
    </div>
  </div>

  <div class="grid">
    <div class="card">
      <div class="label">Binary Size</div>
      <div class="val">${escHtml(formatBytes(report.binaryBytes))}</div>
      <div class="sub">${escHtml(report.fileName)} · ${report.lines} lines</div>
    </div>
    <div class="card">
      <div class="label">Compile Time</div>
      <div class="val">${report.compileMs} ms</div>
      <div class="sub">Zero-dependency native build</div>
    </div>
    <div class="card">
      <div class="label">Run Latency</div>
      <div class="val">${report.runMs !== null ? `${report.runMs} ms` : "Cross-Target"}</div>
      <div class="sub">${report.isHost ? `Exit code: ${report.runExit}` : "Host execution skipped"}</div>
    </div>
    <div class="card">
      <div class="label">Q-STMC Conserved Ops</div>
      <div class="val">${totalConserved}</div>
      <div class="sub">Zero-GC deterministic memory</div>
    </div>
  </div>

  ${errorBlock}

  <div class="card">
    <div class="label">Memory &amp; Q-STMC Conservation Profile</div>
    ${memRows.map(([lbl, val, col]) => {
      const pct = Math.round((val / maxVal) * 100);
      return `<div class="bar-row">
        <div>${escHtml(lbl)}</div>
        <div class="bar-track"><div class="bar-fill" style="width:${val > 0 ? Math.max(8, pct) : 0}%;background:${col}"></div></div>
        <div class="num">${val}</div>
      </div>`;
    }).join("")}
  </div>

  <div class="card">
    <div class="label">10-Target Native Cross-Compilation Matrix (Click to Measure Exact Binary Size)</div>
    <div class="tgts">${targetBtns}</div>
  </div>

  ${runPreview}

  <script>
    const vscode = acquireVsCodeApi();
    document.getElementById("runBtn").onclick = () => vscode.postMessage({ type: "run" });
    document.getElementById("dbgBtn").onclick = () => vscode.postMessage({ type: "debug" });
    document.getElementById("flowBtn").onclick = () => vscode.postMessage({ type: "flow" });
    document.getElementById("refBtn").onclick = () => vscode.postMessage({ type: "refresh" });
    document.querySelectorAll(".tgt").forEach((b) => {
      b.onclick = () => vscode.postMessage({ type: "target", target: b.dataset.target });
    });
  </script>
</body>
</html>`;
}

module.exports = {
  TARGETS,
  detectHostTarget,
  analyzeQuantBitFile,
  renderInspectorHtml
};
