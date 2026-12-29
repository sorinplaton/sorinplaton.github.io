#!/usr/bin/env bash
# Install the VCF CLI that matches your Supervisor.
#   bash get-vcf.sh SUPERVISOR [--ca FILE | --insecure]   build served by that Supervisor
#   bash get-vcf.sh [--version X] [--source URL]          Broadcom's public folder (9.0.2), or a mirror
# --source takes a .tar.gz link, or a folder laid out like Broadcom's: OS/ARCH/vX/vcf-cli.tar.gz
# Options: --dir DIR (default: ~/.local/bin, or
# /usr/local/bin as root), --no-checksum, --uninstall
set -euo pipefail

PUBLIC=https://packages.broadcom.com/artifactory/vcf-distro/vcf-cli
die() { echo "error: $*" >&2; exit 1; }

supervisor='' source='' version='' uninstall='' nosum='' tls=()
if [ "$(id -u)" = 0 ]; then dir=/usr/local/bin; else dir=$HOME/.local/bin; fi
while [ $# -gt 0 ]; do
  case $1 in
    --ca)        [ -r "${2:-}" ] || die "--ca needs a readable file"; tls=(--cacert "$2"); shift ;;
    --insecure)  tls=(--insecure) ;;
    --version)   version=${2:?--version needs a value}; shift ;;
    --source)    source=${2:?--source needs a value}; shift ;;
    --dir)       dir=${2:?--dir needs a value}; shift ;;
    --no-checksum) nosum=1 ;;
    --uninstall) uninstall=1 ;;
    -*)          die "unknown option $1" ;;
    *)           supervisor=${1#https://}; supervisor=${supervisor%/} ;;
  esac
  shift
done

if [ -n "$uninstall" ]; then rm -f "$dir/vcf"; echo "removed $dir/vcf"; exit 0; fi

[ -z "$supervisor" ] || [ -z "$version$source" ] || die "a Supervisor serves its own build; drop --version and --source"

os=$(uname -s | tr '[:upper:]' '[:lower:]')
case $os in linux|darwin) ;; *) die "unsupported system: $os" ;; esac
case $(uname -m) in
  x86_64) arch=amd64 ;; aarch64|arm64) arch=arm64 ;; *) die "unsupported CPU: $(uname -m)" ;;
esac

get() { curl -fsSL --connect-timeout 10 ${tls[@]+"${tls[@]}"} "$@"; }
sha() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }
# The Supervisor's page builds its link from buildInfo.json (version + build number); without that file it uses the
# default version written in its script.js. The same two steps are followed here.
find_link() {
  local base="https://$supervisor" info ver build
  field() { grep -oE "\"$1\" *: *\"?[^\",}]+" <<<"$info" | head -n1 | sed -E 's/.*: *"?//'; }
  get "$base/" >/dev/null || die "cannot read $base/ (private certificate? use --ca FILE)"
  info=$(get "$base/resources/cliBuildInfo/buildInfo.json" 2>/dev/null || true)
  ver=$(field version || true); build=$(field buildNumber || true)
  [ -n "$ver" ] || ver=$(get "$base/resources/scripts/script.js" 2>/dev/null | sed -nE "s/^var vcfCliVersion = '([^']+)'.*/\1/p" || true)
  [ -n "$ver" ] || die "$base/ does not offer the VCF CLI; use --version or --source"
  echo "$base/wcp/vcf-cli/v${ver#v}/${build:+$build/}$os/$arch/vcf-cli.tar.gz"
}

if [ -n "$supervisor" ]; then url=$(find_link)
else
  case $source in
    *.tar.gz) [ -z "$version" ] || die "--version does not apply to a direct .tar.gz link"; url=$source ;;
    *) version=${version:-9.0.2}; source=${source:-$PUBLIC}; url=${source%/}/$os/$arch/v${version#v}/vcf-cli.tar.gz ;;
  esac
fi

tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
echo "downloading $url"
get -o "$tmp/cli.tar.gz" "$url" || {
  [ -z "$supervisor" ] || die "the Supervisor offers this build but its depot does not hold the file; an administrator has to download the VCF CLI to the depot (or run this script without a Supervisor for the public 9.0.2)"
  die "download failed (does that version exist there?)"
}
want=$(get "${url%/*}/sha256sum.txt" 2>/dev/null | grep -oE '^[0-9a-f]{64}' | head -n1 || true)
if [ -n "$want" ]; then
  [ "$(sha "$tmp/cli.tar.gz")" = "$want" ] || die "checksum mismatch, nothing installed"
  echo "checksum ok"
elif [ -n "$nosum" ]; then
  echo "checksum skipped"
else
  die "no sha256sum.txt next to the download, nothing installed (--no-checksum to accept that)"
fi

tar -xzf "$tmp/cli.tar.gz" -C "$tmp"
bin=$(find "$tmp" -type f -name 'vcf-cli*' ! -name '*.tar.gz' | head -n1)
[ -n "$bin" ] || die "no vcf-cli binary in the archive"
chmod +x "$bin"
if [ -f "$dir/vcf" ] && [ "$(sha "$bin")" = "$(sha "$dir/vcf")" ]; then
  echo "already up to date: $dir/vcf"
else
  mkdir -p "$dir"; install -m 0755 "$bin" "$dir/vcf"; echo "installed $dir/vcf"
fi
"$dir/vcf" version
# The CLI starts "vcf" again by name when it logs in, so an older copy earlier in the PATH breaks the login.
first=$(command -v vcf || true)
if [ "$first" != "$dir/vcf" ]; then
  [ -z "$first" ] || echo "warning: $first comes first in your PATH and would be used instead"
  echo "put the new one first: export PATH=\"$dir:\$PATH\""
fi
[ -z "$supervisor" ] || echo "next: vcf context create my-supervisor --endpoint https://$supervisor --type k8s"
