# QuantBit Zed Extension

Includes:
- `extension.toml` — `qbq-lsp` language server registration.
- `languages/quantbit/config.toml` — file suffix (`.qb`), comments, tabs, brackets.
- `languages/quantbit/highlights.scm` & `brackets.scm` — Tree-sitter highlight and bracket queries.
- `grammars/quantbit/grammar.js` & generated `src/parser.c` — Tree-sitter grammar generated and verified with `tree-sitter-cli` (no prebuilt `.wasm` or fake remote git URL committed).

To compile the grammar locally for Zed dev install:
```bash
cd grammars/quantbit
tree-sitter build --wasm -o quantbit.wasm
```
(Requires `tree-sitter-cli` plus a Wasm C toolchain such as `wasi-sdk` or Emscripten.)
