#!/bin/sh
# Downloads Ether's Linux CLI for one release into a folder, checks it against
# the release's published SHA-256, and prints the binary's path.
#   .github/fetch-ether.sh 0.3.35 "$RUNNER_TEMP/ether-0.3.35"
# Releases up to 0.3.23 publish a bare ether-linux-amd64; later ones ship it
# inside ether_<version>_linux_amd64.tar.gz.
set -eu
v="$1"
dir="$2"
base="https://github.com/braedonsaunders/ether/releases/download/v$v"
mkdir -p "$dir"
cd "$dir"
curl -fsSL -o checksums.txt "$base/checksums.txt"
if grep -q ' ether-linux-amd64$' checksums.txt; then
  curl -fsSL -o ether-linux-amd64 "$base/ether-linux-amd64"
  grep ' ether-linux-amd64$' checksums.txt | sha256sum -c - >&2
  chmod +x ether-linux-amd64
  echo "$dir/ether-linux-amd64"
else
  tgz="ether_${v}_linux_amd64.tar.gz"
  curl -fsSL -o "$tgz" "$base/$tgz"
  grep " $tgz\$" checksums.txt | sha256sum -c - >&2
  mkdir -p unpacked
  tar -xzf "$tgz" -C unpacked
  bin=$(find unpacked -type f -name ether | head -n 1)
  test -n "$bin" || { echo "No ether binary in $tgz" >&2; exit 1; }
  chmod +x "$bin"
  echo "$dir/$bin"
fi
