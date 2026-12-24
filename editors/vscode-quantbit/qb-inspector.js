"use strict";

const cp = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

function detectHostTarget() {
  if (process.platform === "darwin" && process.arch === "arm64") return "macOS ARM64";
  if (process.platform === "win32") return "Windows x64";
  if (process.platform === "linux" && process.arch === "arm64") return "Linux ARM64";
  if (process.platform === "linux" && process.arch === "riscv64") return "Linux RISC-V 64";
  return "Linux x64";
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

function analyzeQuantBitFile(qbqExe, filePath) {
  const hostTarget = detectHostTarget();
  const nonce = `${process.pid}_${Date.now()}`;
  const outPath = path.join(os.tmpdir(), `qb_build_${nonce}${process.platform === "win32" ? ".exe" : ""}`);

  const t0 = Date.now();
  const comp = cp.spawnSync(qbqExe, [filePath, outPath], { cwd: path.dirname(filePath), encoding: "utf8", timeout: 20000 });
  const compileMs = Date.now() - t0;

  let binaryBytes = 0;
  let runMs = null;
  let runExit = null;
  let runOut = "";
  let errorMsg = "";

  if (comp.status === 0 && fs.existsSync(outPath)) {
    try {
      binaryBytes = fs.statSync(outPath).size;
      if (process.platform !== "win32") fs.chmodSync(outPath, 0o755);
      const r0 = Date.now();
      const run = cp.spawnSync(outPath, [], { cwd: path.dirname(filePath), encoding: "utf8", timeout: 4000 });
      runMs = Date.now() - r0;
      runExit = run.status;
      runOut = (run.stdout || run.stderr || "").slice(0, 1200);
    } catch (e) {
      errorMsg = e && e.message ? e.message : String(e);
    }
  } else {
    errorMsg = (comp.stderr || comp.stdout || `Build failed with status ${comp.status}`).trim();
  }

  try { if (fs.existsSync(outPath)) fs.unlinkSync(outPath); } catch (_) {}

  const srcText = fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf8") : "";
  const lines = srcText ? srcText.split("\n").length : 0;

  return {
    ok: comp.status === 0 && binaryBytes > 0,
    fileName: path.basename(filePath),
    filePath,
    lines,
    target: hostTarget,
    compileMs,
    binaryBytes,
    runMs,
    runExit,
    runOut,
    errorMsg
  };
}

function renderInspectorHtml(report) {
  const statusPill = report.ok
    ? `<span class="pill ok">VERIFIED</span>`
    : `<span class="pill err">FAILED</span>`;

  const errorBlock = report.errorMsg
    ? `<div class="card errbox"><div class="label">Diagnostics</div><pre>${escHtml(report.errorMsg)}</pre></div>`
    : "";

  const runPreview = report.ok
    ? `<div class="card"><div class="label">Output (exit ${report.runExit !== null ? report.runExit : 0})</div><pre>${escHtml(report.runOut || "(no stdout)")}</pre></div>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<style>
  :root { --bg:#0d1015; --card:#141922; --bd:#262f3d; --fg:#e6edf3; --mut:#8b949e; --acc:#2dd4bf; }
  * { box-sizing:border-box; }
  body { margin:0; padding:18px; background:var(--bg); color:var(--fg); font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif; font-size:13px; }
  .top { display:flex; justify-content:space-between; align-items:center; gap:10px; margin-bottom:14px; }
  .title { font-size:15px; font-weight:600; display:flex; align-items:center; gap:10px; }
  .pill { font-size:11px; padding:3px 9px; border-radius:999px; font-weight:600; }
  .pill.ok { background:rgba(45,212,191,.14); color:#5eead4; border:1px solid rgba(45,212,191,.35); }
  .pill.err { background:rgba(248,113,113,.14); color:#fca5a5; border:1px solid rgba(248,113,113,.35); }
  .actions { display:flex; gap:8px; }
  .btn { background:#1b222e; color:var(--fg); border:1px solid var(--bd); padding:6px 12px; border-radius:6px; cursor:pointer; font-size:12px; font-weight:600; }
  .btn.primary { background:#0f766e; border-color:#14b8a6; color:#fff; }
  .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(170px,1fr)); gap:10px; margin-bottom:12px; }
  .card { background:var(--card); border:1px solid var(--bd); border-radius:8px; padding:14px 16px; margin-bottom:12px; }
  .label { font-size:11px; text-transform:uppercase; letter-spacing:0.6px; color:var(--mut); margin-bottom:6px; }
  .val { font-size:18px; font-weight:600; font-family:ui-monospace,SFMono-Regular,Menlo,monospace; }
  .sub { font-size:11px; color:var(--mut); margin-top:4px; }
  pre { margin:0; background:#0b0e13; border:1px solid var(--bd); border-radius:6px; padding:10px; overflow:auto; font-family:ui-monospace,Menlo,monospace; font-size:12px; white-space:pre-wrap; }
  .errbox pre { color:#fca5a5; }
</style>
</head>
<body>
  <div class="top">
    <div class="title"><span>Build Inspector</span>${statusPill}</div>
    <div class="actions">
      <button class="btn primary" id="runBtn">Run</button>
      <button class="btn" id="dbgBtn">Debug</button>
      <button class="btn" id="refBtn">Refresh</button>
    </div>
  </div>
  <div class="grid">
    <div class="card"><div class="label">Binary Size</div><div class="val">${escHtml(formatBytes(report.binaryBytes))}</div><div class="sub">${escHtml(report.fileName)} · ${report.lines} lines</div></div>
    <div class="card"><div class="label">Compile</div><div class="val">${report.compileMs} ms</div><div class="sub">Native build</div></div>
    <div class="card"><div class="label">Run</div><div class="val">${report.runMs !== null ? `${report.runMs} ms` : "—"}</div><div class="sub">${escHtml(report.target)}</div></div>
  </div>
  ${errorBlock}
  ${runPreview}
  <script>
    const vscode = acquireVsCodeApi();
    document.getElementById("runBtn").onclick = () => vscode.postMessage({ type: "run" });
    document.getElementById("dbgBtn").onclick = () => vscode.postMessage({ type: "debug" });
    document.getElementById("refBtn").onclick = () => vscode.postMessage({ type: "refresh" });
  </script>
</body>
</html>`;
}

module.exports = { detectHostTarget, analyzeQuantBitFile, renderInspectorHtml };
