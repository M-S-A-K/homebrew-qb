# QuantBit (QB) — Official Binary Distribution

Zero-dependency, self-hosted native systems toolchain (qbq, qb, qpkg, rv64_sim) for **macOS (Apple Silicon)**, **Linux (x86-64 / ARM64 / RISC-V 64)**, and **Windows (x86-64)**.

## Install (Zero Dependencies)

### macOS & Linux (Homebrew)
```bash
brew tap M-S-A-K/qb
brew install qb
```

### macOS & Linux (Direct Verified Installer)
```bash
curl -fsSL https://raw.githubusercontent.com/M-S-A-K/homebrew-qb/main/install.sh | bash
```

### Windows (PowerShell Verified Installer)
```powershell
irm https://raw.githubusercontent.com/M-S-A-K/homebrew-qb/main/install.ps1 | iex
```

### Windows (Scoop)
```powershell
scoop bucket add qb https://github.com/M-S-A-K/homebrew-qb
scoop install qb
```

## Auto-Update
```bash
qb update --check
qb update
```

Every release archive is cryptographically verified via SHA256SUMS.txt before installation.
