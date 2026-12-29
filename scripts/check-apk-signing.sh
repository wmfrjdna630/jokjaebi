#!/usr/bin/env bash
set -euo pipefail

# Public certificate fingerprint of the established prod signing key.
readonly expected_sha256=3e9f084ccfbccb1e8de40e31de67f9e396e6bc46e815e706d5fa218d12a73ab7

fail() {
  printf '::error::%s\n' "$*" >&2
  exit 1
}

restore_keystore() {
  if [[ -z "${DEBUG_KEYSTORE_B64:-}" ]]; then
    if [[ "$1" != false ]]; then
      fail 'ANDROID_DEBUG_KEYSTORE_BASE64 Repository secret is required for prod APK builds.'
    fi
    printf '::warning::No fixed keystore. This dev-only build uses a runner debug key.\n'
    printf 'KEYSTORE_MODE=ephemeral\n' >> "$GITHUB_ENV"
    return
  fi

  keystore=$(mktemp "$RUNNER_TEMP/jokjebi-signing.XXXXXX")
  trap 'rm -f -- "$keystore"' EXIT
  if ! printf '%s' "$DEBUG_KEYSTORE_B64" | tr -d '[:space:]' | base64 --decode > "$keystore"; then
    fail 'ANDROID_DEBUG_KEYSTORE_BASE64 is not valid Base64.'
  fi
  if ! digest=$(keytool -exportcert -keystore "$keystore" -alias androiddebugkey -storepass android \
    | sha256sum | awk '{print $1}'); then
    fail 'Could not read androiddebugkey from the restored keystore.'
  fi
  if [[ "$digest" != "$expected_sha256" ]]; then
    fail "Keystore certificate SHA-256 mismatch. Expected $expected_sha256, got $digest."
  fi
  if ! keytool -certreq -keystore "$keystore" -alias androiddebugkey -storepass android -keypass android > /dev/null; then
    fail 'The restored keystore does not contain a usable androiddebugkey private key.'
  fi

  printf 'JOKJEBI_DEBUG_KEYSTORE_PATH=%s\nKEYSTORE_MODE=fixed\n' "$keystore" >> "$GITHUB_ENV"
  trap - EXIT
  printf 'Restored fixed keystore. Certificate SHA-256: %s\n' "$digest"
}

verify_apk() {
  apksigner=$(find "${ANDROID_HOME:?Set ANDROID_HOME to the Android SDK path}/build-tools" \
    -mindepth 3 -maxdepth 3 -type f -path '*/lib/apksigner.jar' | sort -V | tail -n 1)
  [[ -n "$apksigner" ]] || fail 'apksigner was not found. Install Android SDK Build-Tools.'

  if ! certs=$(java -jar "$apksigner" verify --verbose --print-certs "$1" 2>&1); then
    printf '%s\n' "$certs" >&2
    fail 'APK signature verification failed.'
  fi
  digest=$(printf '%s\n' "$certs" \
    | tr -d '\r' \
    | awk '/^Signer .*certificate SHA-256 digest:[[:space:]]*/ {v=$NF; gsub(/:/, "", v); print tolower(v)}')
  if [[ "$digest" != "$expected_sha256" ]]; then
    printf 'apksigner=%s\n%s\n' "$apksigner" "$certs" >&2
    summary=$(printf '%s' "$certs" | tr '\r\n' ' ' | cut -c1-240)
    fail "APK must have exactly one signer with SHA-256 $expected_sha256. Found: ${digest:-none}. Tool: $apksigner. Output: $summary"
  fi

  printf '%s\n' "$digest"
}

case "${1:-}" in
  restore) restore_keystore "${2:?Expected true for prod or false for dev-only}" ;;
  verify) verify_apk "${2:?Expected the APK path}" ;;
  *) fail 'Usage: check-apk-signing.sh restore <true|false> or verify <apk-path>' ;;
esac
