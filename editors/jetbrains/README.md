# QuantBit for JetBrains IDEs (IntelliJ IDEA, CLion, WebStorm, Fleet)

1. **Syntax Highlighting (Zero Plugin Build Needed):**
   - Open **Settings -> Editor -> TextMate Bundles** -> click **+** and select `editors/vscode-quantbit/`.
2. **Full LSP (`qbq lsp` v2.0.0) via LSP4IJ:**
   - Install **LSP4IJ** from JetBrains Marketplace.
   - Add a new Language Server:
     - **Name:** `QuantBit`
     - **Command:** `qbq lsp`
     - **File name pattern:** `*.qb`
