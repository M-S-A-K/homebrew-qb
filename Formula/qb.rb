class Qb < Formula
  desc "QuantBit (QB) Zero-Dependency Self-Hosted Native Systems Toolchain"
  homepage "https://github.com/M-S-A-K/homebrew-qb"
  version "2.0.0"
  license :cannot_represent

  on_macos do
    on_arm do
      url "https://github.com/M-S-A-K/homebrew-qb/releases/download/v2.0.0/quantbit-2.0.0-macos-arm64.tar.gz"
      sha256 "32843655a7eca30674b830908f7be9b2e9de8122b120d3880fb724f7047aedeb"
    end
  end

  on_linux do
    on_intel do
      url "https://github.com/M-S-A-K/homebrew-qb/releases/download/v2.0.0/quantbit-2.0.0-linux-x64.tar.gz"
      sha256 "afdecf48cdc17fe09d7267c13575d332665bb170c7cd52839d03f0c9fbf9ddd2"
    end
    on_arm do
      url "https://github.com/M-S-A-K/homebrew-qb/releases/download/v2.0.0/quantbit-2.0.0-linux-arm64.tar.gz"
      sha256 "1041a6108f9fd784f42a5d1a8211f064dfcee7569366a034a6c9b892dd8db552"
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
