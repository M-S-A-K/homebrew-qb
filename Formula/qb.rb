class Qb < Formula
  desc "QuantBit (QB) Zero-Dependency Self-Hosted Native Systems Toolchain"
  homepage "https://github.com/M-S-A-K/homebrew-qb"
  version "2.0.0"
  license :cannot_represent

  on_macos do
    on_arm do
      url "https://github.com/M-S-A-K/homebrew-qb/releases/download/v2.0.0/quantbit-2.0.0-macos-arm64.tar.gz"
      sha256 "2fccb56693c6d4298d92545a41bdc8029fabb5812d1f3a8e9f9678e9cba4da09"
    end
  end

  on_linux do
    on_intel do
      url "https://github.com/M-S-A-K/homebrew-qb/releases/download/v2.0.0/quantbit-2.0.0-linux-x64.tar.gz"
      sha256 "cc911628b6bdae1e66993bb6f788d601ef84d42b65d56e49b4469a9fb8c12527"
    end
    on_arm do
      url "https://github.com/M-S-A-K/homebrew-qb/releases/download/v2.0.0/quantbit-2.0.0-linux-arm64.tar.gz"
      sha256 "1f55e6e20b4edc3a93a5b9a59db24e9c14beffa9333fe03d0cc23656525ca503"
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
