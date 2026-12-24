#!/usr/bin/env node
"use strict";

const cp = require("child_process");
const fs = require("fs");
const net = require("net");
const os = require("os");
const path = require("path");

function resolveQbqPath(rawPath) {
  const p = rawPath && String(rawPath).trim() ? String(rawPath).trim() : "qbq";
  if (p.includes("/") || p.includes("\\")) return path.resolve(p);
  const cands = [];
  try {
    const realDir = fs.realpathSync(__dirname);
    cands.push(path.resolve(realDir, "..", "..", "build", "qbq"));
    cands.push(path.resolve(realDir, "..", "..", "build", "qbq.exe"));
  } catch (_) {}
  const home = process.env.HOME || process.env.USERPROFILE || "";
  if (home) {
    cands.push(path.join(home, ".local", "bin", "qbq"));
    cands.push(path.join(home, ".quantbit", "bin", "qbq"));
    cands.push(path.join(home, ".quantbit", "bin", "qbq.exe"));
  }
  cands.push("/opt/homebrew/bin/qbq", "/usr/local/bin/qbq");
  for (const c of cands) {
    try { if (fs.existsSync(c)) return c; } catch (_) {}
  }
  return p;
}

function stripComment(line) {
  let inStr = false;
  let inTick = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "\\" && inStr) { i++; continue; }
    if (c === "`" && !inStr) { inTick = !inTick; continue; }
    if (c === '"' && !inTick) { inStr = !inStr; continue; }
    if (c === "#" && !inStr && !inTick) return line.slice(0, i);
  }
  return line;
}

function countBracesOutsideStrings(code) {
  let open = 0, close = 0;
  let inStr = false, inTick = false;
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    if (c === "\\" && inStr) { i++; continue; }
    if (c === "`" && !inStr) { inTick = !inTick; continue; }
    if (c === '"' && !inTick) { inStr = !inStr; continue; }
    if (!inStr && !inTick) {
      if (c === "{") open++;
      else if (c === "}") close++;
    }
  }
  return { open, close };
}

