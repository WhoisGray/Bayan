#!/bin/sh
# Standalone fake-native macOS lifecycle fixture; does not test ScreenCaptureKit.
set -eu
if [ "$(uname -s)" != Darwin ]; then
  echo 'system_audio_test.sh requires macOS' >&2
  exit 1
fi
script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
binary=$(mktemp "${TMPDIR:-/tmp}/sttban-system-audio-tests.XXXXXX")
# Remove only the exact temporary file returned by mktemp under the selected directory.
case "$binary" in
  "${TMPDIR:-/tmp}"/sttban-system-audio-tests.??????) ;;
  *) echo 'Unexpected temporary path' >&2; exit 1 ;;
esac
trap 'rm -f -- "${binary:?}"' EXIT HUP INT TERM
rustc --edition=2021 --test "$script_dir/system_audio_tests.rs" -o "$binary"
"$binary"
