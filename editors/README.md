# QuantBit Editor Integrations

Editor integrations powered by `qbq lsp` and the QuantBit debug adapter (`qb-dap.js`).

| Editor | Setup |
| :--- | :--- |
| **VS Code, Cursor, Windsurf, VSCodium** | Install `quantbit-lang` from VS Code Marketplace, Open VSX, or `quantbit-lang-2.0.7.vsix`. |
| **Neovim (0.10+)** | `dofile("editors/neovim/quantbit.lua").setup()` |
| **Zed** | Install dev extension from `editors/zed/`. |
| **Helix** | Merge `editors/helix/languages.toml` into `~/.config/helix/languages.toml`. |
| **Sublime Text** | Copy `editors/sublime/*` into `Packages/User`. |
| **Emacs** | `(load-file "editors/emacs/quantbit-mode.el")` |
| **JetBrains (IntelliJ / CLion / Fleet)** | See `editors/jetbrains/README.md`. |
