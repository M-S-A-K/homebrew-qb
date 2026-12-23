# QuantBit (QB) Language & Native Debugger

Official IDE extension for **QuantBit (`.qb`)** — compatible with **VS Code, Cursor, Windsurf, VSCodium, Trae, and GitHub Codespaces**.

## Features
- **Native Zero-Setup Debugger (DAP):** Gutter breakpoints, conditional breakpoints, hit-counts, logpoints, Step Over/Into/Out, **Time-Travel Step Back**, inline ghost variable values, live call stack, Debug Console evaluation, and automatic runtime trap freeze — works across macOS, Linux, and Windows with zero LLDB/GDB setup.
- **Clean Run & Debug CodeLenses:** Instant `▶ Run` and `🐞 Debug` directly above your entrypoint.
- **Built-in Language Server (`qbq lsp` v2.0.0):** Multi-tab diagnostics, hover docs, go-to-definition, completions, signature help, inlay hints, references, rename, document symbols, and native Format-on-Save (`qbq fmt`).
- **Build & Memory Inspector:** Inspect exact native binary size, compile/run latency, **Q-STMC memory conservation stats**, and switch across all **10 native targets** directly from the status bar.
- **QuantBit Live Flow Studio:** Interactive visual code flow view docked in the bottom panel or editor split.

## Quick Install Toolchain
- **macOS / Linux:** `curl -fsSL https://raw.githubusercontent.com/M-S-A-K/homebrew-qb/main/install.sh | sh`
- **Homebrew:** `brew tap M-S-A-K/qb && brew install qb`
- **Windows (PowerShell):** `irm https://raw.githubusercontent.com/M-S-A-K/homebrew-qb/main/install.ps1 | iex`
- **Scoop:** `scoop bucket add qb https://github.com/M-S-A-K/homebrew-qb && scoop install qb`
