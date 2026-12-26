# Changelog

## 2.0.8
- Added Zed tree-sitter syntax highlighting grammar (`quantbit.wasm` built cleanly in CI).
- Compatibility update for QuantBit toolchain `v2.1.0` (`qb`, `qbq`, `qpkg`).

## 2.0.7
- Fixed target selection in the status bar and Command Palette, and wired target switching and static/memory summaries into the Build Inspector.
- Hardened debugger expression evaluation with exact 64-bit integer precision, moved debug temp files out of project directories, remapped panic lines back to original source files, and kept crash sessions open for inspection.
- Fixed top-level breakpoints when `fn main()` precedes top-level statements and added support for debugging files with capability annotations.
- Made formatting and toolchain detection non-blocking, fixed TextMate operator and f-string highlighting, preserved LSP completion details and quick-fix actions, and improved release smoke checks.

## 2.0.0
- Added native QuantBit DAP debugger with conditional breakpoints, hit counts, logpoints, step-back navigation, inline values, and crash inspection.
- Added language server integration with diagnostics, hover, completions, code lenses, formatting, and flow visualization.
- Added Build Inspector, TextMate grammar, and code snippets.
