#!/bin/sh
set -eu
export PATH="/usr/local/cargo/bin:$PWD/cache/node/bin:$PATH"
export CARGO_HOME="$PWD/cache/cargo"
export npm_config_cache="$PWD/cache/npm"

# The Rust image supplies curl and tar. Only the Vite build needs Node.
version=24.19.0
if [ "$(node --version 2>/dev/null || true)" != "v$version" ]; then
  case "$(uname -m)" in
    x86_64) arch=x64; sha=f625d97cd707df4ff96254916fbc5ff014f09c09effe5a1e0ca8f6d41a8789d4 ;;
    aarch64) arch=arm64; sha=d28c8a5bf0a808f0ed434a1dce8c54ae98f0371c0bd86ac58abc613f73e6643f ;;
    *) echo "Unsupported Node architecture" >&2; exit 1 ;;
  esac
  mkdir -p cache/node
  curl -fsS --retry 3 "https://nodejs.org/dist/v$version/node-v$version-linux-$arch.tar.gz" -o cache/node.tar.gz
  echo "$sha  cache/node.tar.gz" | sha256sum -c -
  tar -xzf cache/node.tar.gz -C cache/node --strip-components=1
  rm cache/node.tar.gz
fi

npm ci --ignore-scripts --no-audit --no-fund
npm run build
cargo build --locked --jobs 4
