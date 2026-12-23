#!/usr/bin/env bash
set -euo pipefail

# Scans are advisory, so a failed installation only leaves them unavailable.
version=0.54.0
checksum=b36c5801904716563af712776979006d3f1ea238cad4df7f0abd620203101823

install() {
  [[ "$(uname -sm)" == "Linux x86_64" ]] || { echo "Kimün is only installed on Linux x86_64. Set binary elsewhere." >&2; return 1; }
  curl -fsSL --max-time 40 "https://github.com/lnds/kimun/releases/download/v$version/km-x86_64-unknown-linux-gnu.tar.gz" -o "$dir/km.tgz" &&
    echo "$checksum  $dir/km.tgz" | sha256sum -c - >&2 &&
    tar -xzf "$dir/km.tgz" -C "$dir" km
}

dir=$(mktemp -d "$RUNNER_TEMP/kimun-XXXXXXXX")
install || { rm -f "$dir/km"; echo "::warning::Could not install Kimün $version"; }
echo "binary=$dir/km" >> "$GITHUB_OUTPUT"
