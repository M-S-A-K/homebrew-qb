<p align="center">
  <img src="https://raw.githubusercontent.com/M-S-A-K/homebrew-qb/main/assets/logo.png" width="140" alt="QuantBit" />
</p>

<h1 align="center">QuantBit (QB)</h1>

<p align="center">
  Language support, debugging, formatting, and live flow inspection for QuantBit (<code>.qb</code>).
</p>

---

Works across **VS Code**, **Cursor**, **Windsurf**, and **VSCodium**.

## Features
- **Language Server (`qbq lsp`):** diagnostics, hover, completions, go-to-definition, references, rename, inlay hints, signature help, and formatting.
- **Native Debugger:** breakpoints, conditional breakpoints, hit counts, logpoints, step-back navigation, inline variable values, and exact 64-bit integer inspection.
- **Build Inspector:** build timing, binary size, output preview, target switching, and static/memory checks.
- **Live Flow View:** interactive control-flow inspection directly in the editor.

## Install the Toolchain
- **macOS / Linux (Homebrew):**
  ```bash
  brew tap M-S-A-K/qb
  brew install qb
  ```
- **macOS / Linux (Direct Installer):**
  ```bash
  curl -fsSL https://raw.githubusercontent.com/M-S-A-K/homebrew-qb/main/install.sh | bash
  ```
- **Windows (PowerShell):**
  ```powershell
  irm https://raw.githubusercontent.com/M-S-A-K/homebrew-qb/main/install.ps1 | iex
  ```
- **Windows (Scoop):**
  ```powershell
  scoop bucket add qb https://github.com/M-S-A-K/homebrew-qb
  scoop install qb
  ```

## Settings
| Setting | Default | Description |
|---|---|---|
| `quantbit.qbqPath` | `"qbq"` | Path to the `qbq` executable. |
| `quantbit.enableLsp` | `true` | Enable the built-in QuantBit Language Server. |
| `quantbit.flowDockPosition` | `"panel"` | Where to open Live Flow (`panel`, `below`, or `beside`). |

## Links
- Official Distribution & Releases: https://github.com/M-S-A-K/homebrew-qb
- Issues: https://github.com/M-S-A-K/homebrew-qb/issues
