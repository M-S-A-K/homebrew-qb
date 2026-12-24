"use strict";

const cp = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const TARGETS = [
  { id: "macos-arm64", label: "macOS ARM64", group: "Desktop", ext: "" },
  { id: "linux-arm64", label: "Linux ARM64", group: "Desktop / Server", ext: "" },
  { id: "linux-x64", label: "Linux x86-64", group: "Desktop / Server", ext: "" },
  { id: "win-x64", label: "Windows x64", group: "Desktop / Server", ext: ".exe" },
  { id: "linux-riscv64", label: "Linux RISC-V 64", group: "Server / Embedded", ext: "" },
  { id: "wasm32", label: "WebAssembly", group: "Web", ext: ".wasm" },
  { id: "freestanding-arm64", label: "Freestanding ARM64", group: "Embedded", ext: ".bin" },
  { id: "freestanding-x64", label: "Freestanding x86-64", group: "Embedded", ext: ".bin" },
  { id: "freestanding-riscv64", label: "Freestanding RISC-V 64", group: "Embedded", ext: ".bin" },
  { id: "freestanding-rv32", label: "Freestanding RV32IM", group: "Embedded", ext: ".bin" }
];

function detectHostTarget() {
  if (process.platform === "darwin" && process.arch === "arm64") return "macos-arm64";
  if (process.platform === "win32") return "win-x64";
  if (process.platform === "linux" && process.arch === "arm64") return "linux-arm64";
  if (process.platform === "linux" && process.arch === "riscv64") return "linux-riscv64";
  return "linux-x64";
}

function getTargetMeta(targetId) {
  return TARGETS.find((t) => t.id === targetId) || TARGETS.find((t) => t.id === detectHostTarget()) || TARGETS[0];
}

function escHtml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatBytes(n) {
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(2)} KB (${n.toLocaleString()} B)`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB (${n.toLocaleString()} B)`;
}

function analyzeQuantBitFile(qbqExe, filePath, requestedTarget) {
  const hostTarget = detectHostTarget();
  const meta = getTargetMeta(requestedTarget || hostTarget);
  const target = meta.id;
  const isHost = target === hostTarget;
  const nonce = `${process.pid}_${Date.now()}`;
  const outPath = path.join(os.tmpdir(), `qb_build_${nonce}${meta.ext}`);

  const buildArgs = isHost ? [filePath, outPath] : ["--target", target, filePath, outPath];
  const t0 = Date.now();
  const comp = cp.spawnSync(qbqExe, buildArgs, { cwd: path.dirname(filePath), encoding: "utf8", timeout: 20000 });
  const compileMs = Date.now() - t0;

  let binaryBytes = 0;
  let runMs = null;
  let runExit = null;
  let runOut = "";
  let errorMsg = "";
  let qstmcStats = "";
  let checkStatus = "";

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
      } else {
        runOut = `(cross-compiled for ${meta.label}; execution skipped on host ${hostTarget})`;
      }
    } catch (e) {
      errorMsg = e && e.message ? e.message : String(e);
    }
  } else {
    errorMsg = (comp.stderr || comp.stdout || `Build failed with status ${comp.status}`).trim();
  }

  // Lightweight static & memory analysis summary
  try {
    const chkArgs = isHost ? ["check", "--json", filePath] : ["check", "--json", "--target", target, filePath];
    const chk = cp.spawnSync(qbqExe, chkArgs, { cwd: path.dirname(filePath), encoding: "utf8", timeout: 8000 });
    const rawChk = (chk.stdout || "").trim();
    if (rawChk) {
      try {
        const parsed = JSON.parse(rawChk);
        const errs = Array.isArray(parsed.diagnostics) ? parsed.diagnostics.filter((d) => d.severity === 1).length : 0;
        const warns = Array.isArray(parsed.diagnostics) ? parsed.diagnostics.filter((d) => d.severity === 2).length : 0;
        checkStatus = `${errs} error(s), ${warns} warning(s)`;
      } catch (_) {
        checkStatus = chk.status === 0 ? "OK" : "Diagnostics reported";
      }
    }
    const qsOut = path.join(os.tmpdir(), `qb_qs_${nonce}${meta.ext}`);
    const qsArgs = isHost
      ? ["--auto-mem", "--qstmc-stats", filePath, qsOut]
      : ["--auto-mem", "--qstmc-stats", "--target", target, filePath, qsOut];
    const qs = cp.spawnSync(qbqExe, qsArgs, { cwd: path.dirname(filePath), encoding: "utf8", timeout: 10000 });
    const combined = `${qs.stdout || ""}\n${qs.stderr || ""}`;
    const statLine = combined.split("\n").find((l) => l.includes("[q-stmc]"));
    if (statLine) qstmcStats = statLine.replace(/\[q-stmc\]\s*/i, "Memory pass: ").trim();
    else if (qs.status !== 0) qstmcStats = (combined.trim().split("\n")[0] || "Memory check failed").slice(0, 220);
    try { if (fs.existsSync(qsOut)) fs.unlinkSync(qsOut); } catch (_) {}
  } catch (_) {}

  try { if (fs.existsSync(outPath)) fs.unlinkSync(outPath); } catch (_) {}

  const srcText = fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf8") : "";
  const lines = srcText ? srcText.split("\n").length : 0;

  return {
    ok: comp.status === 0 && binaryBytes > 0,
    fileName: path.basename(filePath),
    filePath,
    lines,
    target,
    targetLabel: meta.label,
    isHost,
    compileMs,
    binaryBytes,
    runMs,
    runExit,
    runOut,
    errorMsg,
    checkStatus,
    qstmcStats
  };
}