function inferExprType(rhs, knownTypes) {
  const s = (rhs || "").trim();
  if (!s) return "int";
  if (/^f?"/.test(s) || /^`/.test(s)) return "str";
  if (s === "true" || s === "false") return "bool";
  if (/^-?[0-9]+\.[0-9]+/.test(s) || /^to_f64\s*\(/.test(s) || /^fsqrt\s*\(/.test(s)) return "f64";
  if (/^(fs_read|str_|arg\s*\(|os_argv)/.test(s)) return "str";
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(s) && knownTypes.has(s)) return knownTypes.get(s);
  return "int";
}

function makeVarEmitCall(name, ty) {
  if (ty === "str") return `__qbd_vs("${name}", ${name})`;
  if (ty === "f64") return `__qbd_vf("${name}", ${name})`;
  if (ty === "bool") return `__qbd_vb("${name}", ${name})`;
  return `__qbd_vi("${name}", ${name})`;
}

function buildDebugRuntimeSource(port, initialBps, stopOnEntry) {
  const bpInit = Array.from(initialBps || [])
    .filter((ln) => Number.isInteger(ln) && ln > 0 && ln < 16384)
    .map((ln) => `    store8(bp + ${ln}, 1)`)
    .join("\n");

  return `
# --- QuantBit Native DAP Debug Runtime (auto-injected for debug session only) ---
fn __qbd_state() -> int {
    let sl = __qb_dbg_slot()
    let stk = load64(sl)
    if stk == 0 { return 0 }
    return load64(stk + 544)
}

fn __qbd_w_bytes(int fd, int p, int n) -> int {
    if fd < 0 || n <= 0 { return 0 }
    let done = 0
    while done < n {
        let w = send(fd, p + done, n - done, 0)
        if w <= 0 { return 0 - 1 }
        done = done + w
    }
    return done
}

fn __qbd_w_cstr(int fd, str s) -> int {
    let n = 0
    while load8(s + n) != 0 { n = n + 1 }
    return __qbd_w_bytes(fd, s, n)
}

fn __qbd_w_int(int fd, int v) -> int {
    let buf = malloc(32)
    let pos = 31
    store8(buf + pos, 0)
    let neg = 0
    let u = v
    if u < 0 { neg = 1; u = 0 - u }
    if u == 0 {
        pos = pos - 1
        store8(buf + pos, 48)
    } else {
        while u > 0 {
            pos = pos - 1
            store8(buf + pos, 48 + (u % 10))
            u = u / 10
        }
    }
    if neg == 1 {
        pos = pos - 1
        store8(buf + pos, 45)
    }
    let rc = __qbd_w_bytes(fd, buf + pos, 31 - pos)
    free(buf)
    return rc
}

fn __qbd_w_esc(int fd, str s) -> int {
    if s == 0 { return __qbd_w_cstr(fd, "<null>") }
    let out = malloc(520)
    let oi = 0
    let i = 0
    while i < 240 && oi < 508 {
        let c = load8(s + i)
        if c == 0 { break }
        if c == 10 { store8(out + oi, 92); store8(out + oi + 1, 110); oi = oi + 2 }
        else if c == 13 { store8(out + oi, 92); store8(out + oi + 1, 114); oi = oi + 2 }
        else if c == 9 { store8(out + oi, 92); store8(out + oi + 1, 116); oi = oi + 2 }
        else if c == 124 { store8(out + oi, 92); store8(out + oi + 1, 124); oi = oi + 2 }
        else if c == 92 { store8(out + oi, 92); store8(out + oi + 1, 92); oi = oi + 2 }
        else if c >= 32 && c < 127 { store8(out + oi, c); oi = oi + 1 }
        else { store8(out + oi, 46); oi = oi + 1 }
        i = i + 1
    }
    let rc = __qbd_w_bytes(fd, out, oi)
    free(out)
    return rc
}

fn __qbd_parse_int(int p, int lo, int hi) -> int {
    let v = 0
    let i = lo
    while i < hi {
        let c = load8(p + i)
        if c >= 48 && c <= 57 { v = v * 10 + (c - 48) }
        i = i + 1
    }
    return v
}

fn __qbd_read_cmd(int st) -> int {
    let fd = load64(st)
    if fd < 0 { return 0 }
    let lb = malloc(256)
    while 1 == 1 {
        let li = 0
        while li < 250 {
            let r = recv(fd, lb + li, 1, 0)
            if r <= 0 {
                store64(st, 0 - 1)
                store64(st + 8, 0)
                free(lb)
                return 0
            }
            if load8(lb + li) == 10 { break }
            if load8(lb + li) != 13 { li = li + 1 }
        }
        if li == 0 { continue }
        let op = load8(lb)
        if op == 66 {
            # B <line> <0|1>
            let sp = 2
            while sp < li && load8(lb + sp) != 32 { sp = sp + 1 }
            let ln = __qbd_parse_int(lb, 2, sp)
            let fl = 0
            if sp + 1 < li { fl = __qbd_parse_int(lb, sp + 1, li) }
            let bp = load64(st + 40)
            if ln > 0 && ln < 16384 && bp != 0 { store8(bp + ln, fl) }
        } else if op == 88 {
            # X : clear all breakpoints
            let bp = load64(st + 40)
            if bp != 0 {
                let bi = 0
                while bi < 16384 { store8(bp + bi, 0); bi = bi + 1 }
            }
        } else if op == 67 {
            # C : continue
            store64(st + 8, 0)
            free(lb)
            return 1
        } else if op == 73 {
            # I : stepIn
            store64(st + 8, 1)
            free(lb)
            return 1
        } else if op == 79 {
            # O : stepOver
            store64(st + 8, 2)
            store64(st + 16, load64(st + 24))
            free(lb)
            return 1
        } else if op == 85 {
            # U : stepOut
            store64(st + 8, 3)
            store64(st + 16, load64(st + 24) - 1)
            free(lb)
            return 1
        } else if op == 81 {
            # Q : terminate
            free(lb)
            exit(0)
            return 0
        }
    }
    free(lb)
    return 0
}

fn __qbd_init() -> int {
    let sl = __qb_dbg_slot()
    let stk = load64(sl)
    if stk == 0 {
        stk = calloc(72, 8)
        store64(sl, stk)
    } else {
        let nstk = calloc(72, 8)
        memcpy(nstk, stk, 544)
        store64(sl, nstk)
        stk = nstk
    }
    if load64(stk + 544) != 0 { return 0 }
    # st layout (12 qwords = 96B):
    # +0: fd, +8: mode(0=cont,1=in,2=over,3=out), +16: target_depth, +24: cur_depth
    # +32: step_count, +40: bp_table(16384B), +48: start_us, +56: var_cnt
    # +64: var_names(128*8), +72: var_types(128*8), +80: var_vals(128*8), +88: cur_fn_ptr
    let st = calloc(16, 8)
    store64(st, 0 - 1)
    store64(st + 8, ${stopOnEntry ? 1 : 0})
    store64(st + 16, 0)
    store64(st + 24, 0)
    store64(st + 32, 0)
    let bp = calloc(16384, 1)
    store64(st + 40, bp)
    store64(st + 48, clock_us())
    store64(st + 56, 0)
    store64(st + 64, calloc(128, 8))
    store64(st + 72, calloc(128, 8))
    store64(st + 80, calloc(128, 8))
    store64(st + 88, "<main>")
    store64(st + 96, calloc(64, 8))
    store64(st + 104, calloc(64, 8))
    store64(stk + 544, st)
${bpInit}

    let fd = socket(2, 1, 0)
    if fd >= 0 {
        let sa = calloc(1, 16)
        if target_id() == 0 {
            store8(sa, 16)
            store8(sa + 1, 2)
        } else {
            store16(sa, 2)
        }
        store8(sa + 2, (${port} >> 8) & 255)
        store8(sa + 3, ${port} & 255)
        store32(sa + 4, (127) | (1 << 24))
        let rc = connect(fd, sa, 16)
        free(sa)
        if rc == 0 {
            store64(st, fd)
            __qbd_w_cstr(fd, "READY\\n")
            __qbd_read_cmd(st)
        } else {
            close(fd)
        }
    }
    return 0
}

fn __qbd_streq(str a, str b) -> int {
    if a == b { return 1 }
    if a == 0 || b == 0 { return 0 }
    let i = 0
    while 1 == 1 {
        let ca = load8(a + i)
        let cb = load8(b + i)
        if ca != cb { return 0 }
        if ca == 0 { return 1 }
        i = i + 1
    }
    return 0
}

fn __qbd_set_var(str name, int vtype, int val) -> int {
    let st = __qbd_state()
    if st == 0 { return 0 }
    let depth = load64(st + 24)
    let cnt = load64(st + 56)
    let vnames = load64(st + 64)
    let vtypes = load64(st + 72)
    let vvals = load64(st + 80)
    let key_type = vtype | (depth << 8)
    let i = 0
    while i < cnt {
        let ex_n = load64(vnames + i * 8)
        let ex_t = load64(vtypes + i * 8)
        if (ex_t >> 8) == depth && __qbd_streq(ex_n, name) == 1 {
            store64(vtypes + i * 8, key_type)
            store64(vvals + i * 8, val)
            return 0
        }
        i = i + 1
    }
    if cnt < 128 {
        store64(vnames + cnt * 8, name)
        store64(vtypes + cnt * 8, key_type)
        store64(vvals + cnt * 8, val)
        store64(st + 56, cnt + 1)
    }
    return 0
}

fn __qbd_vi(str name, int val) -> int { return __qbd_set_var(name, 1, val) }
fn __qbd_vb(str name, int val) -> int { return __qbd_set_var(name, 2, val) }
fn __qbd_vs(str name, str val) -> int { return __qbd_set_var(name, 3, val) }
fn __qbd_vf(str name, f64 val) -> int {
    let p = malloc(8)
    store64(p, val)
    let bits = load64(p)
    free(p)
    return __qbd_set_var(name, 4, bits)
}

fn __qbd_enter(str fname, int line) -> int {
    let st = __qbd_state()
    if st == 0 { return 0 }
    let d = load64(st + 24)
    let fns = load64(st + 96)
    let lns = load64(st + 104)
    if d < 64 {
        store64(fns + d * 8, load64(st + 88))
        store64(lns + d * 8, line)
    }
    store64(st + 24, d + 1)
    store64(st + 88, fname)
    return 0
}

fn __qbd_leave() -> int {
    let st = __qbd_state()
    if st == 0 { return 0 }
    let d = load64(st + 24)
    if d <= 0 { return 0 }
    # Prune locals belonging to exiting depth
    let cnt = load64(st + 56)
    let vnames = load64(st + 64)
    let vtypes = load64(st + 72)
    let vvals = load64(st + 80)
    let out = 0
    let i = 0
    while i < cnt {
        if (load64(vtypes + i * 8) >> 8) < d {
            if out != i {
                store64(vnames + out * 8, load64(vnames + i * 8))
                store64(vtypes + out * 8, load64(vtypes + i * 8))
                store64(vvals + out * 8, load64(vvals + i * 8))
            }
            out = out + 1
        }
        i = i + 1
    }
    store64(st + 56, out)
    let nd = d - 1
    store64(st + 24, nd)
    let fns = load64(st + 96)
    if nd < 64 { store64(st + 88, load64(fns + nd * 8)) }
    return 0
}

fn __qbd_step(int line) -> int {
    let st = __qbd_state()
    if st == 0 { return 0 }
    let fd = load64(st)
    if fd < 0 { return 0 }
    let steps = load64(st + 32) + 1
    store64(st + 32, steps)

    let bp = load64(st + 40)
    let hit_bp = 0
    if line > 0 && line < 16384 && bp != 0 && load8(bp + line) != 0 { hit_bp = 1 }

    let mode = load64(st + 8)
    let depth = load64(st + 24)
    let tdepth = load64(st + 16)
    let should_stop = 0
    if mode == 1 { should_stop = 1 }
    else if mode == 2 && depth <= tdepth { should_stop = 1 }
    else if mode == 3 && depth <= tdepth { should_stop = 1 }
    if hit_bp == 1 { should_stop = should_stop | 2 }
    if should_stop == 0 { return 0 }

    let elapsed_us = clock_us() - load64(st + 48)
    __qbd_w_cstr(fd, "STOP|")
    __qbd_w_int(fd, line)
    __qbd_w_cstr(fd, "|")
    __qbd_w_int(fd, should_stop)
    __qbd_w_cstr(fd, "|")
    __qbd_w_int(fd, depth)
    __qbd_w_cstr(fd, "|")
    __qbd_w_int(fd, steps)
    __qbd_w_cstr(fd, "|")
    __qbd_w_int(fd, elapsed_us)
    __qbd_w_cstr(fd, "|")
    __qbd_w_esc(fd, load64(st + 88))

    # Call stack chain: fn@line,fn@line,...
    __qbd_w_cstr(fd, "|")
    let fns = load64(st + 96)
    let lns = load64(st + 104)
    let si = depth - 1
    while si >= 0 {
        if si < depth - 1 { __qbd_w_cstr(fd, ",") }
        if si < 64 {
            __qbd_w_esc(fd, load64(fns + si * 8))
            __qbd_w_cstr(fd, "@")
            __qbd_w_int(fd, load64(lns + si * 8))
        }
        si = si - 1
    }

    # Locals at current depth: type:name=val;...
    __qbd_w_cstr(fd, "|")
    let cnt = load64(st + 56)
    let vnames = load64(st + 64)
    let vtypes = load64(st + 72)
    let vvals = load64(st + 80)
    let emitted = 0
    let vi = 0
    while vi < cnt {
        let vt = load64(vtypes + vi * 8)
        if (vt >> 8) == depth {
            if emitted > 0 { __qbd_w_cstr(fd, ";") }
            let kind = vt & 255
            if kind == 1 { __qbd_w_cstr(fd, "i:") }
            else if kind == 2 { __qbd_w_cstr(fd, "b:") }
            else if kind == 3 { __qbd_w_cstr(fd, "s:") }
            else { __qbd_w_cstr(fd, "f:") }
            __qbd_w_esc(fd, load64(vnames + vi * 8))
            __qbd_w_cstr(fd, "=")
            let vv = load64(vvals + vi * 8)
            if kind == 3 { __qbd_w_esc(fd, vv) }
            else { __qbd_w_int(fd, vv) }
            emitted = emitted + 1
        }
        vi = vi + 1
    }
    __qbd_w_cstr(fd, "\\n")
    __qbd_read_cmd(st)
    return 0
}
# --- End QuantBit Native DAP Debug Runtime ---
`;
}

function resolveImportForTmp(spec, srcDir) {
  if (!spec || path.isAbsolute(spec) || !srcDir) return spec;
  let dir = path.resolve(srcDir);
  for (let i = 0; i < 6; i++) {
    const cand = path.join(dir, spec);
    try {
      if (fs.existsSync(cand)) return cand.replace(/\\/g, "/");
    } catch (_) {}
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return spec;
}

function instrumentQuantBitSource(src, port, initialBps, stopOnEntry, srcDir) {
  const lines = src.replace(/\r\n/g, "\n").split("\n");
  let lastImportIdx = -1;
  let capRelaxed = false;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (/^import\s+"/.test(t)) lastImportIdx = i;
    if (/^@cap\s*\(/.test(t)) capRelaxed = true;
  }

  const runtimeCode = buildDebugRuntimeSource(port, initialBps, stopOnEntry);
  const outLines = [];
  const lineMap = [0]; // 1-indexed instrumented line -> 1-indexed original line
  const pushOut = (lineText, origLineNo) => {
    const parts = String(lineText).split("\n");
    for (const part of parts) {
      outLines.push(part);
      lineMap.push(origLineNo);
    }
  };
  const rewriteImportLine = (raw) => {
    if (!srcDir) return raw;
    return raw.replace(/^(\s*import\s+")([^"]+)(".*)$/, (_m, pre, spec, post) => {
      return `${pre}${resolveImportForTmp(spec, srcDir)}${post}`;
    });
  };
  const blockStack = []; // each: { kind, braceDepth }
  const varTypes = new Map();
  let braceDepth = 0;
  let inMultilineTick = false;
  let runtimeInserted = false;
  let initEmittedTop = false;
  let initEmittedMain = false;

  function isNonExecContainer() {
    for (let i = blockStack.length - 1; i >= 0; i--) {
      const k = blockStack[i].kind;
      if (k === "struct" || k === "enum" || k === "trait" || k === "match" || k === "switch") return true;
    }
    return false;
  }

  function inFn() {
    for (let i = blockStack.length - 1; i >= 0; i--) {
      if (blockStack[i].kind === "fn") return true;
    }
    return false;
  }

  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const raw = lines[i];

    if (lastImportIdx < 0 && !runtimeInserted) {
      pushOut(runtimeCode, 1);
      runtimeInserted = true;
    }

    // Track backtick raw multiline strings safely
    const tickCount = (raw.match(/`/g) || []).length;
    if (inMultilineTick) {
      pushOut(raw, lineNo);
      if (tickCount % 2 === 1) inMultilineTick = false;
      continue;
    }

    const clean = stripComment(raw).trim();
    const indent = (raw.match(/^(\s*)/) || ["", ""])[1];
    const { open, close } = countBracesOutsideStrings(stripComment(raw));

    // Handle import lines verbatim (rewriting relative paths for os.tmpdir()), then inject runtime
    if (/^import\s+"/.test(clean)) {
      pushOut(rewriteImportLine(raw), lineNo);
      if (i === lastImportIdx && !runtimeInserted) {
        pushOut(runtimeCode, lineNo);
        runtimeInserted = true;
      }
      continue;
    }

    if (!clean) {
      pushOut(raw, lineNo);
      continue;
    }

    // Relax @cap(...) strictly in the temporary debug copy so DAP socket hooks compile
    if (/^@cap\s*\(/.test(clean)) {
      pushOut(`${indent}# @cap relaxed for DAP instrumentation`, lineNo);
      continue;
    }

    // Non-executable declarations or container headers
    const structMatch = clean.match(/^(?:pub\s+)?(?:struct|class|object|enum|trait|interface|union)\s+/);
    const fnMatch = clean.match(/^(?:pub\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)/);
    const matchHdr = /^(?:match|switch)\b/.test(clean) && open > close;
    const isAttr = clean.startsWith("@");
    const isConst = /^const\s+/.test(clean);
    const isElseOrClose = clean.startsWith("}") || /^else\b/.test(clean) || /^case\b/.test(clean) || /^default\b/.test(clean);
    const isBlockOpenerOnly = clean === "{" || clean === "}";

    if (fnMatch && open > close) {
      const fnName = fnMatch[1];
      const paramStr = fnMatch[2].trim();
      pushOut(raw, lineNo);
      braceDepth += (open - close);
      blockStack.push({ kind: "fn", name: fnName, braceDepth });

      const innerIndent = indent + "    ";
      if (fnName === "main" && !initEmittedMain) {
        pushOut(`${innerIndent}__qbd_init()`, lineNo);
        initEmittedMain = true;
      }
      pushOut(`${innerIndent}__qbd_enter("${fnName}", ${lineNo})`, lineNo);
      pushOut(`${innerIndent}defer __qbd_leave()`, lineNo);

      if (paramStr) {
        for (const rawP of paramStr.split(",")) {
          const pm = rawP.trim().match(/^(int|f64|str|bool|u8|i8|u16|i16|u32|i32|u64|i64)\s+([A-Za-z_][A-Za-z0-9_]*)$/);
          if (pm) {
            const pty = (pm[1] === "f64" || pm[1] === "str" || pm[1] === "bool") ? pm[1] : "int";
            varTypes.set(pm[2], pty);
            pushOut(`${innerIndent}${makeVarEmitCall(pm[2], pty)}`, lineNo);
          }
        }
      }
      continue;
    }

    if (structMatch) {
      pushOut(raw, lineNo);
      if (open > close) {
        braceDepth += (open - close);
        blockStack.push({ kind: "struct", braceDepth });
      }
      continue;
    }

    if (matchHdr) {
      if (!isNonExecContainer()) {
        if (!inFn() && !initEmittedTop) {
          pushOut(`${indent}__qbd_init()`, lineNo);
          initEmittedTop = true;
        }
        pushOut(`${indent}__qbd_step(${lineNo})`, lineNo);
      }
      pushOut(raw, lineNo);
      braceDepth += (open - close);
      blockStack.push({ kind: "match", braceDepth });
      continue;
    }

    // Pop closed blocks if this line starts with }
    const canInstrument = !isNonExecContainer() && !isAttr && !isConst && !isElseOrClose && !isBlockOpenerOnly;
    // Avoid instrumenting single-line fn definitions like `fn f() -> int { return 1 }`
    const isOneLineFn = Boolean(fnMatch && open === close && open > 0);

    if (canInstrument && !isOneLineFn) {
      if (!inFn() && !initEmittedTop) {
        pushOut(`${indent}__qbd_init()`, lineNo);
        initEmittedTop = true;
      }
      pushOut(`${indent}__qbd_step(${lineNo})`, lineNo);
    }

    pushOut(raw, lineNo);

    // Emit variable snapshot right after simple single-line let / assignment statements
    if (canInstrument && !isOneLineFn && open === close && !clean.endsWith("{") && !clean.endsWith("(") && !clean.endsWith(",")) {
      const letTyped = clean.match(/^let\s+(int|f64|str|bool|u8|i8|u16|i16|u32|i32|u64|i64)\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/);
      const letUntyped = !letTyped && clean.match(/^let\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/);
      const assignM = !letTyped && !letUntyped && clean.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*(?:\+=|-=|\*=|\/=|=)\s*(.+)$/);

      if (letTyped) {
        const ty = (letTyped[1] === "f64" || letTyped[1] === "str" || letTyped[1] === "bool") ? letTyped[1] : "int";
        varTypes.set(letTyped[2], ty);
        pushOut(`${indent}${makeVarEmitCall(letTyped[2], ty)}`, lineNo);
      } else if (letUntyped) {
        const rhs = letUntyped[2];
        // Skip struct literal / array literal / Result / closure assignments from primitive var snapshot unless scalar
        if (!/^[A-Z][A-Za-z0-9_]*\s*[\{\(]/.test(rhs) && !rhs.startsWith("[") && !rhs.startsWith("fn(")) {
          const ty = inferExprType(rhs, varTypes);
          varTypes.set(letUntyped[1], ty);
          pushOut(`${indent}${makeVarEmitCall(letUntyped[1], ty)}`, lineNo);
        }
      } else if (assignM && varTypes.has(assignM[1])) {
        const ty = varTypes.get(assignM[1]);
        pushOut(`${indent}${makeVarEmitCall(assignM[1], ty)}`, lineNo);
      }
    }

    if (tickCount % 2 === 1) inMultilineTick = true;

    braceDepth += (open - close);
    if (braceDepth < 0) braceDepth = 0;
    while (blockStack.length > 0 && braceDepth < blockStack[blockStack.length - 1].braceDepth) {
      blockStack.pop();
    }
  }

  const code = outLines.join("\n") + "\n";
  return { code, lineMap, capRelaxed };
}

function unescapeField(s) {
  return String(s || "")
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\r")
    .replace(/\\t/g, "\t")
    .replace(/\\\|/g, "|")
    .replace(/\\\\/g, "\\");
}

function splitEscaped(str, delim) {
  const parts = [];
  let cur = "";
  for (let i = 0; i < str.length; i++) {
    const c = str[i];
    if (c === "\\" && i + 1 < str.length) {
      cur += c + str[i + 1];
      i++;
    } else if (c === delim) {
      parts.push(cur);
      cur = "";
    } else {
      cur += c;
    }
  }
  parts.push(cur);
  return parts;
}

function bitsToF64(decStr) {
  try {
    const b = BigInt(decStr);
    const buf = Buffer.alloc(8);
    buf.writeBigInt64LE(b, 0);
    return buf.readDoubleLE(0);
  } catch (_) {
    return NaN;
  }
}

function parseLocals(raw) {
  const locals = [];
  if (!raw) return locals;
  const entries = raw.split(";");
  for (const e of entries) {
    if (!e || e.length < 3 || e[1] !== ":") continue;
    const kind = e[0];
    const eq = e.indexOf("=", 2);
    if (eq < 0) continue;
    const name = unescapeField(e.slice(2, eq));
    const valRaw = e.slice(eq + 1);
    if (kind === "i") {
      try {
        const big = BigInt(valRaw);
        const abs = big < 0n ? -big : big;
        const hex = abs >= 0x10000n ? ` (0x${BigInt.asUintN(64, big).toString(16)})` : "";
        locals.push({ name, type: "int", value: `${big.toString()}${hex}`, jsVal: big });
      } catch (_) {
        locals.push({ name, type: "int", value: valRaw, jsVal: 0n });
      }
    } else if (kind === "b") {
      const bv = valRaw !== "0";
      locals.push({ name, type: "bool", value: bv ? "true" : "false", jsVal: bv });
    } else if (kind === "s") {
      const sv = unescapeField(valRaw);
      locals.push({ name, type: "str", value: JSON.stringify(sv), jsVal: sv });
    } else if (kind === "f") {
      const fv = bitsToF64(valRaw);
      locals.push({ name, type: "f64", value: String(fv), jsVal: fv });
    }
  }
  return locals;
}

function tokenizeSafeExpr(src) {
  const toks = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === " " || c === "\t" || c === "\r" || c === "\n") { i++; continue; }
    if (c === '"') {
      let j = i + 1, s = "";
      while (j < src.length && src[j] !== '"') {
        if (src[j] === "\\" && j + 1 < src.length) {
          const esc = src[j + 1];
          s += esc === "n" ? "\n" : esc === "r" ? "\r" : esc === "t" ? "\t" : esc;
          j += 2;
        } else { s += src[j++]; }
      }
      if (j >= src.length) throw new Error("unterminated string literal");
      toks.push({ t: "str", v: s });
      i = j + 1;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (["==", "!=", "<=", ">=", "&&", "||", "<<", ">>"].includes(two)) {
      toks.push({ t: "op", v: two });
      i += 2;
      continue;
    }
    if ("+-*/%&|^~!<>=()".includes(c)) {
      toks.push({ t: c === "(" || c === ")" ? c : "op", v: c });
      i++;
      continue;
    }
    if (c >= "0" && c <= "9") {
      let j = i;
      if (c === "0" && (src[i + 1] === "x" || src[i + 1] === "X")) {
        j += 2;
        while (j < src.length && /[0-9a-fA-F_]/.test(src[j])) j++;
        toks.push({ t: "int", v: BigInt(src.slice(i, j).replace(/_/g, "")) });
      } else if (c === "0" && (src[i + 1] === "b" || src[i + 1] === "B")) {
        j += 2;
        while (j < src.length && /[01_]/.test(src[j])) j++;
        toks.push({ t: "int", v: BigInt(src.slice(i, j).replace(/_/g, "")) });
      } else {
        while (j < src.length && /[0-9_]/.test(src[j])) j++;
        if (src[j] === "." && /[0-9]/.test(src[j + 1] || "")) {
          j++;
          while (j < src.length && /[0-9_]/.test(src[j])) j++;
          toks.push({ t: "flt", v: Number(src.slice(i, j).replace(/_/g, "")) });
        } else {
          toks.push({ t: "int", v: BigInt(src.slice(i, j).replace(/_/g, "")) });
        }
      }
      i = j;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++;
      const id = src.slice(i, j);
      if (id === "true") toks.push({ t: "bool", v: true });
      else if (id === "false") toks.push({ t: "bool", v: false });
      else if (id === "null") toks.push({ t: "null", v: null });
      else toks.push({ t: "id", v: id });
      i = j;
      continue;
    }
    throw new Error(`unexpected character '${c}' in expression`);
  }
  return toks;
}

function evalExprWithLocals(expr, locals) {
  const scope = Object.create(null);
  for (const v of locals) scope[v.name] = v.jsVal;
  let toks, pos = 0;
  const peek = () => toks[pos];
  const next = () => toks[pos++];
  const isFloat = (a, b) => typeof a === "number" || typeof b === "number";
  const toNum = (a) => (typeof a === "bigint" ? Number(a) : typeof a === "boolean" ? (a ? 1 : 0) : Number(a));
  const toBig = (a) => (typeof a === "bigint" ? a : typeof a === "boolean" ? (a ? 1n : 0n) : BigInt(Math.trunc(Number(a))));
  const truthy = (a) => (typeof a === "bigint" ? a !== 0n : Boolean(a));

  const parsePrimary = () => {
    const tk = peek();
    if (!tk) throw new Error("unexpected end of expression");
    if (tk.t === "int" || tk.t === "flt" || tk.t === "str" || tk.t === "bool" || tk.t === "null") { next(); return tk.v; }
    if (tk.t === "id") {
      next();
      if (Object.prototype.hasOwnProperty.call(scope, tk.v)) return scope[tk.v];
      throw new Error(`unknown variable '${tk.v}'`);
    }
    if (tk.t === "(") {
      next();
      const val = parseOr();
      if (!peek() || peek().t !== ")") throw new Error("missing closing ')'");
      next();
      return val;
    }
    throw new Error(`unexpected token '${tk.v}'`);
  };
  const parseUnary = () => {
    const tk = peek();
    if (tk && tk.t === "op" && ["-", "+", "!", "~"].includes(tk.v)) {
      next();
      const v = parseUnary();
      if (tk.v === "-") return typeof v === "bigint" ? -v : -Number(v);
      if (tk.v === "+") return typeof v === "bigint" ? v : +Number(v);
      if (tk.v === "!") return !truthy(v);
      return ~toBig(v);
    }
    return parsePrimary();
  };
  const parseMul = () => {
    let l = parseUnary();
    while (peek() && peek().t === "op" && ["*", "/", "%"].includes(peek().v)) {
      const op = next().v;
      const r = parseUnary();
      if (isFloat(l, r)) {
        const a = toNum(l), b = toNum(r);
        if ((op === "/" || op === "%") && b === 0) throw new Error("division by zero");
        l = op === "*" ? a * b : op === "/" ? a / b : a % b;
      } else {
        const a = toBig(l), b = toBig(r);
        if ((op === "/" || op === "%") && b === 0n) throw new Error("division by zero");
        l = op === "*" ? a * b : op === "/" ? a / b : a % b;
      }
    }
    return l;
  };
  const parseAdd = () => {
    let l = parseMul();
    while (peek() && peek().t === "op" && ["+", "-"].includes(peek().v)) {
      const op = next().v;
      const r = parseMul();
      if (op === "+" && (typeof l === "string" || typeof r === "string")) {
        throw new Error("cannot add strings with '+'");
      } else if (isFloat(l, r)) {
        l = op === "+" ? toNum(l) + toNum(r) : toNum(l) - toNum(r);
      } else {
        l = op === "+" ? toBig(l) + toBig(r) : toBig(l) - toBig(r);
      }
    }
    return l;
  };
  const parseShift = () => {
    let l = parseAdd();
    while (peek() && peek().t === "op" && ["<<", ">>"].includes(peek().v)) {
      const op = next().v;
      const r = toBig(parseAdd());
      l = op === "<<" ? BigInt.asIntN(64, toBig(l) << r) : BigInt.asIntN(64, toBig(l) >> r);
    }
    return l;
  };
  const parseCmp = () => {
    let l = parseShift();
    while (peek() && peek().t === "op" && ["<", "<=", ">", ">="].includes(peek().v)) {
      const op = next().v;
      const r = parseShift();
      const a = isFloat(l, r) ? toNum(l) : toBig(l);
      const b = isFloat(l, r) ? toNum(r) : toBig(r);
      l = op === "<" ? a < b : op === "<=" ? a <= b : op === ">" ? a > b : a >= b;
    }
    return l;
  };
  const parseEq = () => {
    let l = parseCmp();
    while (peek() && peek().t === "op" && ["==", "!="].includes(peek().v)) {
      const op = next().v;
      const r = parseCmp();
      const eq = (typeof l === "string" || typeof r === "string" || typeof l === "boolean" || typeof r === "boolean" || l === null || r === null)
        ? l === r
        : (isFloat(l, r) ? toNum(l) === toNum(r) : toBig(l) === toBig(r));
      l = op === "==" ? eq : !eq;
    }
    return l;
  };
  const parseBitAnd = () => { let l = parseEq(); while (peek() && peek().t === "op" && peek().v === "&") { next(); l = toBig(l) & toBig(parseEq()); } return l; };
  const parseBitXor = () => { let l = parseBitAnd(); while (peek() && peek().t === "op" && peek().v === "^") { next(); l = toBig(l) ^ toBig(parseBitAnd()); } return l; };
  const parseBitOr = () => { let l = parseBitXor(); while (peek() && peek().t === "op" && peek().v === "|") { next(); l = toBig(l) | toBig(parseBitXor()); } return l; };
  const parseAnd = () => { let l = parseBitOr(); while (peek() && peek().t === "op" && peek().v === "&&") { next(); const r = parseBitOr(); l = truthy(l) && truthy(r); } return l; };
  const parseOr = () => { let l = parseAnd(); while (peek() && peek().t === "op" && peek().v === "||") { next(); const r = parseAnd(); l = truthy(l) || truthy(r); } return l; };

  try {
    toks = tokenizeSafeExpr(String(expr || ""));
    if (toks.length === 0) return { ok: false, error: "empty expression" };
    const value = parseOr();
    if (pos < toks.length) return { ok: false, error: `unexpected token '${toks[pos].v}'` };
    return { ok: true, value };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }
}

function checkHitCondition(hitCount, cond) {
  if (!cond || !String(cond).trim()) return true;
  const c = String(cond).trim();
  let m;
  if ((m = /^(\d+)$/.exec(c))) return hitCount === parseInt(m[1], 10);
  if ((m = /^(>=|>|<=|<|==)\s*(\d+)$/.exec(c))) {
    const n = parseInt(m[2], 10);
    if (m[1] === ">=") return hitCount >= n;
    if (m[1] === ">") return hitCount > n;
    if (m[1] === "<=") return hitCount <= n;
    if (m[1] === "<") return hitCount < n;
    return hitCount === n;
  }
  if ((m = /^%\s*(\d+)$/.exec(c))) return hitCount % parseInt(m[1], 10) === 0;
  return true;
}

class QuantBitDebugSession {
  constructor(input, output) {
    this.input = input;
    this.output = output;
    this.seq = 1;
    this.buf = Buffer.alloc(0);

    this.program = "";
    this.qbqPath = "qbq";
    this.args = [];
    this.cwd = "";
    this.stopOnEntry = false;

    this.breakpoints = new Map(); // line -> { condition, hitCondition, logMessage, hits }
    this.server = null;
    this.port = 0;
    this.socket = null;
    this.sockBuf = "";
    this.child = null;
    this.tmpSrc = "";
    this.tmpBin = "";
    this.lineMap = [0];
    this.childExitedOnException = false;
    this.binSize = 0;
    this.compileMs = 0;

    this.history = []; // Time-Travel snapshot ring buffer
    this.cursor = -1;  // -1 => live frontier, otherwise index into this.history
    this.isStopped = false;
    this.launchPending = false;
    this.configDone = false;
    this.lastStderr = "";
    this.terminated = false;

    this._onExitBound = () => this._cleanup();
    process.once("exit", this._onExitBound);
    process.once("SIGTERM", () => { this._cleanup(); process.exit(0); });
    process.once("SIGINT", () => { this._cleanup(); process.exit(0); });
  }

  _remapDiagnostic(text) {
    if (!this.tmpSrc || !text) return text;
    const escapedTmp = this.tmpSrc.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`${escapedTmp}:(\\d+)(:\\d+)?`, "g");
    return String(text).replace(re, (_m, lnStr, col) => {
      const iln = parseInt(lnStr, 10);
      const oln = (this.lineMap && iln > 0 && iln < this.lineMap.length) ? this.lineMap[iln] : iln;
      return `${this.program}:${oln}${col || ""}`;
    });
  }

  start() {
    this.input.on("data", (chunk) => this._onData(chunk));
    this.input.on("end", () => this._cleanup());
  }

  _send(msg) {
    msg.seq = this.seq++;
    const json = JSON.stringify(msg);
    const frame = `Content-Length: ${Buffer.byteLength(json, "utf8")}\r\n\r\n${json}`;
    this.output.write(frame, "utf8");
  }

  _respond(req, body, success = true, message = undefined) {
    const resp = {
      type: "response",
      request_seq: req.seq,
      command: req.command,
      success
    };
    if (body !== undefined) resp.body = body;
    if (message !== undefined) resp.message = message;
    this._send(resp);
  }

  _event(event, body) {
    const ev = { type: "event", event };
    if (body !== undefined) ev.body = body;
    this._send(ev);
  }

  _console(text, category = "console") {
    this._event("output", { category, output: text });
  }

  _onData(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]);
    while (true) {
      const idx = this.buf.indexOf("\r\n\r\n");
      if (idx < 0) break;
      const hdr = this.buf.slice(0, idx).toString("ascii");
      const m = /content-length:\s*(\d+)/i.exec(hdr);
      if (!m) { this.buf = this.buf.slice(idx + 4); continue; }
      const len = parseInt(m[1], 10);
      if (this.buf.length < idx + 4 + len) break;
      const bodyStr = this.buf.slice(idx + 4, idx + 4 + len).toString("utf8");
      this.buf = this.buf.slice(idx + 4 + len);
      try {
        const msg = JSON.parse(bodyStr);
        if (msg.type === "request") this._handleRequest(msg);
      } catch (_) {}
    }
  }

  _sendCmd(cmd) {
    if (this.socket && !this.socket.destroyed) {
      this.socket.write(cmd + "\n", "utf8");
    }
  }

  _syncBreakpointsToTarget() {
    if (!this.socket || this.socket.destroyed) return;
    this._sendCmd("X");
    for (const ln of this.breakpoints.keys()) {
      this._sendCmd(`B ${ln} 1`);
    }
  }

  _activeSnapshot() {
    if (this.history.length === 0) return null;
    const idx = this.cursor >= 0 && this.cursor < this.history.length ? this.cursor : this.history.length - 1;
    return this.history[idx];
  }

  async _handleRequest(req) {
    const args = req.arguments || {};
    switch (req.command) {
      case "initialize":
        this._respond(req, {
          supportsConfigurationDoneRequest: true,
          supportsConditionalBreakpoints: true,
          supportsHitConditionalBreakpoints: true,
          supportsLogPoints: true,
          supportsEvaluateForHovers: true,
          supportsStepBack: true,
          supportsTerminateRequest: true
        });
        this._event("initialized");
        break;

      case "launch":
        this.program = path.resolve(args.program || "");
        this.qbqPath = resolveQbqPath(args.qbqPath || "qbq");
        this.args = Array.isArray(args.args) ? args.args.map(String) : [];
        this.cwd = args.cwd ? path.resolve(args.cwd) : path.dirname(this.program);
        this.stopOnEntry = Boolean(args.stopOnEntry);
        this.launchPending = true;
        this._respond(req);
        if (this.configDone) this._compileAndLaunch();
        break;

      case "setBreakpoints": {
        const srcPath = args.source && args.source.path ? path.resolve(args.source.path) : this.program;
        const reqBps = Array.isArray(args.breakpoints) ? args.breakpoints : [];
        const verified = [];
        if (!this.program || path.resolve(srcPath) === path.resolve(this.program)) {
          this.breakpoints.clear();
          for (const bp of reqBps) {
            const ln = Number(bp.line);
            if (Number.isInteger(ln) && ln > 0) {
              this.breakpoints.set(ln, {
                condition: bp.condition || "",
                hitCondition: bp.hitCondition || "",
                logMessage: bp.logMessage || "",
                hits: 0
              });
              verified.push({ verified: true, line: ln });
            }
          }
          this._syncBreakpointsToTarget();
        } else {
          for (const bp of reqBps) verified.push({ verified: false, line: Number(bp.line) });
        }
        this._respond(req, { breakpoints: verified });
        break;
      }

      case "configurationDone":
        this.configDone = true;
        this._respond(req);
        if (this.launchPending) this._compileAndLaunch();
        break;

      case "threads":
        this._respond(req, { threads: [{ id: 1, name: "main (QuantBit Native)" }] });
        break;

      case "stackTrace": {
        const snap = this._activeSnapshot();
        const frames = [];
        if (snap) {
          const histTag = this.cursor >= 0 && this.cursor < this.history.length - 1
            ? ` [time-travel -${(this.history.length - 1) - this.cursor}]`
            : "";
          frames.push({
            id: 1,
            name: `${snap.fn}${histTag}`,
            source: { name: path.basename(this.program), path: this.program },
            line: snap.line,
            column: 1
          });
          let fid = 2;
          for (const caller of snap.callers) {
            frames.push({
              id: fid++,
              name: caller.fn,
              source: { name: path.basename(this.program), path: this.program },
              line: caller.line || 1,
              column: 1
            });
          }
        }
        this._respond(req, { stackFrames: frames, totalFrames: frames.length });
        break;
      }

      case "scopes":
        this._respond(req, {
          scopes: [
            { name: "Locals", variablesReference: 1, expensive: false },
            { name: "QuantBit Runtime", variablesReference: 2, expensive: false }
          ]
        });
        break;

      case "variables": {
        const snap = this._activeSnapshot();
        const ref = args.variablesReference;
        const vars = [];
        if (snap && ref === 1) {
          for (const v of snap.locals) {
            vars.push({ name: v.name, value: v.value, type: v.type, variablesReference: 0 });
          }
        } else if (snap && ref === 2) {
          const posLabel = (this.cursor >= 0 && this.cursor < this.history.length - 1)
            ? `history #${this.cursor + 1}/${this.history.length} (-${this.history.length - 1 - this.cursor})`
            : `live (#${this.history.length})`;
          vars.push(
            { name: "function", value: snap.fn, type: "str", variablesReference: 0 },
            { name: "call_depth", value: String(snap.depth), type: "int", variablesReference: 0 },
            { name: "steps_executed", value: String(snap.steps), type: "int", variablesReference: 0 },
            { name: "elapsed_ms", value: `${(snap.elapsedUs / 1000).toFixed(3)} ms`, type: "f64", variablesReference: 0 },
            { name: "compile_time_ms", value: `${this.compileMs} ms`, type: "int", variablesReference: 0 },
            { name: "binary_size", value: `${this.binSize.toLocaleString()} bytes`, type: "int", variablesReference: 0 },
            { name: "time_travel", value: posLabel, type: "str", variablesReference: 0 }
          );
        }
        this._respond(req, { variables: vars });
        break;
      }

      case "continue":
        this._respond(req, { allThreadsContinued: true });
        if (this.childExitedOnException) {
          this._cleanup();
          if (!this.terminated) {
            this.terminated = true;
            this._event("exited", { exitCode: 1 });
            this._event("terminated");
          }
          break;
        }
        this.cursor = -1;
        this.isStopped = false;
        this._sendCmd("C");
        break;

      case "next":
        this._respond(req);
        if (this.cursor >= 0 && this.cursor < this.history.length - 1) {
          this.cursor++;
          if (this.cursor === this.history.length - 1) this.cursor = -1;
          this._event("stopped", { reason: "step", threadId: 1, allThreadsStopped: true });
        } else {
          this.cursor = -1;
          this.isStopped = false;
          this._sendCmd("O");
        }
        break;

      case "stepIn":
        this._respond(req);
        this.cursor = -1;
        this.isStopped = false;
        this._sendCmd("I");
        break;

      case "stepOut":
        this._respond(req);
        this.cursor = -1;
        this.isStopped = false;
        this._sendCmd("U");
        break;

      case "stepBack":
      case "reverseContinue":
        this._respond(req);
        if (this.history.length > 1) {
          if (this.cursor < 0) this.cursor = this.history.length - 2;
          else if (this.cursor > 0) this.cursor--;
          this._event("stopped", {
            reason: "step",
            description: "Time-Travel Step Back",
            threadId: 1,
            allThreadsStopped: true
          });
        } else {
          this._console("[qb-debug] Already at the earliest recorded snapshot.\n");
        }
        break;

      case "pause":
        this._respond(req);
        this._sendCmd("I");
        break;

      case "evaluate": {
        const expr = String(args.expression || "").trim();
        const snap = this._activeSnapshot();
        if (expr === ":history") {
          const lines = this.history.slice(-10).map((h, idx) => {
            const realIdx = this.history.length - Math.min(10, this.history.length) + idx;
            return `#${realIdx + 1} ${h.fn}:${h.line} (${h.locals.map((v) => `${v.name}=${v.value}`).join(", ")})`;
          });
          this._respond(req, { result: lines.join("\n") || "(no snapshots yet)", variablesReference: 0 });
          break;
        }
        if (expr === ":back") {
          if (this.history.length > 1) {
            this.cursor = this.cursor < 0 ? this.history.length - 2 : Math.max(0, this.cursor - 1);
            this._event("stopped", { reason: "step", threadId: 1, allThreadsStopped: true });
            const cur = this._activeSnapshot();
            this._respond(req, { result: `Stepped back to ${cur.fn}:${cur.line}`, variablesReference: 0 });
          } else {
            this._respond(req, { result: "At earliest snapshot", variablesReference: 0 });
          }
          break;
        }
        if (expr === ":size" || expr === ":mem") {
          this._respond(req, {
            result: `binary=${this.binSize}B, compile=${this.compileMs}ms, steps=${snap ? snap.steps : 0}, snapshots=${this.history.length}`,
            variablesReference: 0
          });
          break;
        }
        if (!snap) {
          this._respond(req, { result: "<unavailable>", variablesReference: 0 });
          break;
        }
        const ev = evalExprWithLocals(expr, snap.locals);
        if (ev.ok) {
          this._respond(req, { result: String(ev.value), type: typeof ev.value, variablesReference: 0 });
        } else {
          this._respond(req, undefined, false, ev.error);
        }
        break;
      }

      case "terminate":
      case "disconnect":
        this._respond(req);
        this._cleanup();
        process.exit(0);
        break;

      default:
        this._respond(req, {});
        break;
    }
  }

  _compileAndLaunch() {
    this.launchPending = false;
    if (!fs.existsSync(this.program)) {
      this._console(`[qb-debug] File not found: ${this.program}\n`, "stderr");
      this._event("terminated");
      return;
    }

    this.server = net.createServer((sock) => {
      this.socket = sock;
      sock.setEncoding("utf8");
      sock.on("data", (d) => this._onTargetData(d));
      sock.on("close", () => { this.socket = null; });
    });

    this.server.listen(0, "127.0.0.1", () => {
      this.port = this.server.address().port;
      const src = fs.readFileSync(this.program, "utf8");
      const dir = path.dirname(this.program);
      const instRes = instrumentQuantBitSource(src, this.port, this.breakpoints.keys(), this.stopOnEntry, dir);
      const inst = instRes.code;
      this.lineMap = instRes.lineMap;
      if (instRes.capRelaxed) {
        this._console("[qb-debug] note: @cap(...) contracts relaxed inside temporary debug copy for socket instrumentation.\n");
      }

      const nonce = `${process.pid}_${Date.now()}`;
      this.tmpSrc = path.join(os.tmpdir(), `qb_dbg_${nonce}.qb`);
      this.tmpBin = path.join(os.tmpdir(), `qb_dbg_${nonce}${process.platform === "win32" ? ".exe" : ""}`);
      fs.writeFileSync(this.tmpSrc, inst, "utf8");

      const t0 = Date.now();
      const comp = cp.spawnSync(this.qbqPath, ["--debug", this.tmpSrc, this.tmpBin], {
        cwd: this.cwd,
        encoding: "utf8"
      });
      this.compileMs = Date.now() - t0;

      if (comp.status !== 0) {
        const msg = this._remapDiagnostic((comp.stderr || comp.stdout || "qbq --debug failed").trim());
        this._console(`[qb-debug] Compile failed (${this.compileMs}ms):\n${msg}\n`, "stderr");
        this._cleanup();
        this._event("terminated");
        return;
      }

      try {
        if (process.platform !== "win32") fs.chmodSync(this.tmpBin, 0o755);
        this.binSize = fs.statSync(this.tmpBin).size;
      } catch (_) {}

      this._console(`[qb-debug] Built ${path.basename(this.program)} (${this.binSize.toLocaleString()} bytes) in ${this.compileMs}ms — native DAP session active.\n`);

      this.child = cp.spawn(this.tmpBin, this.args, {
        cwd: this.cwd,
        stdio: ["ignore", "pipe", "pipe"]
      });

      this.child.stdout.on("data", (d) => this._console(d.toString("utf8"), "stdout"));
      this.child.stderr.on("data", (d) => {
        const s = this._remapDiagnostic(d.toString("utf8"));
        this.lastStderr += s;
        this._console(s, "stderr");
      });

      this.child.on("exit", (code, sig) => {
        if (code !== 0 && this.lastStderr && /(panic:|assertion failed|runtime error:|\[QB-SAN\])/.test(this.lastStderr)) {
          const lineMatch = /:(\d+):/.exec(this.lastStderr);
          const crashMsg = this._remapDiagnostic(this.lastStderr.split("\n")[0].trim());
          const lastSnap = this.history.length > 0 ? this.history[this.history.length - 1] : null;
          this.history.push({
            line: lineMatch ? parseInt(lineMatch[1], 10) : (lastSnap ? lastSnap.line : 1),
            fn: lastSnap ? lastSnap.fn : "<crash>",
            depth: lastSnap ? lastSnap.depth : 0,
            steps: lastSnap ? lastSnap.steps : 0,
            elapsedUs: lastSnap ? lastSnap.elapsedUs : 0,
            callers: lastSnap ? lastSnap.callers : [],
            locals: lastSnap ? lastSnap.locals : []
          });
          this.cursor = -1;
          this.childExitedOnException = true;
          this._event("stopped", {
            reason: "exception",
            description: "QuantBit Runtime Trap",
            text: crashMsg,
            threadId: 1,
            allThreadsStopped: true
          });
          return;
        }
        this._cleanup();
        if (!this.terminated) {
          this.terminated = true;
          this._console(`[qb-debug] Process exited (code=${code === null ? sig : code}).\n`);
          this._event("exited", { exitCode: code == null ? 0 : code });
          this._event("terminated");
        }
      });
    });
  }

  _onTargetData(chunk) {
    this.sockBuf += chunk;
    let nl;
    while ((nl = this.sockBuf.indexOf("\n")) >= 0) {
      const line = this.sockBuf.slice(0, nl).trim();
      this.sockBuf = this.sockBuf.slice(nl + 1);
      if (!line) continue;

      if (line === "READY") {
        this._syncBreakpointsToTarget();
        this._sendCmd(this.stopOnEntry ? "I" : "C");
        continue;
      }

      if (line.startsWith("STOP|")) {
        const parts = splitEscaped(line, "|");
        const ln = parseInt(parts[1] || "1", 10);
        const stopCode = parseInt(parts[2] || "1", 10); // 2=bp, 1=step
        const depth = parseInt(parts[3] || "0", 10);
        const steps = parseInt(parts[4] || "0", 10);
        const elapsedUs = parseInt(parts[5] || "0", 10);
        const fnName = unescapeField(parts[6] || "<main>");
        const callersRaw = parts[7] || "";
        const localsRaw = parts[8] || "";

        const callers = [];
        if (callersRaw) {
          for (const c of callersRaw.split(",")) {
            const at = c.lastIndexOf("@");
            if (at > 0) {
              callers.push({ fn: unescapeField(c.slice(0, at)), line: parseInt(c.slice(at + 1), 10) || 1 });
            }
          }
        }
        const locals = parseLocals(localsRaw);

        // Evaluate breakpoint conditions, hit counts & logpoints
        const bp = this.breakpoints.get(ln);
        const isStep = (stopCode & 1) !== 0;
        const isBp = (stopCode & 2) !== 0;
        let bpTriggered = isBp;
        if (isBp && bp) {
          bp.hits = (bp.hits || 0) + 1;
          if (bp.condition) {
            const ev = evalExprWithLocals(bp.condition, locals);
            if (!ev.ok || !ev.value) bpTriggered = false;
          }
          if (bpTriggered && bp.hitCondition && !checkHitCondition(bp.hits, bp.hitCondition)) {
            bpTriggered = false;
          }
          if (bpTriggered && bp.logMessage) {
            const msg = bp.logMessage.replace(/\{([^}]+)\}/g, (_m, ex) => {
              const ev = evalExprWithLocals(ex.trim(), locals);
              return ev.ok ? String(ev.value) : `{${ex}}`;
            });
            this._console(`[logpoint:${ln}] ${msg}\n`);
            bpTriggered = false;
          }
        }
        if (!bpTriggered && !isStep) {
          this._sendCmd("C");
          continue;
        }

        const snap = { line: ln, fn: fnName, depth, steps, elapsedUs, callers, locals };
        this.history.push(snap);
        if (this.history.length > 5000) this.history.shift();
        this.cursor = -1;
        this.isStopped = true;

        this._event("stopped", {
          reason: bpTriggered ? "breakpoint" : "step",
          threadId: 1,
          allThreadsStopped: true
        });
      }
    }
  }

  _cleanup() {
    try { if (this.child && !this.child.killed) this.child.kill(); } catch (_) {}
    try { if (this.socket && !this.socket.destroyed) this.socket.destroy(); } catch (_) {}
    try { if (this.server) this.server.close(); } catch (_) {}
    try { if (this.tmpSrc && fs.existsSync(this.tmpSrc)) fs.unlinkSync(this.tmpSrc); } catch (_) {}
    try { if (this.tmpBin && fs.existsSync(this.tmpBin)) fs.unlinkSync(this.tmpBin); } catch (_) {}
    this.tmpSrc = "";
    this.tmpBin = "";
  }
}

if (require.main === module) {
  const session = new QuantBitDebugSession(process.stdin, process.stdout);
  session.start();
}

module.exports = {
  QuantBitDebugSession,
  instrumentQuantBitSource
};
