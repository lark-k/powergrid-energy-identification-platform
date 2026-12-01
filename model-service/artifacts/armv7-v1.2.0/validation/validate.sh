#!/bin/sh
set -eu
cd "$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)"
sha256sum -c SHA256SUMS
if [ -n "${SGCC_TEST_ARM_EMULATOR:-}" ]; then
    "$SGCC_TEST_ARM_EMULATOR" -cpu cortex-a7 -L "${SGCC_TEST_ARM_SYSROOT:?}" ./validation/sgcc_validate_armv7 "$@"
else
    ./validation/sgcc_validate_armv7 "$@"
fi
cat VERSION
printf '%s\n' 'VALIDATION_PASS'
