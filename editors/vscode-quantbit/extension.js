"use strict";

const cp = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { registerNextLevelFeatures } = require("./qb-ide-features");

let _vscode = null;
try {
  _vscode = require("vscode");
} catch (_) {
  // Loaded in standalone Node.js (tests must pass vscodeOverride to activate)
}

let _activeVscode = null;

function resolveQbqPath(rawPath, vscodeApi) {
  const vs = vscodeApi || _activeVscode;
  const p = rawPath && String(rawPath).trim() ? String(rawPath).trim() : "qbq";
  if (p.includes("/") || p.includes("\\")) {
    return path.resolve(p);
  }
  const cands = [];
  try {
    const realDir = fs.realpathSync(__dirname);
    cands.push(path.resolve(realDir, "..", "..", "build", "qbq"));
    cands.push(path.resolve(realDir, "..", "..", "build", "qbq.exe"));
  } catch (_) {}
  const folders = vs && vs.workspace && Array.isArray(vs.workspace.workspaceFolders)
    ? vs.workspace.workspaceFolders : [];
  for (const f of folders) {
    const root = f && f.uri && f.uri.fsPath ? f.uri.fsPath : "";
    if (root) {
      cands.push(path.join(root, "build", "qbq"));
      cands.push(path.join(root, "qb-engine", "build", "qbq"));
    }
  }
  const home = process.env.HOME || process.env.USERPROFILE || "";
  if (home) {
    cands.push(path.join(home, ".local", "bin", "qbq"));
    cands.push(path.join(home, ".local", "bin", "qbq.exe"));
    cands.push(path.join(home, ".quantbit", "bin", "qbq"));
    cands.push(path.join(home, ".quantbit", "bin", "qbq.exe"));
  }
  cands.push("/usr/local/bin/qbq", "/opt/homebrew/bin/qbq");
  for (const c of cands) {
    try { if (fs.existsSync(c)) return c; } catch (_) {}
  }
  return p;
}

class QuantBitLspClient {
  constructor(qbqPath, onDiagnostics) {
    this.qbqPath = resolveQbqPath(qbqPath);
    this.onDiagnostics = typeof onDiagnostics === "function" ? onDiagnostics : () => {};
    this.proc = null;
    this.nextId = 1;
    this.pending = new Map();
    this.buf = Buffer.alloc(0);
    this.started = false;
    this.stopping = false;
  }

  _sendPayload(obj) {
    if (!this.proc || !this.proc.stdin || !this.proc.stdin.writable) {
      return false;
    }
    const body = JSON.stringify(obj);
    const byteLen = Buffer.byteLength(body, "utf8");
    const frame = `Content-Length: ${byteLen}\r\n\r\n${body}`;
    this.proc.stdin.write(frame, "utf8");
    return true;
  }

  sendNotification(method, params) {
    this._sendPayload({ jsonrpc: "2.0", method, params });
  }

  sendRequest(method, params) {
    return new Promise((resolve, reject) => {
      if (!this.proc || !this.proc.stdin || !this.proc.stdin.writable) {
        reject(new Error("qbq lsp process is not running"));
        return;
      }
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });
      if (!this._sendPayload({ jsonrpc: "2.0", id, method, params })) {
        this.pending.delete(id);
        reject(new Error("failed to write LSP request"));
      }
    });
  }

  _onStdoutChunk(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]);
    while (true) {
      const sepCrlf = this.buf.indexOf("\r\n\r\n");
      const sepLf = this.buf.indexOf("\n\n");
      let sepIdx = -1;
      let sepLen = 0;
      if (sepCrlf !== -1 && (sepLf === -1 || sepCrlf < sepLf)) {
        sepIdx = sepCrlf;
        sepLen = 4;
      } else if (sepLf !== -1) {
        sepIdx = sepLf;
        sepLen = 2;
      }
      if (sepIdx === -1) break;

      const headerStr = this.buf.slice(0, sepIdx).toString("ascii");
      const m = /content-length:\s*(\d+)/i.exec(headerStr);
      if (!m) {
        this.buf = this.buf.slice(sepIdx + sepLen);
        continue;
      }
      const contentLen = parseInt(m[1], 10);
      const bodyStart = sepIdx + sepLen;
      const bodyEnd = bodyStart + contentLen;
      if (this.buf.length < bodyEnd) break;

      const bodyStr = this.buf.slice(bodyStart, bodyEnd).toString("utf8");
      this.buf = this.buf.slice(bodyEnd);
      this._handleMessage(bodyStr);
    }
  }

  _handleMessage(bodyStr) {
    let msg;
    try {
      msg = JSON.parse(bodyStr);
    } catch (_) {
      return;
    }
    if (Object.prototype.hasOwnProperty.call(msg, "id") && msg.id !== null && msg.id !== undefined && !msg.method) {
      const entry = this.pending.get(msg.id);
      if (entry) {
        this.pending.delete(msg.id);
        if (msg.error) {
          entry.reject(new Error(msg.error.message || "LSP error"));
        } else {
          entry.resolve(msg.result);
        }
      }
      return;
    }
    if (msg.method === "textDocument/publishDiagnostics" && msg.params) {
      this.onDiagnostics(msg.params);
    }
  }

  _rejectAllPending(err) {
    for (const entry of this.pending.values()) {
      entry.reject(err);
    }
    this.pending.clear();
  }

  async start() {
    if (this.started && this.proc) return;
    this.stopping = false;
    this.buf = Buffer.alloc(0);
    this.proc = cp.spawn(this.qbqPath, ["lsp"], {
      stdio: ["pipe", "pipe", "pipe"]
    });
    this.proc.stdout.on("data", (chunk) => this._onStdoutChunk(chunk));
    this.proc.on("error", (err) => {
      this.started = false;
      this._rejectAllPending(err);
    });
    this.proc.on("exit", (code) => {
      this.started = false;
      this.proc = null;
      if (!this.stopping) {
        this._rejectAllPending(new Error(`qbq lsp exited with code ${code}`));
      } else {
        this._rejectAllPending(new Error("qbq lsp stopped"));
      }
    });

    const initResult = await this.sendRequest("initialize", {
      processId: process.pid,
      rootUri: null,
      capabilities: {
        textDocument: {
          synchronization: { didSave: true },
          publishDiagnostics: {},
          documentSymbol: {},
          hover: {},
          completion: {}
        }
      }
    });
    this.started = true;
    this.sendNotification("initialized", {});
    return initResult;
  }

  didOpen(uri, text, version = 1) {
    this.sendNotification("textDocument/didOpen", {
      textDocument: {
        uri,
        languageId: "quantbit",
        version,
        text
      }
    });
  }

  didChange(uri, text, version) {
    this.sendNotification("textDocument/didChange", {
      textDocument: { uri, version },
      contentChanges: [{ text }]
    });
  }

  didSave(uri, text) {
    this.sendNotification("textDocument/didSave", {
      textDocument: { uri },
      text
    });
  }

  documentSymbol(uri) {
    return this.sendRequest("textDocument/documentSymbol", {
      textDocument: { uri }
    });
  }

  hover(uri, line, character) {
    return this.sendRequest("textDocument/hover", {
      textDocument: { uri },
      position: { line, character }
    });
  }

  completion(uri, line, character) {
    return this.sendRequest("textDocument/completion", {
      textDocument: { uri },
      position: { line, character }
    });
  }

  definition(uri, line, character) {
    return this.sendRequest("textDocument/definition", {
      textDocument: { uri },
      position: { line, character }
    });
  }

  signatureHelp(uri, line, character) {
    return this.sendRequest("textDocument/signatureHelp", {
      textDocument: { uri },
      position: { line, character }
    });
  }

  inlayHint(uri, range) {
    return this.sendRequest("textDocument/inlayHint", {
      textDocument: { uri },
      range: range || { start: { line: 0, character: 0 }, end: { line: 99999, character: 0 } }
    });
  }

  codeLens(uri) {
    return this.sendRequest("textDocument/codeLens", {
      textDocument: { uri }
    });
  }

  codeAction(uri, range, diagnostics) {
    return this.sendRequest("textDocument/codeAction", {
      textDocument: { uri },
      range,
      context: { diagnostics: diagnostics || [] }
    });
  }

  flowSvg(uri) {
    return this.sendRequest("quantbit/flowSvg", { textDocument: { uri } });
  }

  fnFlowSvg(uri, name) {
    return this.sendRequest("quantbit/fnFlowSvg", { textDocument: { uri }, name });
  }

  flowAscii(uri, name) {
    return this.sendRequest("quantbit/flowAscii", { textDocument: { uri }, name: name || "" });
  }

  references(uri, line, character) {
    return this.sendRequest("textDocument/references", {
      textDocument: { uri },
      position: { line, character },
      context: { includeDeclaration: true }
    });
  }

  rename(uri, line, character, newName) {
    return this.sendRequest("textDocument/rename", {
      textDocument: { uri },
      position: { line, character },
      newName
    });
  }

  docCard(symbol) {
    return this.sendRequest("quantbit/docCard", { symbol });
  }

  async shutdown() {
    if (!this.proc) return;
    this.stopping = true;
    const proc = this.proc;
    try {
      await Promise.race([
        this.sendRequest("shutdown", null),
        new Promise((resolve) => setTimeout(resolve, 1500))
      ]);
      this.sendNotification("exit", null);
    } catch (_) {
      // Ignore errors during shutdown
    }
    await new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolve();
      };
      proc.once("exit", finish);
      setTimeout(() => {
        try {
          proc.kill();
        } catch (_) {}
        finish();
      }, 1000);
    });
    this.proc = null;
    this.started = false;
  }
}

