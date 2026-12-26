#!/usr/bin/env bash
set -euo pipefail

PREFIX="${QB_PREFIX:-$HOME/.local/bin}"
DIST_REPO="${QB_DIST_REPO:-M-S-A-K/homebrew-qb}"
SCRIPT_DIR=""
if [[ -n "${BASH_SOURCE[0]:-}" && -f "${BASH_SOURCE[0]:-}" ]]; then
  SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
fi
FROM_DIST=""
RELEASE_URL=""
VERSION=""
TARGET=""
LOCAL_MODE=0

usage() {
  cat <<'EOF'
QuantBit (QB) Zero-Dependency Installer (macOS / Linux)

One-line remote install (auto-detects OS/ISA & verifies SHA-256):
  curl -fsSL https://raw.githubusercontent.com/M-S-A-K/homebrew-qb/main/install.sh | bash

Options:
  --local               Install from local ./build/ directory
  --from-dist <dir>     Install from a local dist directory containing SHA256SUMS.txt
  --release-url <url>   Download archive + SHA256SUMS.txt from custom release base URL
  --repo <owner/repo>   Public distribution GitHub repo (default: M-S-A-K/homebrew-qb)
  --prefix <dir>        Installation bin directory (default: $QB_PREFIX or $HOME/.local/bin)
  --version <ver>       Release version to install (default: latest)
  --target <slug>       Override target slug (macos-arm64, linux-x64, linux-arm64, linux-riscv64)
  -h, --help            Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --local) LOCAL_MODE=1; shift ;;
    --from-dist) FROM_DIST="$2"; shift 2 ;;
    --release-url) RELEASE_URL="$2"; shift 2 ;;
    --repo) DIST_REPO="$2"; shift 2 ;;
    --prefix) PREFIX="$2"; shift 2 ;;
    --version) VERSION="$2"; shift 2 ;;
    --target) TARGET="$2"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 1 ;;
  esac
done

sha256_file() {
  if command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | awk '{print $1}'
  elif command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | awk '{print $1}'
  else echo "ERROR: neither shasum nor sha256sum found" >&2; exit 1; fi
}

detect_host_target() {
  local os_name arch_name
  os_name="$(uname -s)"; arch_name="$(uname -m)"
  case "${os_name}:${arch_name}" in
    Darwin:arm64) echo "macos-arm64" ;;
    Linux:x86_64|Linux:amd64) echo "linux-x64" ;;
    Linux:aarch64|Linux:arm64) echo "linux-arm64" ;;
    Linux:riscv64) echo "linux-riscv64" ;;
    *) echo "ERROR: unsupported host platform ${os_name}:${arch_name}" >&2; exit 1 ;;
  esac
}

download_file() {
  if command -v curl >/dev/null 2>&1; then curl -fsSL "$1" -o "$2"
  elif command -v wget >/dev/null 2>&1; then wget -qO "$2" "$1"
  else echo "ERROR: curl or wget is required" >&2; exit 1; fi
}

verify_sha256_strict() {
  local sums_file="$1" file_path="$2" entry_name="$3"
  [[ -r "$sums_file" && -r "$file_path" ]] || { echo "ERROR: missing checksum or artifact — failing closed" >&2; exit 1; }
  local expected actual
  expected="$(awk -v f="$entry_name" '$2 == f { print tolower($1); exit }' "$sums_file")"
  [[ "$expected" =~ ^[0-9a-f]{64}$ ]] || { echo "ERROR: missing/malformed SHA-256 entry for $entry_name" >&2; exit 1; }
  actual="$(sha256_file "$file_path" | tr '[:upper:]' '[:lower:]')"
  if [[ "$actual" != "$expected" ]]; then
    echo "ERROR: SHA-256 mismatch for $entry_name (expected $expected, got $actual) — aborting" >&2; exit 1
  fi
}

if [[ "$LOCAL_MODE" -eq 1 ]] || { [[ -z "$FROM_DIST" && -z "$RELEASE_URL" && -n "$SCRIPT_DIR" && -x "$SCRIPT_DIR/build/qbq" && -x "$SCRIPT_DIR/build/qpkg" ]]; }; then
  mkdir -p "$PREFIX"
  for b in qbq qpkg qb rv64_sim; do
    if [[ -f "$SCRIPT_DIR/build/$b" ]]; then
      cp "$SCRIPT_DIR/build/$b" "$PREFIX/.$b.new"
      chmod +x "$PREFIX/.$b.new"
      mv -f "$PREFIX/.$b.new" "$PREFIX/$b"
    fi
  done
  echo "Installed QuantBit local toolchain into $PREFIX"
  "$PREFIX/qbq" --version
  exit 0
fi

