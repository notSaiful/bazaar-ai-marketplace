#!/usr/bin/env bash
# Builds the official Supabase Auth server (GoTrue) into .local/bin/gotrue using a project-local Go toolchain. No global installs, no sudo.
set -euo pipefail
cd "$(dirname "$0")/.."
AUTH_VERSION="${AUTH_VERSION:-v2.199.0}"
mkdir -p .local/dl .local/src .local/bin .local/gopath .local/gocache
if [ ! -x .local/goroot/bin/go ]; then
  OS=$(uname -s | tr '[:upper:]' '[:lower:]'); ARCH=$(uname -m); [ "$ARCH" = "x86_64" ] && ARCH=amd64; [ "$ARCH" = "aarch64" ] && ARCH=arm64
  meta=$(OS=$OS ARCH=$ARCH curl -sL "https://go.dev/dl/?mode=json" | OS=$OS ARCH=$ARCH python3 -c "import os,sys,json; r=json.load(sys.stdin)[0]; f=[x for x in r['files'] if x['os']==os.environ['OS'] and x['arch']==os.environ['ARCH'] and x['kind']=='archive'][0]; print(f['filename'], f['sha256'])")
  set -- $meta
  curl -sL "https://go.dev/dl/$1" -o ".local/dl/$1"
  echo "$2  .local/dl/$1" | shasum -a 256 -c -
  mkdir -p .local/goroot && tar -xzf ".local/dl/$1" -C .local/goroot --strip-components=1
fi
[ -d .local/src/auth ] || git clone --depth 1 --branch "$AUTH_VERSION" https://github.com/supabase/auth.git .local/src/auth
( cd .local/src/auth && GOPATH="$PWD/../../gopath" GOCACHE="$PWD/../../gocache" GOFLAGS=-mod=mod ../../goroot/bin/go build -o ../../bin/gotrue . )
echo "built .local/bin/gotrue ($AUTH_VERSION)"