function toVscodeRange(vscode, r) {
  const sLine = r && r.start && typeof r.start.line === "number" ? r.start.line : 0;
  const sChar = r && r.start && typeof r.start.character === "number" ? r.start.character : 0;
  const eLine = r && r.end && typeof r.end.line === "number" ? r.end.line : sLine;
  const eChar = r && r.end && typeof r.end.character === "number" ? r.end.character : sChar + 1;
  return new vscode.Range(new vscode.Position(sLine, sChar), new vscode.Position(eLine, eChar));
}

function mapSymbolKind(vscode, lspKind) {
  const sk = vscode.SymbolKind || {};
  switch (lspKind) {
    case 5: return sk.Class !== undefined ? sk.Class : 4;
    case 10: return sk.Enum !== undefined ? sk.Enum : 9;
    case 11: return sk.Interface !== undefined ? sk.Interface : 10;
    case 12: return sk.Function !== undefined ? sk.Function : 11;
    case 23: return sk.Struct !== undefined ? sk.Struct : 22;
    default: return sk.Variable !== undefined ? sk.Variable : 12;
  }
}

function mapCompletionKind(vscode, lspKind) {
  const ck = vscode.CompletionItemKind || {};
  switch (lspKind) {
    case 3: return ck.Function !== undefined ? ck.Function : 2;
    case 5: return ck.Field !== undefined ? ck.Field : 4;
    case 7: return ck.Class !== undefined ? ck.Class : 6;
    case 14: return ck.Keyword !== undefined ? ck.Keyword : 13;
    case 22: return ck.Struct !== undefined ? ck.Struct : 21;
    default: return ck.Text !== undefined ? ck.Text : 0;
  }
}

function mapDiagnosticSeverity(vscode, lspSev) {
  const ds = vscode.DiagnosticSeverity || { Error: 0, Warning: 1, Information: 2, Hint: 3 };
  if (lspSev === 2) return ds.Warning !== undefined ? ds.Warning : 1;
  if (lspSev === 3) return ds.Information !== undefined ? ds.Information : 2;
  if (lspSev === 4) return ds.Hint !== undefined ? ds.Hint : 3;
  return ds.Error !== undefined ? ds.Error : 0;
}