function renderInspectorHtml(report) {
  const statusPill = report.ok
    ? `<span class="pill ok">${report.isHost ? "VERIFIED" : "CROSS-BUILT"}</span>`
    : `<span class="pill err">FAILED</span>`;

  const targetOptions = TARGETS.map((t) =>
    `<option value="${escHtml(t.id)}"${t.id === report.target ? " selected" : ""}>${escHtml(t.id)} — ${escHtml(t.label)}</option>`
  ).join("");

  const errorBlock = report.errorMsg
    ? `<div class="card errbox"><div class="label">Diagnostics</div><pre>${escHtml(report.errorMsg)}</pre></div>`
    : "";

  const memBlock = (report.qstmcStats || report.checkStatus)
    ? `<div class="card"><div class="label">Static &amp; Memory Check</div>${
        report.checkStatus ? `<div class="sub" style="margin-bottom:6px">Check: <strong>${escHtml(report.checkStatus)}</strong></div>` : ""
      }${report.qstmcStats ? `<pre>${escHtml(report.qstmcStats)}</pre>` : ""}</div>`
    : "";

  const runPreview = report.ok
    ? `<div class="card"><div class="label">${report.isHost ? `Output (exit ${report.runExit !== null ? report.runExit : 0})` : "Cross-Compile Status"}</div><pre>${escHtml(report.runOut || "(no stdout)")}</pre></div>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<style>
  :root { --bg:#0d1015; --card:#141922; --bd:#262f3d; --fg:#e6edf3; --mut:#8b949e; --acc:#2dd4bf; }
  * { box-sizing:border-box; }
  body { margin:0; padding:18px; background:var(--bg); color:var(--fg); font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif; font-size:13px; }
  .top { display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:10px; margin-bottom:14px; }
  .title { font-size:15px; font-weight:600; display:flex; align-items:center; gap:10px; }
  .pill { font-size:11px; padding:3px 9px; border-radius:999px; font-weight:600; }
  .pill.ok { background:rgba(45,212,191,.14); color:#5eead4; border:1px solid rgba(45,212,191,.35); }
  .pill.err { background:rgba(248,113,113,.14); color:#fca5a5; border:1px solid rgba(248,113,113,.35); }
  .actions { display:flex; flex-wrap:wrap; gap:8px; align-items:center; }
  select { background:#1b222e; color:var(--fg); border:1px solid var(--bd); padding:5px 8px; border-radius:6px; font-size:12px; }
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
    <div class="title"><span>Build &amp; Memory Inspector</span>${statusPill}</div>
    <div class="actions">
      <select id="tgtSel" title="Select Compilation Target">${targetOptions}</select>
      <button class="btn primary" id="runBtn">Run</button>
      <button class="btn" id="dbgBtn">Debug</button>
      <button class="btn" id="flowBtn">Flow</button>
      <button class="btn" id="refBtn">Refresh</button>
    </div>
  </div>
  <div class="grid">
    <div class="card"><div class="label">Binary Size</div><div class="val">${escHtml(formatBytes(report.binaryBytes))}</div><div class="sub">${escHtml(report.fileName)} · ${report.lines} lines</div></div>
    <div class="card"><div class="label">Compile</div><div class="val">${report.compileMs} ms</div><div class="sub">${escHtml(report.target)}</div></div>
    <div class="card"><div class="label">${report.isHost ? "Run" : "Mode"}</div><div class="val">${report.isHost ? (report.runMs !== null ? `${report.runMs} ms` : "—") : "Cross"}</div><div class="sub">${escHtml(report.targetLabel || report.target)}</div></div>
  </div>
  ${memBlock}
  ${errorBlock}
  ${runPreview}
  <script>
    const vscode = acquireVsCodeApi();
    document.getElementById("tgtSel").onchange = (e) => vscode.postMessage({ type: "target", target: e.target.value });
    document.getElementById("runBtn").onclick = () => vscode.postMessage({ type: "run" });
    document.getElementById("dbgBtn").onclick = () => vscode.postMessage({ type: "debug" });
    document.getElementById("flowBtn").onclick = () => vscode.postMessage({ type: "flow" });
    document.getElementById("refBtn").onclick = () => vscode.postMessage({ type: "refresh" });
  </script>
</body>
</html>`;
}

module.exports = { TARGETS, detectHostTarget, analyzeQuantBitFile, renderInspectorHtml };
