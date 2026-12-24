<p align="center">
  <img src="assets/logo.png" width="180" alt="QuantBit Logo" />
</p>

<h1 align="center">QuantBit (QB)</h1>

<p align="center">
  Official binary distribution and editor tooling for the <strong>QuantBit</strong> native systems toolchain.
</p>

<p align="center">
  <a href="https://github.com/M-S-A-K/homebrew-qb/releases/latest">Latest Release</a> ·
  <a href="https://github.com/M-S-A-K/homebrew-qb/issues">Issues</a> ·
  <a href="editors/README.md">Editor Tooling</a>
</p>

---

## Install

Precompiled binaries for **macOS** (Apple Silicon), **Linux** (x86-64, ARM64, RISC-V 64), and **Windows** (x86-64). Every archive is verified with `SHA256SUMS.txt` before installation.

| Platform | Method | Command |
| :--- | :--- | :--- |
| **macOS & Linux** | Homebrew | `brew tap M-S-A-K/qb && brew install qb` |
| **macOS & Linux** | Installer | `curl -fsSL https://raw.githubusercontent.com/M-S-A-K/homebrew-qb/main/install.sh \| bash` |
| **Windows** | PowerShell | `irm https://raw.githubusercontent.com/M-S-A-K/homebrew-qb/main/install.ps1 \| iex` |
| **Windows** | Scoop | `scoop bucket add qb https://github.com/M-S-A-K/homebrew-qb && scoop install qb` |

## Update

```bash
qb update --check
qb update
```

## Editor Support

Install the official **QuantBit (QB) Language & Debugger** extension for VS Code, Cursor, Windsurf, and VSCodium, or use the configs in [`editors/`](editors/README.md) for Neovim, Helix, Zed, Sublime Text, Emacs, and JetBrains IDEs.

## Verify Downloads

All release artifacts ship alongside `SHA256SUMS.txt` (and `IDE-SHA256SUMS.txt` for editor releases). Installers reject missing or mismatched checksums automatically.

## Repository Contents

This repository hosts only official installers, package manifests (`Formula/`, `bucket/`, `winget/`), brand assets, and editor integrations.
