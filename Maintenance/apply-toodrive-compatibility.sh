#!/usr/bin/env bash

set -Eeuo pipefail

# The td CLI is installed separately from this repository. Keep the
# maintenance-specific compatibility patch idempotent and re-apply it after a
# td update or a service reinstall.
bundle_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
td_root="${TOODRIVE_SOURCE_ROOT:-${HOME:?HOME must be set}/.local/share/toodrive-cli}"
source_dir="${td_root}/src"

# The remote development install keeps the CLI source in ~/Documents/toodrive/cli
# rather than the packaged ~/.local/share/toodrive-cli location.
if [[ ! -d "$source_dir" && -d "${HOME}/Documents/toodrive/cli/src" ]]; then
  td_root="${HOME}/Documents/toodrive/cli"
  source_dir="${td_root}/src"
fi

if [[ ! -d "$source_dir" ]]; then
  printf 'Toodrive source directory not found; leaving td unchanged: %s\n' "$source_dir" >&2
  exit 0
fi

apply_patch_once() {
  local target="$1"
  local patch_file="$2"
  local marker="$3"
  local target_path="${source_dir}/${target}"

  [[ -f "$target_path" ]] || {
    printf 'Toodrive compatibility target not found: %s\n' "$target_path" >&2
    return 1
  }
  if grep -Fq "$marker" "$target_path"; then
    return 0
  fi
  cp -n "$target_path" "${target_path}.before-media-manager-compatibility" 2>/dev/null || true
  if ! patch --batch --forward -p1 -d "$td_root" < "${bundle_root}/${patch_file}"; then
    # A newer td checkout may already contain an incompatible-but-equivalent
    # implementation. Do not prevent the service from starting; leave a
    # visible warning and continue with the remaining compatibility patches.
    rm -f "${target_path}.rej"
    printf 'Toodrive compatibility patch did not apply cleanly: %s\n' "$target_path" >&2
  fi
}

# The cmd-torrent patches target current td (post-download hooks via
# after-cmd.ts). Never apply them to an older checkout: partial application
# would leave undeclared identifiers behind.
if grep -Fq "after-cmd.ts" "${source_dir}/cmd-torrent.ts" 2>/dev/null; then
  apply_patch_once "cmd-torrent.ts" "td-disk-size.patch" "let uploadSize = file.sizeBytes"
  apply_patch_once "cmd-torrent.ts" "td-audio-count.patch" "probeMediaStats"
else
  printf 'td checkout predates the after-cmd refactor; skipping cmd-torrent patches (update td): %s\n' "$td_root" >&2
fi
apply_patch_once "schema.ts" "td-schema.patch" "audioStreamCount: Type.Optional"
apply_patch_once "upload.ts" "td-upload.patch" "const PIPELINE_CONCURRENCY = 1"
if [[ -f "${source_dir}/after-cmd.ts" ]]; then
  apply_patch_once "after-cmd.ts" "td-hook-env.patch" "TD_LOCAL_PATH"
fi

printf 'Toodrive compatibility patches are current: %s\n' "$td_root"
