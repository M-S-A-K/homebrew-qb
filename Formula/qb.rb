class Qb < Formula
  desc "QuantBit (QB) Zero-Dependency Self-Hosted Native Systems Toolchain"
  homepage "https://github.com/M-S-A-K/homebrew-qb"
  version "2.1.0"
  license :cannot_represent

  on_macos do
    on_arm do
      url "https://github.com/M-S-A-K/homebrew-qb/releases/download/v2.1.0/quantbit-2.1.0-macos-arm64.tar.gz"
      sha256 "3678571f9ff308aa2b6dc49159d9643f3aae9f8fe9861d9dab2596e28a197c93"
    end
  end

  on_linux do
    on_intel do
      url "https://github.com/M-S-A-K/homebrew-qb/releases/download/v2.1.0/quantbit-2.1.0-linux-x64.tar.gz"
      sha256 "ab0b013a308021e783817f4caec1d3fb5da7c06fff04bb53e37bedc645fbd6d7"
    end
    on_arm do
      url "https://github.com/M-S-A-K/homebrew-qb/releases/download/v2.1.0/quantbit-2.1.0-linux-arm64.tar.gz"
      sha256 "ad64e75c8a6f3c94560440b49730309f16dcca4ed8a42c0fdce80f1c390be0a1"
    end
  end

  def install
    bin.install Dir["bin/*"]
    (share/"quantbit").install "core", "std"
  end

  test do
    assert_match "qbq", shell_output("#{bin}/qbq --version")
  end
end