function escHtml(s) {
  return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function renderDocCardHtml(card) {
  const exHtml = (card.examples || []).map((ex, idx) =>
    `<div class="card"><div class="ex-hdr"><span class="ex-title">${escHtml(ex.title)}</span><button class="cp-btn" data-idx="${idx}">Copy</button></div><pre><code id="ex-${idx}">${escHtml(ex.code)}</code></pre></div>`
  ).join("");
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    body{background:#0f1115;color:#e5e7eb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;padding:24px;line-height:1.55;max-width:820px;margin:0 auto}
    .hdr{display:flex;align-items:center;justify-content:space-between;gap:12px;padding-bottom:12px;border-bottom:1px solid #242834}
    .badge{background:#181b22;border:1px solid #2e3442;color:#cbd5e1;padding:3px 10px;border-radius:5px;font-family:ui-monospace,Menlo,monospace;font-size:11px}
    h1{margin:0;font-size:18px;font-weight:600;color:#f8fafc}
    p.sum{color:#9ca3af;margin:12px 0 18px;font-size:13.5px}
    .svg-box{margin:14px 0 22px;overflow-x:auto}
    .card{background:#151820;border:1px solid #252a36;border-radius:8px;padding:12px 14px;margin-bottom:12px}
    .ex-hdr{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px}
    .ex-title{font-size:11.5px;font-weight:600;color:#93c5fd;font-family:ui-monospace,Menlo,monospace}
    .cp-btn{background:#1f2430;color:#cbd5e1;border:1px solid #2e3442;border-radius:4px;padding:2px 8px;font-size:11px;cursor:pointer}
    .cp-btn:hover{background:#2a3040}
    pre{margin:0;background:#0b0d11;padding:12px;border-radius:6px;overflow-x:auto;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;color:#f1f5f9;border:1px solid #1e222c}
  </style></head><body>
    <div class="hdr"><h1>${escHtml(card.title)}</h1><span class="badge">${escHtml(card.badge)}</span></div>
    <p class="sum">${escHtml(card.summary)}</p>
    <div class="svg-box">${card.svg || ""}</div>
    ${exHtml}
    <script>
      document.querySelectorAll('.cp-btn').forEach(b=>{
        b.onclick=()=>{const c=document.getElementById('ex-'+b.dataset.idx);if(c&&navigator.clipboard){navigator.clipboard.writeText(c.textContent);b.textContent='Copied';setTimeout(()=>b.textContent='Copy',1200)}};
      });
    </script>
  </body></html>`;
}

function renderFlowHtml(svg, initialFn) {
  const fnLabel = initialFn ? escHtml(initialFn) : "";
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    :root{--bg:#0b0d11;--bar:#12151c;--bdr:#242834;--txt:#e5e7eb;--mut:#8b93a6;--btn:#181c26;--btnh:#222838}
    body.light{--bg:#f8fafc;--bar:#ffffff;--bdr:#e2e8f0;--txt:#0f172a;--mut:#475569;--btn:#f1f5f9;--btnh:#e2e8f0}
    body.cyber{--bg:#060914;--bar:#0c1226;--bdr:#1e2b4d;--txt:#e0f2fe;--mut:#7dd3fc;--btn:#111a36;--btnh:#1b2952}
    body.emerald{--bg:#07110e;--bar:#0c1c17;--bdr:#1b382e;--txt:#ecfdf5;--mut:#6ee7b7;--btn:#112921;--btnh:#193d31}
    *{box-sizing:border-box}html,body{margin:0;height:100vh;background:var(--bg);color:var(--txt);font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;overflow:hidden;user-select:none;-webkit-user-select:none}
    .app{display:flex;flex-direction:column;height:100vh}
    .bar{display:flex;align-items:center;gap:6px;padding:6px 10px;background:var(--bar);border-bottom:1px solid var(--bdr);flex-wrap:wrap}
    .brand{font-family:ui-monospace,Menlo,monospace;font-size:11px;font-weight:700;margin-right:3px}
    .crumb{display:inline-flex;align-items:center;gap:6px;font-family:ui-monospace,Menlo,monospace;font-size:11px;color:#93c5fd}
    input.srch{background:var(--bg);color:var(--txt);border:1px solid var(--bdr);border-radius:5px;padding:3px 8px;font-size:11.5px;width:140px;outline:none}
    .sp{flex:1}.btn{background:var(--btn);color:var(--txt);border:1px solid var(--bdr);border-radius:5px;padding:3px 8px;font-size:11px;cursor:pointer;font-family:inherit}
    .btn:hover{background:var(--btnh)}.btn.on{border-color:#3b82f6;color:#60a5fa}.btn.pri{background:#2563eb;border-color:#2563eb;color:#fff}
    .stage{flex:1;position:relative;overflow:hidden;cursor:grab;user-select:none;-webkit-user-select:none}
    .stage.drag{cursor:grabbing}#vp{position:absolute;left:0;top:0;transform-origin:0 0;will-change:transform}
    .insp{display:flex;align-items:center;gap:8px;padding:6px 12px;background:var(--bar);border-top:1px solid var(--bdr);font-size:11.5px;min-height:38px;flex-wrap:wrap}
    .chip{display:inline-flex;align-items:center;padding:2px 6px;border-radius:4px;background:var(--btn);border:1px solid var(--bdr);font-family:ui-monospace,Menlo,monospace;font-size:10.5px;cursor:pointer}
    .chip.up{border-color:#f59e0b;color:#f59e0b}.chip.dn{border-color:#3b82f6;color:#3b82f6}
    .dim{opacity:.15 !important}.hi-sel .qb-card{stroke:#f8fafc !important;stroke-width:2px !important}
    body.light .qb-bg{fill:#f8fafc}body.light .qb-card{fill:#ffffff;stroke:#cbd5e1}body.light .qb-name,body.light .qb-title{fill:#0f172a}body.light .qb-sig,body.light .qb-sub,body.light .qb-leg,body.light .qb-meta{fill:#475569}body.light .qb-sep{stroke:#e2e8f0}
    body.cyber .qb-bg{fill:#070b18}body.cyber .qb-card{fill:#0f172a;stroke:#1e3a5f}body.cyber .qb-sep{stroke:#1e2b4d}
    body.emerald .qb-bg{fill:#07120e}body.emerald .qb-card{fill:#0d211a;stroke:#1f4739}body.emerald .qb-sep{stroke:#1b382e}
  </style></head><body><div class="app">
    <div class="bar">
      <span class="brand">QUANTBIT FLOW</span>
      <span class="crumb" id="crumb">${fnLabel ? '<button class="btn" id="backBtn">&larr; Overview</button> / ' + fnLabel + '()' : 'File Overview'}</span>
      <input class="srch" id="srch" placeholder="Filter (/)..." />
      <button class="btn on" data-flt="all">All</button><button class="btn" data-flt="flow">Flow</button><button class="btn" data-flt="vars">Vars</button><button class="btn" data-flt="types">Types</button><button class="btn" data-flt="imports">Imports</button><button class="btn" data-flt="attrs">@Attrs</button>
      <button class="btn" id="zOut">-</button><button class="btn" id="zFit">Fit</button><button class="btn" id="zIn">+</button>
      <button class="btn" id="themeBtn">Theme: Graphite</button>
      <span class="sp"></span>
      <button class="btn" id="cpImg">Copy Image</button>
      <button class="btn" id="cpMmd">Mermaid</button>
      <button class="btn" id="cpJson">LLM JSON</button>
      <button class="btn" id="cpAsc">ASCII</button>
      <button class="btn" id="dlPng">Download PNG</button>
      <button class="btn pri" id="dlSvg">Download SVG</button>
    </div>
    <div class="stage" id="stage"><div id="vp">${svg || '<div style="padding:24px;color:#8b93a6;font-family:ui-monospace,Menlo,monospace;font-size:12px;text-align:center">Open any .qb file to render its live architecture &amp; function flowcharts.</div>'}</div></div>
    <div class="insp" id="insp"></div>
  </div><script>
    const vscodeApi = typeof acquireVsCodeApi === 'function' ? acquireVsCodeApi() : null;
    const vp = document.getElementById('vp'), stage = document.getElementById('stage'), insp = document.getElementById('insp'), crumb = document.getElementById('crumb');
    let svg, nodes = [], edges = [], byId = new Map(), sc = 1, tx = 0, ty = 0, drag = false, dx = 0, dy = 0, sel = null, flt = 'all';
    let curFn = ${JSON.stringify(initialFn || null)};
    function applyT(){ vp.style.transform = 'translate('+tx+'px,'+ty+'px) scale('+sc+')'; }
    function fit(){ if(!svg) return; const r=stage.getBoundingClientRect(), w=svg.viewBox.baseVal.width||800, h=svg.viewBox.baseVal.height||500; sc=Math.min(1.12,Math.max(.18,(r.width-24)/w),Math.max(.18,(r.height-24)/h)); tx=Math.round((r.width-w*sc)/2); ty=Math.round((r.height-h*sc)/2); applyT(); }
    function jumpLine(ln){ if(vscodeApi) vscodeApi.postMessage({ type: 'jump', line: Math.max(0, ln - 1) }); }
    function applyFlt(){ if(curFn||flt==='all') return; nodes.forEach(n=>{ const k=n.dataset.kind; const ok=(flt==='flow'&&(k==='ENTRY'||k==='FN'||k==='ATTR FN'||k==='METHOD'))||(flt==='vars'&&(k==='VAR'||k==='CONST'))||(flt==='types'&&k==='TYPE')||(flt==='imports'&&k==='IMPORT')||(flt==='attrs'&&!!n.dataset.cap); n.classList.toggle('dim',!ok); }); edges.forEach(e=>e.classList.toggle('dim',flt!=='flow'||e.dataset.ekind==='2')); }
    function clearSel(){ sel=null; nodes.forEach(n=>n.classList.remove('dim','hi-sel')); edges.forEach(e=>{ e.classList.remove('dim'); e.style.stroke=''; e.style.strokeWidth=''; }); applyFlt(); insp.innerHTML = curFn ? '<span style="color:var(--mut)">Function CFG (Vars, Decisions, Loops, Returns) · Click step to jump</span>' : '<span style="color:var(--mut)">Click node to trace · Double-click fn to open internal Flowchart (CFG)</span>'; }
    function bindSvg(){
      svg = vp.querySelector('svg'); nodes = svg ? [...svg.querySelectorAll('.qb-node')] : []; edges = svg ? [...svg.querySelectorAll('.qb-edge')] : [];
      byId = new Map(nodes.map(n => [n.dataset.id, n]));
      function escH(s){return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');}
      crumb.innerHTML = curFn ? '<button class="btn" id="backBtn">&larr; Overview</button> / '+escH(curFn)+'()' : 'File Overview';
      const bb = document.getElementById('backBtn'); if(bb) bb.onclick = () => { if(vscodeApi) vscodeApi.postMessage({ type: 'showFileFlow' }); };
      nodes.forEach(n => {
        n.onclick = () => selectNode(n.dataset.id);
        n.ondblclick = () => {
          if(!curFn && n.dataset.drill === '1' && vscodeApi) vscodeApi.postMessage({ type: 'drillFn', name: n.dataset.name });
          else jumpLine(parseInt(n.dataset.line||'1',10));
        };
      });
      clearSel(); setTimeout(fit, 20);
    }
    function selectNode(id){
      if(sel===id){ clearSel(); return; }
      sel=id; const n=byId.get(id); if(!n) return;
      const up=new Set(), dn=new Set();
      edges.forEach(e=>{ if(e.dataset.to===id) up.add(e.dataset.from); if(e.dataset.from===id) dn.add(e.dataset.to); });
      nodes.forEach(x=>{ const k=x.dataset.id===id||up.has(x.dataset.id)||dn.has(x.dataset.id); x.classList.toggle('dim',!k); x.classList.toggle('hi-sel',x.dataset.id===id); });
      edges.forEach(e=>{ const u=e.dataset.to===id, d=e.dataset.from===id; e.classList.toggle('dim',!u&&!d); if(u){ e.style.stroke='#f59e0b'; e.style.strokeWidth='2.2'; } else if(d){ e.style.stroke='#3b82f6'; e.style.strokeWidth='2.2'; } else { e.style.stroke=''; e.style.strokeWidth=''; } });
      const mk=(ids,c)=>[...ids].map(k=>'<span class="chip '+c+'" data-sel="'+k+'">'+(byId.get(k)?.dataset.name||k)+'</span>').join(' ');
      const drill = (!curFn && n.dataset.drill==='1') ? '<button class="btn pri" id="drillBtn">Open Function CFG</button>' : '';
      insp.innerHTML='<strong>'+n.dataset.name+'</strong>'+(n.dataset.cap?' <span class="chip">'+n.dataset.cap+'</span>':'')+(up.size?' Callers: '+mk(up,'up'):'')+(dn.size?' Calls: '+mk(dn,'dn'):'')+' <span class="sp"></span>'+drill+'<button class="btn" id="jmpBtn">L'+n.dataset.line+'</button><button class="btn" id="clrBtn">Clear</button>';
      document.getElementById('jmpBtn').onclick=()=>jumpLine(parseInt(n.dataset.line||'1',10));
      document.getElementById('clrBtn').onclick=clearSel;
      const db = document.getElementById('drillBtn'); if(db) db.onclick=()=>vscodeApi&&vscodeApi.postMessage({type:'drillFn',name:n.dataset.name});
      insp.querySelectorAll('[data-sel]').forEach(c=>c.onclick=()=>selectNode(c.dataset.sel));
    }
    window.addEventListener('message', e => { const m = e.data; if(m && m.type === 'updateSvg'){ curFn = m.fnName || null; vp.innerHTML = m.svg || ''; bindSvg(); } });
    window.addEventListener('resize', fit);
    document.getElementById('zIn').onclick=()=>{ sc=Math.min(3,sc*1.18); applyT(); };
    document.getElementById('zOut').onclick=()=>{ sc=Math.max(.25,sc/1.18); applyT(); };
    document.getElementById('zFit').onclick=fit;
    stage.addEventListener('wheel', e=>{ e.preventDefault(); sc=Math.max(.25,Math.min(3,sc*(e.deltaY<0?1.1:.91))); applyT(); }, {passive:false});
    stage.onmousedown=e=>{ if(e.target.closest('.qb-node')) return; e.preventDefault(); drag=true; stage.classList.add('drag'); dx=e.clientX-tx; dy=e.clientY-ty; };
    window.onmousemove=e=>{ if(!drag) return; tx=e.clientX-dx; ty=e.clientY-dy; applyT(); };
    window.onmouseup=()=>{ drag=false; stage.classList.remove('drag'); };
    document.querySelectorAll('[data-flt]').forEach(b=>b.onclick=()=>{ flt=b.dataset.flt; document.querySelectorAll('[data-flt]').forEach(x=>x.classList.toggle('on',x===b)); clearSel(); });
    document.getElementById('srch').oninput=e=>{ const q=e.target.value.trim().toLowerCase(); if(!q){ clearSel(); return; } nodes.forEach(n=>n.classList.toggle('dim',!(n.dataset.name+' '+n.dataset.cap+' '+n.dataset.sig).toLowerCase().includes(q))); edges.forEach(e=>e.classList.add('dim')); };
    const THEMES = [['', 'Graphite'], ['cyber', 'Cyber'], ['emerald', 'Emerald'], ['light', 'Light']];
    let themeIdx = 0;
    document.getElementById('themeBtn').onclick=e=>{ themeIdx=(themeIdx+1)%THEMES.length; document.body.classList.remove('cyber','emerald','light'); if(THEMES[themeIdx][0]) document.body.classList.add(THEMES[themeIdx][0]); e.target.textContent='Theme: '+THEMES[themeIdx][1]; };
    function exportSvgStr(){ return svg ? new XMLSerializer().serializeToString(svg) : ''; }
    function makePng(cb){ if(!svg) return; const s=exportSvgStr(),img=new Image(),u=URL.createObjectURL(new Blob([s],{type:'image/svg+xml'})); img.onload=()=>{ const c=document.createElement('canvas'); c.width=(svg.viewBox.baseVal.width||800)*2; c.height=(svg.viewBox.baseVal.height||500)*2; const x=c.getContext('2d'); x.scale(2,2); x.drawImage(img,0,0); URL.revokeObjectURL(u); cb(c); }; img.src=u; }
    document.getElementById('cpImg').onclick=()=>makePng(c=>c.toBlob(async b=>{ try{ await navigator.clipboard.write([new ClipboardItem({'image/png':b})]); if(vscodeApi) vscodeApi.postMessage({type:'notify',text:'Copied 2x PNG image to clipboard.'}); }catch(_){ if(vscodeApi) vscodeApi.postMessage({type:'savePng',dataUrl:c.toDataURL('image/png')}); } },'image/png'));
    document.getElementById('dlSvg').onclick=()=>{ if(vscodeApi) vscodeApi.postMessage({type:'saveFile',ext:'svg',data:exportSvgStr()}); };
    document.getElementById('dlPng').onclick=()=>makePng(c=>{ if(vscodeApi) vscodeApi.postMessage({type:'savePng',dataUrl:c.toDataURL('image/png')}); });
    document.getElementById('cpMmd').onclick=()=>{ const l=['flowchart TD']; nodes.forEach(n=>l.push('  N'+n.dataset.id+'["'+n.dataset.name+(n.dataset.cap?' '+n.dataset.cap:'')+'"]')); edges.forEach(e=>l.push('  N'+e.dataset.from+(e.dataset.ekind==='2'||e.dataset.ekind==='3'?' -.-> ':' --> ')+'N'+e.dataset.to)); const txt=l.join('\\n'); if(vscodeApi) vscodeApi.postMessage({type:'copy',label:'Mermaid',text:txt}); };
    document.getElementById('cpJson').onclick=()=>{ const g={format:'quantbit-flow-v3',view:curFn||'file',nodes:nodes.map(n=>({id:n.dataset.id,name:n.dataset.name,kind:n.dataset.kind,cap:n.dataset.cap,sig:n.dataset.sig,vars:+(n.dataset.vars||0),loops:+(n.dataset.loops||0),branches:+(n.dataset.branches||0),line:+n.dataset.line})),edges:edges.map(e=>({from:e.dataset.from,to:e.dataset.to,kind:+e.dataset.ekind}))}; if(vscodeApi) vscodeApi.postMessage({type:'copy',label:'LLM Flow JSON',text:JSON.stringify(g,null,2)}); };
    document.getElementById('cpAsc').onclick=()=>{ if(vscodeApi) vscodeApi.postMessage({type:'copyAscii',fnName:curFn||''}); };
    bindSvg();
  </script></body></html>`;
}

function formatDocumentWithQbq(vscode, qbqPath, doc) {
  return new Promise((resolve) => {
    const exe = resolveQbqPath(qbqPath);
    const text = doc.getText();
    let targetFile = doc.fileName;
    let tempFile = null;
    if (doc.isDirty || doc.isUntitled || !targetFile) {
      tempFile = path.join(os.tmpdir(), `qb_vscode_fmt_${process.pid}_${Date.now()}.qb`);
      try { fs.writeFileSync(tempFile, text, "utf8"); } catch (_) { resolve([]); return; }
      targetFile = tempFile;
    }
    const cleanup = () => {
      if (tempFile) { try { fs.unlinkSync(tempFile); } catch (_) {} }
    };
    cp.execFile(exe, ["fmt", targetFile], { encoding: "utf8", timeout: 8000 }, (err, stdout) => {
      cleanup();
      if (err || !stdout || stdout === text) { resolve([]); return; }
      const endPos = doc.positionAt ? doc.positionAt(text.length) : new vscode.Position(text.split("\n").length, 0);
      const startPos = doc.positionAt ? doc.positionAt(0) : new vscode.Position(0, 0);
      resolve([vscode.TextEdit.replace(new vscode.Range(startPos, endPos), stdout)]);
    });
  });
}

let activeClient = null;

async function activate(context, vscodeOverride) {
  const vscode = vscodeOverride || _vscode || require("vscode");
  const cfg = vscode.workspace && typeof vscode.workspace.getConfiguration === "function"
    ? vscode.workspace.getConfiguration("quantbit")
    : { get: (_k, d) => d };

  const qbqPath = cfg.get("qbqPath", "qbq");
  const enableLsp = cfg.get("enableLsp", true);
  const subs = (context && context.subscriptions) || [];

  subs.push(
    vscode.languages.registerDocumentFormattingEditProvider("quantbit", {
      provideDocumentFormattingEdits(doc) {
        return formatDocumentWithQbq(vscode, qbqPath, doc);
      }
    })
  );

  if (!enableLsp) {
    return { client: null };
  }

  const diagCollection = vscode.languages.createDiagnosticCollection("quantbit");
  subs.push(diagCollection);

  _activeVscode = vscode;
  let syncTimer = null;
  const client = new QuantBitLspClient(qbqPath, (params) => {
    if (!params || !params.uri) return;
    const uri = vscode.Uri.parse(params.uri);
    const list = Array.isArray(params.diagnostics) ? params.diagnostics : [];
    const diags = list.map((d) => {
      const range = toVscodeRange(vscode, d.range);
      const diag = new vscode.Diagnostic(range, d.message || "error", mapDiagnosticSeverity(vscode, d.severity));
      diag.source = d.source || "qbq";
      return diag;
    });
    diagCollection.set(uri, diags);
  });
  activeClient = client;

  subs.push({
    dispose: () => {
      if (activeClient === client) activeClient = null;
      client.shutdown();
    }
  });

  if (vscode.workspace) {
    if (typeof vscode.workspace.onDidOpenTextDocument === "function") {
      subs.push(vscode.workspace.onDidOpenTextDocument((doc) => {
        if (doc && doc.languageId === "quantbit" && client.started) {
          client.didOpen(doc.uri.toString(), doc.getText(), doc.version || 1);
        }
      }));
    }
    if (typeof vscode.workspace.onDidChangeTextDocument === "function") {
      subs.push(vscode.workspace.onDidChangeTextDocument((ev) => {
        const doc = ev && ev.document;
        if (doc && doc.languageId === "quantbit" && client.started) {
          client.didChange(doc.uri.toString(), doc.getText(), doc.version || 1);
          scheduleFlowSync(doc);
        }
      }));
    }
    if (typeof vscode.workspace.onDidSaveTextDocument === "function") {
      subs.push(vscode.workspace.onDidSaveTextDocument((doc) => {
        if (doc && doc.languageId === "quantbit" && client.started) {
          client.didSave(doc.uri.toString(), doc.getText());
        }
      }));
    }
    if (typeof vscode.workspace.onDidCloseTextDocument === "function") {
      subs.push(vscode.workspace.onDidCloseTextDocument((doc) => {
        if (doc && doc.languageId === "quantbit") {
          diagCollection.delete(doc.uri);
          if (client.started) client.sendNotification("textDocument/didClose", { textDocument: { uri: doc.uri.toString() } });
        }
      }));
    }
  }

  subs.push(
    vscode.languages.registerDocumentSymbolProvider("quantbit", {
      async provideDocumentSymbols(doc) {
        if (!client.started) return [];
        const res = await client.documentSymbol(doc.uri.toString());
        if (!Array.isArray(res)) return [];
        return res.map((s) => new vscode.DocumentSymbol(
          s.name || "",
          "",
          mapSymbolKind(vscode, s.kind),
          toVscodeRange(vscode, s.range),
          toVscodeRange(vscode, s.selectionRange || s.range)
        ));
      }
    }),
    vscode.languages.registerHoverProvider("quantbit", {
      async provideHover(doc, pos) {
        if (!client.started) return null;
        const res = await client.hover(doc.uri.toString(), pos.line, pos.character);
        if (!res || !res.contents) return null;
        const val = typeof res.contents === "string" ? res.contents : res.contents.value;
        if (!val) return null;
        const content = vscode.MarkdownString ? new vscode.MarkdownString(val) : val;
        return new vscode.Hover(content);
      }
    }),
    vscode.languages.registerCompletionItemProvider(
      "quantbit",
      {
        async provideCompletionItems(doc, pos) {
          if (!client.started) return [];
          const res = await client.completion(doc.uri.toString(), pos.line, pos.character);
          const items = Array.isArray(res) ? res : (res && Array.isArray(res.items) ? res.items : []);
          return items.map((it) => {
            const ci = new vscode.CompletionItem(it.label, mapCompletionKind(vscode, it.kind));
            if (it.detail) ci.detail = it.detail;
            if (it.documentation) {
              const docVal = typeof it.documentation === "string" ? it.documentation : it.documentation.value;
              if (docVal) ci.documentation = vscode.MarkdownString ? new vscode.MarkdownString(docVal) : docVal;
            }
            if (it.insertText) ci.insertText = it.insertText;
            return ci;
          });
        }
      },
      ".", ":", "@"
    )
  );

  async function openVisualDocPanel(symbol) {
    if (!client.started) return null;
    const card = await client.docCard(symbol);
    if (!card) return null;
    if (vscode.window && typeof vscode.window.createWebviewPanel === "function") {
      const panel = vscode.window.createWebviewPanel(
        "quantbitDocCard",
        `QuantBit Guide: ${symbol}`,
        (vscode.ViewColumn && vscode.ViewColumn.Beside) || 2,
        { enableScripts: true }
      );
      panel.webview.html = renderDocCardHtml(card);
    }
    return card;
  }

  let flowPanelRef = null;
  let flowViewRef = null;
  let lastFlowUri = "";

  function wireFlowWebview(webview) {
    if (!webview || typeof webview.onDidReceiveMessage !== "function") return;
    webview.onDidReceiveMessage(async (msg) => {
      if (!msg) return;
      if (msg.type === "jump" && vscode.window.activeTextEditor) {
        const p = new vscode.Position(msg.line || 0, 0);
        vscode.window.activeTextEditor.selection = new vscode.Selection(p, p);
        vscode.window.activeTextEditor.revealRange(new vscode.Range(p, p));
      } else if (msg.type === "drillFn" && msg.name) {
        const r = await client.fnFlowSvg(lastFlowUri, msg.name);
        if (r && r.svg) webview.postMessage({ type: "updateSvg", svg: r.svg, fnName: msg.name });
      } else if (msg.type === "showFileFlow") {
        const r = await client.flowSvg(lastFlowUri);
        if (r && r.svg) webview.postMessage({ type: "updateSvg", svg: r.svg, fnName: null });
      } else if (msg.type === "copyAscii" && vscode.env && vscode.env.clipboard) {
        const r = await client.flowAscii(lastFlowUri, msg.fnName || "");
        if (r && r.ascii) {
          await vscode.env.clipboard.writeText(r.ascii);
          if (vscode.window.showInformationMessage) vscode.window.showInformationMessage("Copied ASCII flowchart to clipboard.");
        }
      } else if (msg.type === "notify" && vscode.window.showInformationMessage) {
        vscode.window.showInformationMessage(msg.text || "Done.");
      } else if (msg.type === "copy" && vscode.env && vscode.env.clipboard) {
        await vscode.env.clipboard.writeText(msg.text || "");
        if (vscode.window.showInformationMessage) vscode.window.showInformationMessage(`Copied ${msg.label || "content"} to clipboard.`);
      } else if (msg.type === "saveFile" && typeof vscode.window.showSaveDialog === "function") {
        const uri = await vscode.window.showSaveDialog({ filters: { "SVG Vector": ["svg"] } });
        if (uri && uri.fsPath) fs.writeFileSync(uri.fsPath, msg.data || "", "utf8");
      } else if (msg.type === "savePng" && typeof vscode.window.showSaveDialog === "function") {
        const uri = await vscode.window.showSaveDialog({ filters: { "PNG Image": ["png"] } });
        if (uri && uri.fsPath && msg.dataUrl) {
          const b64 = String(msg.dataUrl).replace(/^data:image\/png;base64,/, "");
          fs.writeFileSync(uri.fsPath, Buffer.from(b64, "base64"));
        }
      }
    });
  }

  let readyPromise = null;
  let startError = "";

  function findActiveQbDoc() {
    const edDoc = vscode.window && vscode.window.activeTextEditor && vscode.window.activeTextEditor.document;
    if (edDoc && edDoc.languageId === "quantbit") return edDoc;
    const docs = (vscode.workspace && Array.isArray(vscode.workspace.textDocuments)) ? vscode.workspace.textDocuments : [];
    return docs.find((d) => d && d.languageId === "quantbit") || null;
  }

  async function ensureLspReady() {
    if (readyPromise) {
      try { await readyPromise; } catch (_) {}
    }
    return client.started;
  }

  async function syncActiveFlow(doc) {
    const ok = await ensureLspReady();
    const d = (doc && doc.languageId === "quantbit") ? doc : findActiveQbDoc();
    if (!ok || !d) return;
    lastFlowUri = d.uri.toString();
    client.didOpen(lastFlowUri, d.getText(), d.version || 1);
    const targetWebview = (flowViewRef && flowViewRef.webview) || (flowPanelRef && flowPanelRef.webview);
    if (!targetWebview) return;
    const res = await client.flowSvg(lastFlowUri);
    if (res && res.svg && typeof targetWebview.postMessage === "function") {
      targetWebview.postMessage({ type: "updateSvg", svg: res.svg, fnName: null });
    }
  }

  function scheduleFlowSync(doc) {
    if (!doc || doc.languageId !== "quantbit" || (!flowViewRef && !flowPanelRef)) return;
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = setTimeout(() => { syncActiveFlow(doc).catch(() => {}); }, 280);
  }

  if (vscode.window && typeof vscode.window.registerWebviewViewProvider === "function") {
    subs.push(vscode.window.registerWebviewViewProvider("quantbit.flowView", {
      async resolveWebviewView(webviewView) {
        flowViewRef = webviewView;
        webviewView.webview.options = { enableScripts: true };
        wireFlowWebview(webviewView.webview);
        const ok = await ensureLspReady();
        if (!ok) {
          webviewView.webview.html = `<body style="background:#0b0d11;color:#e5e7eb;font-family:ui-monospace,Menlo,monospace;padding:18px;font-size:12px">QuantBit Flow could not start <code>${escHtml(client.qbqPath)}</code>${startError ? ": " + escHtml(startError) : ""}. Set <b>quantbit.qbqPath</b> in Settings to your <code>build/qbq</code> binary and reload.</body>`;
          return;
        }
        const activeDoc = findActiveQbDoc();
        if (activeDoc) {
          lastFlowUri = activeDoc.uri.toString();
          client.didOpen(lastFlowUri, activeDoc.getText(), activeDoc.version || 1);
        }
        const res = lastFlowUri ? await client.flowSvg(lastFlowUri) : null;
        webviewView.webview.html = renderFlowHtml(res && res.svg ? res.svg : "", null);
      }
    }));
  }

  if (vscode.window && typeof vscode.window.onDidChangeActiveTextEditor === "function") {
    subs.push(vscode.window.onDidChangeActiveTextEditor((ed) => {
      if (ed && ed.document && ed.document.languageId === "quantbit") {
        syncActiveFlow(ed.document).catch(() => {});
      }
    }));
  }

  async function openFlowPanel(uriStr, fnName) {
    if (!client.started) return null;
    const activeDoc = vscode.window && vscode.window.activeTextEditor && vscode.window.activeTextEditor.document;
    if (uriStr) lastFlowUri = String(uriStr);
    else if (activeDoc && activeDoc.languageId === "quantbit") {
      lastFlowUri = activeDoc.uri.toString();
      client.didChange(lastFlowUri, activeDoc.getText(), activeDoc.version || 1);
    }
    const res = fnName ? await client.fnFlowSvg(lastFlowUri, fnName) : await client.flowSvg(lastFlowUri);
    if (!res || !res.svg) return null;
    const dockPos = (vscode.workspace && typeof vscode.workspace.getConfiguration === "function")
      ? vscode.workspace.getConfiguration("quantbit").get("flowDockPosition", "panel")
      : "panel";
    if (dockPos === "panel" && vscode.commands && typeof vscode.commands.executeCommand === "function") {
      try { await vscode.commands.executeCommand("quantbit.flowView.focus"); } catch (_) {}
      if (flowViewRef && flowViewRef.webview) {
        flowViewRef.webview.html = renderFlowHtml(res.svg, fnName || null);
        return res;
      }
    }
    if (vscode.window && typeof vscode.window.createWebviewPanel === "function") {
      if (!flowPanelRef) {
        flowPanelRef = vscode.window.createWebviewPanel(
          "quantbitFlowGraph",
          "QuantBit Live Flow Studio",
          (vscode.ViewColumn && vscode.ViewColumn.Beside) || 2,
          { enableScripts: true, retainContextWhenHidden: true }
        );
        flowPanelRef.onDidDispose(() => { flowPanelRef = null; });
        wireFlowWebview(flowPanelRef.webview);
      }
      flowPanelRef.webview.html = renderFlowHtml(res.svg, fnName || null);
      if (flowPanelRef.reveal) flowPanelRef.reveal();
    }
    return res;
  }

  if (typeof vscode.languages.registerDefinitionProvider === "function") {
    subs.push(vscode.languages.registerDefinitionProvider("quantbit", {
      async provideDefinition(doc, pos) {
        if (!client.started) return null;
        const res = await client.definition(doc.uri.toString(), pos.line, pos.character);
        if (!res || !res.uri) return null;
        if (String(res.uri).startsWith("qbdoc://quantbit/")) {
          const sym = String(res.uri).slice("qbdoc://quantbit/".length);
          await openVisualDocPanel(sym);
          return null;
        }
        if (vscode.Location) {
          return new vscode.Location(vscode.Uri.parse(res.uri), toVscodeRange(vscode, res.range));
        }
        return res;
      }
    }));
  }

  if (typeof vscode.languages.registerInlayHintsProvider === "function") {
    subs.push(vscode.languages.registerInlayHintsProvider("quantbit", {
      async provideInlayHints(doc, range) {
        if (!client.started) return [];
        const res = await client.inlayHint(doc.uri.toString(), range);
        if (!Array.isArray(res)) return [];
        return res.map((h) => {
          const pos = new vscode.Position(h.position.line, h.position.character);
          if (vscode.InlayHint) {
            const ih = new vscode.InlayHint(pos, h.label, h.kind);
            ih.paddingLeft = !!h.paddingLeft;
            ih.paddingRight = !!h.paddingRight;
            return ih;
          }
          return h;
        });
      }
    }));
  }

  if (typeof vscode.languages.registerCodeLensProvider === "function") {
    subs.push(vscode.languages.registerCodeLensProvider("quantbit", {
      async provideCodeLenses(doc) {
        if (!client.started) return [];
        const res = await client.codeLens(doc.uri.toString());
        if (!Array.isArray(res)) return [];
        return res.map((l) => vscode.CodeLens ? new vscode.CodeLens(toVscodeRange(vscode, l.range), l.command) : l);
      }
    }));
  }

  if (typeof vscode.languages.registerSignatureHelpProvider === "function") {
    subs.push(vscode.languages.registerSignatureHelpProvider("quantbit", {
      async provideSignatureHelp(doc, pos) {
        if (!client.started) return null;
        return await client.signatureHelp(doc.uri.toString(), pos.line, pos.character);
      }
    }, "(", ","));
  }

  if (typeof vscode.languages.registerCodeActionsProvider === "function") {
    subs.push(vscode.languages.registerCodeActionsProvider("quantbit", {
      async provideCodeActions(doc, range, ctx) {
        if (!client.started) return [];
        const diags = (ctx && Array.isArray(ctx.diagnostics)) ? ctx.diagnostics.map((d) => ({ message: d.message })) : [];
        const raw = await client.codeAction(doc.uri.toString(), range, diags);
        if (!Array.isArray(raw)) return [];
        if (!vscode.CodeAction) return raw;
        return raw.map((a) => {
          const ca = new vscode.CodeAction(a.title || "Quick Fix");
          if (a.edit && a.edit.changes && vscode.WorkspaceEdit) {
            const we = new vscode.WorkspaceEdit();
            for (const [u, edits] of Object.entries(a.edit.changes)) {
              const parsed = vscode.Uri.parse(u);
              for (const ed of edits) we.replace(parsed, toVscodeRange(vscode, ed.range), ed.newText);
            }
            ca.edit = we;
          }
          if (a.command) ca.command = a.command;
          return ca;
        });
      }
    }));
  }

  if (typeof vscode.languages.registerReferenceProvider === "function") {
    subs.push(vscode.languages.registerReferenceProvider("quantbit", {
      async provideReferences(doc, pos) {
        if (!client.started) return [];
        const res = await client.references(doc.uri.toString(), pos.line, pos.character);
        if (!Array.isArray(res)) return [];
        return res.map((l) => vscode.Location ? new vscode.Location(vscode.Uri.parse(l.uri), toVscodeRange(vscode, l.range)) : l);
      }
    }));
  }

  if (typeof vscode.languages.registerRenameProvider === "function") {
    subs.push(vscode.languages.registerRenameProvider("quantbit", {
      async provideRenameEdits(doc, pos, newName) {
        if (!client.started) return null;
        const res = await client.rename(doc.uri.toString(), pos.line, pos.character, newName);
        if (!res || !res.changes || !vscode.WorkspaceEdit) return res;
        const edit = new vscode.WorkspaceEdit();
        for (const [u, list] of Object.entries(res.changes)) {
          const parsed = vscode.Uri.parse(u);
          for (const e of list) edit.replace(parsed, toVscodeRange(vscode, e.range), e.newText);
        }
        return edit;
      }
    }));
  }

  if (vscode.commands && typeof vscode.commands.registerCommand === "function") {
    subs.push(
      vscode.commands.registerCommand("quantbit.showFlowGraph", (uri) => openFlowPanel(uri ? String(uri) : "", null)),
      vscode.commands.registerCommand("quantbit.drillFunctionFlow", (uri, fnName) => openFlowPanel(uri ? String(uri) : "", fnName || "")),
      vscode.commands.registerCommand("quantbit.openDocCard", (sym) => openVisualDocPanel(sym || "fn")),
      vscode.commands.registerCommand("quantbit.copyLlmContext", () => {
        const ed = vscode.window && vscode.window.activeTextEditor;
        if (!ed || !ed.document || !ed.document.fileName) return;
        const r = cp.spawnSync(resolveQbqPath(qbqPath, vscode), ["context", ed.document.fileName], { encoding: "utf8" });
        if (r.status === 0 && vscode.env && vscode.env.clipboard) {
          vscode.env.clipboard.writeText(r.stdout);
        }
      })
    );
  }

  registerNextLevelFeatures({ vscode, subs, qbqPath, resolveQbqPath, openFlowPanel });

  readyPromise = client.start().catch((err) => {
    startError = err && err.message ? err.message : String(err);
  });
  await readyPromise;
  if (client.started && flowViewRef && flowViewRef.webview) {
    syncActiveFlow(findActiveQbDoc()).catch(() => {});
  }
  const openDocs = (vscode.workspace && Array.isArray(vscode.workspace.textDocuments))
    ? vscode.workspace.textDocuments
    : [];
  for (const doc of openDocs) {
    if (doc && doc.languageId === "quantbit") {
      client.didOpen(doc.uri.toString(), doc.getText(), doc.version || 1);
    }
  }

  return { client };
}

async function deactivate() {
  if (activeClient) {
    const c = activeClient;
    activeClient = null;
    await c.shutdown();
  }
}

module.exports = {
  QuantBitLspClient,
  activate,
  deactivate
};