HOST_TARGET="$(detect_host_target)"
[[ -z "$TARGET" ]] && TARGET="$HOST_TARGET"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/qb_install_XXXXXX")"
trap 'rm -rf "$WORK"' EXIT

SUMS_FILE="$WORK/SHA256SUMS.txt"
ARCHIVE_NAME=""
ARCHIVE_PATH=""

if [[ -n "$FROM_DIST" ]]; then
  [[ -r "$FROM_DIST/SHA256SUMS.txt" ]] || { echo "ERROR: SHA256SUMS.txt not found in $FROM_DIST" >&2; exit 1; }
  cp "$FROM_DIST/SHA256SUMS.txt" "$SUMS_FILE"
  if [[ -z "$VERSION" ]]; then
    ARCHIVE_NAME="$(awk -v t="-${TARGET}.tar.gz" '$2 ~ ("^quantbit-.*" t "$") { print $2; exit }' "$SUMS_FILE")"
  else
    ARCHIVE_NAME="quantbit-${VERSION}-${TARGET}.tar.gz"
  fi
  ARCHIVE_PATH="$FROM_DIST/$ARCHIVE_NAME"
else
  if [[ -z "$RELEASE_URL" ]]; then
    if [[ -n "$VERSION" ]]; then
      RELEASE_URL="https://github.com/${DIST_REPO}/releases/download/v${VERSION#v}"
    else
      RAW_VER=""
      if MAN_TMP="$WORK/manifest.json" && download_file "https://raw.githubusercontent.com/${DIST_REPO}/main/manifest.json" "$MAN_TMP" 2>/dev/null; then
        RAW_VER="$(sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$MAN_TMP" | head -n 1)"
      fi
      if [[ -n "$RAW_VER" ]]; then
        VERSION="$RAW_VER"
        RELEASE_URL="https://github.com/${DIST_REPO}/releases/download/v${VERSION#v}"
      else
        RELEASE_URL="https://github.com/${DIST_REPO}/releases/latest/download"
      fi
    fi
  fi
  BASE_URL="${RELEASE_URL%/}"
  download_file "${BASE_URL}/SHA256SUMS.txt" "$SUMS_FILE"
  if [[ -z "$VERSION" ]]; then
    ARCHIVE_NAME="$(awk -v t="-${TARGET}.tar.gz" '$2 ~ ("^quantbit-.*" t "$") { print $2; exit }' "$SUMS_FILE")"
    [[ -n "$ARCHIVE_NAME" ]] || { echo "ERROR: no release artifact found for target $TARGET" >&2; exit 1; }
  else
    ARCHIVE_NAME="quantbit-${VERSION#v}-${TARGET}.tar.gz"
  fi
  ARCHIVE_PATH="$WORK/$ARCHIVE_NAME"
  download_file "${BASE_URL}/${ARCHIVE_NAME}" "$ARCHIVE_PATH"
fi

verify_sha256_strict "$SUMS_FILE" "$ARCHIVE_PATH" "$ARCHIVE_NAME"
echo "SHA-256 verified: $ARCHIVE_NAME"

EXTRACT_DIR="$WORK/extract"
mkdir -p "$EXTRACT_DIR"
tar -xzf "$ARCHIVE_PATH" -C "$EXTRACT_DIR"
[[ -d "$EXTRACT_DIR/bin" ]] || { echo "ERROR: invalid archive (missing bin/)" >&2; exit 1; }

mkdir -p "$PREFIX"
for b in "$EXTRACT_DIR/bin/"*; do
  [[ -e "$b" ]] || continue
  bname="$(basename "$b")"
  cp "$b" "$PREFIX/.${bname}.new"
  chmod +x "$PREFIX/.${bname}.new"
  mv -f "$PREFIX/.${bname}.new" "$PREFIX/$bname"
done

SHARE_DIR="$(cd "$PREFIX/.." && pwd)/share/quantbit"
if [[ -d "$EXTRACT_DIR/core" || -d "$EXTRACT_DIR/std" ]]; then
  mkdir -p "$SHARE_DIR"
  [[ -d "$EXTRACT_DIR/core" ]] && { rm -rf "$SHARE_DIR/core"; cp -R "$EXTRACT_DIR/core" "$SHARE_DIR/"; }
  [[ -d "$EXTRACT_DIR/std" ]]  && { rm -rf "$SHARE_DIR/std";  cp -R "$EXTRACT_DIR/std" "$SHARE_DIR/"; }
fi

echo "Installed QuantBit ($ARCHIVE_NAME) into $PREFIX"
case ":${PATH}:" in
  *":${PREFIX}:"*) ;;
  *) echo "Add to your PATH: export PATH=\"${PREFIX}:\$PATH\"" ;;
esac
if [[ "$TARGET" == "$HOST_TARGET" && -x "$PREFIX/qbq" ]]; then
  "$PREFIX/qbq" --version
fi
