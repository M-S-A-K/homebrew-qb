"use strict";

const cp = require("child_process");
const fs = require("fs");
const path = require("path");
const { TARGETS, detectHostTarget, analyzeQuantBitFile, renderInspectorHtml } = require("./qb-inspector");

function toFsPath(uriOrStr, vscode) {
  if (!uriOrStr) {
    const ed = vscode.window && vscode.window.activeTextEditor;
    return ed && ed.document && ed.document.fileName ? ed.document.fileName : "";
  }
  if (typeof uriOrStr === "string") {
    if (uriOrStr.startsWith("file://") && vscode.Uri && typeof vscode.Uri.parse === "function") {
      return vscode.Uri.parse(uriOrStr).fsPath;
    }
    return uriOrStr;
  }
  if (uriOrStr.fsPath) return uriOrStr.fsPath;
  return "";
}

function shellQuote(s) {
  if (process.platform === "win32") return `"${String(s).replace(/"/g, '\\"')}"`;
  return `'${String(s).replace(/'/g, "'\\''")}'`;
}

function registerNextLevelFeatures({ vscode, subs, qbqPath, resolveQbqPath, openFlowPanel }) {
  let activeTarget = detectHostTarget();
  let runTerminal = null;
  let inspectorPanel = null;
  let lastInspectedFile = "";

  // 1) Status Bar: Target Switcher (visible when editing .qb files)
  let targetStatus = null;
  if (vscode.window && typeof vscode.window.createStatusBarItem === "function") {
    const align = vscode.StatusBarAlignment ? vscode.StatusBarAlignment.Left : 1;
    targetStatus = vscode.window.createStatusBarItem(align, 90);
    targetStatus.command = "quantbit.selectTarget";
    targetStatus.tooltip = "Active QuantBit target — click to switch";
    const updateStatus = () => {
      targetStatus.text = `$(zap) QB: ${activeTarget}`;
      const ed = vscode.window.activeTextEditor;
      if (ed && ed.document && ed.document.languageId === "quantbit") targetStatus.show();
      else targetStatus.hide();
    };
    updateStatus();
    subs.push(targetStatus);
    if (typeof vscode.window.onDidChangeActiveTextEditor === "function") {
      subs.push(vscode.window.onDidChangeActiveTextEditor(updateStatus));
    }
  }

  // 2) Zero-Friction Toolchain Check (async, non-blocking) + 1-Click Official Installer
  const checkToolchain = () => {
    const exe = resolveQbqPath(qbqPath, vscode);
    cp.execFile(exe, ["--version"], { encoding: "utf8", timeout: 4000 }, (err) => {
      if (err && vscode.window && typeof vscode.window.showWarningMessage === "function") {
        vscode.window.showWarningMessage(
          "QuantBit (`qbq`) was not found on PATH. Install the official QuantBit v2.0 toolchain now?",
          "Install QuantBit",
          "Open Settings"
        ).then((choice) => {
          if (choice === "Install QuantBit" && vscode.commands) {
            vscode.commands.executeCommand("quantbit.installToolchain");
          } else if (choice === "Open Settings" && vscode.commands) {
            vscode.commands.executeCommand("workbench.action.openSettings", "quantbit.qbqPath");
          }
        });
      }
    });
  };
  const checkTimer = setTimeout(checkToolchain, 1500);
  subs.push({ dispose: () => clearTimeout(checkTimer) });

  // 3) Native QuantBit DAP Debugger (Zero External Tools — uses VS Code bundled Node via ELECTRON_RUN_AS_NODE=1)
  if (vscode.debug) {
    if (typeof vscode.debug.registerDebugAdapterDescriptorFactory === "function") {
      subs.push(vscode.debug.registerDebugAdapterDescriptorFactory("quantbit", {
        createDebugAdapterDescriptor() {
          const dapScript = path.join(__dirname, "qb-dap.js");
          const env = Object.assign({}, process.env, { ELECTRON_RUN_AS_NODE: "1" });
          return new vscode.DebugAdapterExecutable(process.execPath, [dapScript], { env });
        }
      }));
    }

    if (typeof vscode.debug.registerDebugConfigurationProvider === "function") {
      subs.push(vscode.debug.registerDebugConfigurationProvider("quantbit", {
        resolveDebugConfiguration(_folder, config) {
          const cfg = config && typeof config === "object" ? config : {};
          if (!cfg.type && !cfg.request && !cfg.name) {
            cfg.type = "quantbit";
            cfg.name = "Debug QuantBit File";
            cfg.request = "launch";
            cfg.program = "${file}";
          }
          if (!cfg.program) {
            const ed = vscode.window && vscode.window.activeTextEditor;
            if (ed && ed.document && ed.document.languageId === "quantbit") {
              cfg.program = ed.document.fileName;
            }
          }
          if (!cfg.qbqPath) {
            cfg.qbqPath = resolveQbqPath(qbqPath, vscode);
          }
          return cfg;
        }
      }));
    }
  }

  // 4) Inline Ghost Variable Values while stepping in the Debugger
  if (vscode.languages && typeof vscode.languages.registerInlineValuesProvider === "function") {
    subs.push(vscode.languages.registerInlineValuesProvider("quantbit", {
      provideInlineValues(document, viewport, context) {
        const out = [];
        const stopLine = context && context.stoppedLocation ? context.stoppedLocation.end.line : viewport.end.line;
        const maxLine = Math.min(viewport.end.line, stopLine);
        const kw = new Set(["fn", "let", "const", "if", "else", "while", "for", "in", "return", "defer", "match", "struct", "enum", "import", "int", "f64", "str", "bool", "true", "false", "clog", "pub", "priv", "break", "continue"]);
        for (let ln = viewport.start.line; ln <= maxLine; ln++) {
          const text = document.lineAt(ln).text;
          const m = text.match(/^\s*let\s+(?:(?:secret|mut|pub)\s+)*(?:(?:int|f64|str|bool|u8|i8|u16|i16|u32|i32|u64|i64)\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/);
          if (m && !kw.has(m[1])) {
            const col = text.indexOf(m[1]);
            const rng = new vscode.Range(ln, col, ln, col + m[1].length);
            out.push(new vscode.InlineValueVariableLookup(rng, m[1], false));
          }
        }
        return out;
      }
    }));
  }

  // 5) Build & Memory Inspector
  function renderAndShowInspector(filePath, tgtId) {
    const f = filePath || toFsPath(null, vscode);
    if (!f || !fs.existsSync(f)) {
      if (vscode.window && vscode.window.showWarningMessage) {
        vscode.window.showWarningMessage("Open and save a .qb file first to inspect build & memory metrics.");
      }
      return;
    }
    lastInspectedFile = f;
    if (tgtId) activeTarget = tgtId;
    if (targetStatus) targetStatus.text = `$(zap) QB: ${activeTarget}`;

    const exe = resolveQbqPath(qbqPath, vscode);
    const report = analyzeQuantBitFile(exe, f, activeTarget);

    if (!inspectorPanel && vscode.window && typeof vscode.window.createWebviewPanel === "function") {
      inspectorPanel = vscode.window.createWebviewPanel(
        "quantbitInspector",
        "QuantBit Build & Memory Inspector",
        vscode.ViewColumn ? vscode.ViewColumn.Beside : 2,
        { enableScripts: true, retainContextWhenHidden: true }
      );
      inspectorPanel.onDidDispose(() => { inspectorPanel = null; });
      inspectorPanel.webview.onDidReceiveMessage((msg) => {
        if (!msg) return;
        if (msg.type === "target" && msg.target) renderAndShowInspector(lastInspectedFile, msg.target);
        else if (msg.type === "refresh") renderAndShowInspector(lastInspectedFile, activeTarget);
        else if (msg.type === "run" && vscode.commands) vscode.commands.executeCommand("quantbit.runFile", lastInspectedFile);
        else if (msg.type === "debug" && vscode.commands) vscode.commands.executeCommand("quantbit.debugFile", lastInspectedFile);
        else if (msg.type === "flow" && typeof openFlowPanel === "function") openFlowPanel(vscode.Uri.file(lastInspectedFile).toString(), null);
      });
    }
    if (inspectorPanel) {
      inspectorPanel.title = `QB Inspector · ${path.basename(f)}`;
      inspectorPanel.webview.html = renderInspectorHtml(report);
    }
  }

  async function saveIfActive(filePath) {
    const ed = vscode.window && vscode.window.activeTextEditor;
    if (ed && ed.document && ed.document.isDirty && (!filePath || path.resolve(ed.document.fileName) === path.resolve(filePath))) {
      await ed.document.save();
    }
  }

  // 6) Commands
  if (vscode.commands && typeof vscode.commands.registerCommand === "function") {
    subs.push(
      vscode.commands.registerCommand("quantbit.runFile", async (uriArg) => {
        const f = toFsPath(uriArg, vscode);
        if (!f) return;
        await saveIfActive(f);
        const exe = resolveQbqPath(qbqPath, vscode);
        if (!runTerminal || runTerminal.exitStatus !== undefined) {
          runTerminal = vscode.window.createTerminal({ name: "QuantBit Run" });
        }
        runTerminal.show(true);
        runTerminal.sendText(`${shellQuote(exe)} run ${shellQuote(f)}`);
      }),

      vscode.commands.registerCommand("quantbit.debugFile", async (uriArg) => {
        const f = toFsPath(uriArg, vscode);
        if (!f) return;
        await saveIfActive(f);
        const folder = vscode.workspace && vscode.workspace.workspaceFolders ? vscode.workspace.workspaceFolders[0] : undefined;
        await vscode.debug.startDebugging(folder, {
          type: "quantbit",
          name: `Debug ${path.basename(f)}`,
          request: "launch",
          program: f,
          qbqPath: resolveQbqPath(qbqPath, vscode),
          stopOnEntry: false
        });
      }),

      vscode.commands.registerCommand("quantbit.debugFileStopOnEntry", async (uriArg) => {
        const f = toFsPath(uriArg, vscode);
        if (!f) return;
        await saveIfActive(f);
        const folder = vscode.workspace && vscode.workspace.workspaceFolders ? vscode.workspace.workspaceFolders[0] : undefined;
        await vscode.debug.startDebugging(folder, {
          type: "quantbit",
          name: `Debug ${path.basename(f)} (Entry)`,
          request: "launch",
          program: f,
          qbqPath: resolveQbqPath(qbqPath, vscode),
          stopOnEntry: true
        });
      }),

      vscode.commands.registerCommand("quantbit.debugStepBack", async () => {
        const sess = vscode.debug && vscode.debug.activeDebugSession;
        if (sess && sess.type === "quantbit") {
          await sess.customRequest("stepBack", { threadId: 1 });
        } else if (vscode.window && vscode.window.showInformationMessage) {
          vscode.window.showInformationMessage("Start a QuantBit debug session to use Time-Travel Step Back.");
        }
      }),

      vscode.commands.registerCommand("quantbit.showInspector", async (uriArg) => {
        const f = toFsPath(uriArg, vscode);
        await saveIfActive(f);
        renderAndShowInspector(f, activeTarget);
      }),

      vscode.commands.registerCommand("quantbit.selectTarget", async () => {
        if (!vscode.window || typeof vscode.window.showQuickPick !== "function") return;
        const pick = await vscode.window.showQuickPick(
          TARGETS.map((t) => ({
            label: t.id === activeTarget ? `$(check) ${t.id}` : t.id,
            description: `${t.label} · ${t.group}`,
            targetId: t.id
          })),
          { placeHolder: "Select QuantBit Target" }
        );
        if (pick) {
          activeTarget = pick.targetId;
          if (targetStatus) targetStatus.text = `$(zap) QB: ${activeTarget}`;
          if (inspectorPanel && lastInspectedFile) renderAndShowInspector(lastInspectedFile, activeTarget);
        }
      }),

      vscode.commands.registerCommand("quantbit.installToolchain", () => {
        if (!vscode.window || typeof vscode.window.createTerminal !== "function") return;
        const term = vscode.window.createTerminal({ name: "QuantBit Installer" });
        term.show(true);
        if (process.platform === "win32") {
          term.sendText("irm https://raw.githubusercontent.com/M-S-A-K/homebrew-qb/main/install.ps1 | iex");
        } else {
          term.sendText("curl -fsSL https://raw.githubusercontent.com/M-S-A-K/homebrew-qb/main/install.sh | sh");
        }
      })
    );
  }
}

module.exports = { registerNextLevelFeatures };
