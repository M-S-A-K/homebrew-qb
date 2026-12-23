# QuantBit Universal IDE & Editor Suite (`v2.0.0`)

One native Language Server (`qbq lsp` v2.0.0) and one native Time-Travel Debug Adapter (`qb-dap.js`) powering every major editor:

| Editor | Support | Setup |
| :--- | :--- | :--- |
| **VS Code, Cursor, Windsurf, VSCodium, Trae** | Full LSP + Native DAP Debugger + Time-Travel + Inline Values + Build & Memory Inspector + Live Flow Studio | Install `quantbit-lang-2.0.0.vsix` (VS Code Marketplace & Open VSX) |
| **Neovim (0.10+)** | Native `vim.lsp` + `nvim-dap` + `:QuantBitRun` / `:QuantBitDebug` / `:QuantBitFormat` | `dofile("editors/neovim/quantbit.lua").setup()` |
| **Zed** | Native `qbq lsp` extension | Install dev extension from `editors/zed/` |
| **Helix** | Native `qbq lsp` + auto-format + DAP template | Merge `editors/helix/languages.toml` into `~/.config/helix/languages.toml` |
| **Sublime Text** | `LSP-quantbit` + Build/Format system | Copy `editors/sublime/*` into Packages/User |
| **Emacs** | `quantbit-mode` + Eglot LSP + Run/Format | `(load-file "editors/emacs/quantbit-mode.el")` |
| **JetBrains (IntelliJ / CLion / Fleet)** | TextMate grammar + `qbq lsp` via LSP4IJ | See `editors/jetbrains/README.md` |
