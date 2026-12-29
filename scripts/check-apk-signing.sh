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
  local sdk="${ANDROID_HOME:?Set ANDROID_HOME to the Android SDK path}"
  if [[ -f "$sdk/build-tools/36.0.0/lib/apksigner.jar" ]]; then
    apksigner="$sdk/build-tools/36.0.0/lib/apksigner.jar"
  else
    apksigner=$(find "$sdk/build-tools" \
      -mindepth 3 -maxdepth 3 -type f -path '*/lib/apksigner.jar' | sort -V | tail -n 1)
  fi
  [[ -n "$apksigner" ]] || fail 'apksigner was not found. Install Android SDK Build-Tools.'

  if ! certs=$(java -jar "$apksigner" verify --verbose --print-certs-pem "$1" 2>&1); then
    printf '%s\n' "$certs" >&2
    fail 'APK signature verification failed.'
  fi

  local clean_certs pem_count digest
  clean_certs=$(printf '%s\n' "$certs" | tr -d '\r')
  pem_count=$(printf '%s\n' "$clean_certs" | grep -c '^-----BEGIN CERTIFICATE-----$' || true)
  if [[ "$pem_count" -eq 1 ]]; then
    digest=$(printf '%s\n' "$clean_certs" \
      | awk '/^-----BEGIN CERTIFICATE-----$/{in_cert=1; next} /^-----END CERTIFICATE-----$/{in_cert=0; exit} in_cert{print}' \
      | base64 --decode | sha256sum | awk '{print tolower($1)}')
  elif [[ "$pem_count" -eq 0 ]]; then
    digest=$(printf '%s\n' "$clean_certs" \
      | awk 'tolower($0) ~ /certificate sha-256 digest:/ && tolower($0) !~ /source stamp/ {v=$NF; gsub(/:/, "", v); print tolower(v)}')
  else
    fail "APK must have exactly one signer certificate, found $pem_count PEM certificates."
  fi

  if [[ "$digest" != "$expected_sha256" ]]; then
    printf 'apksigner=%s\n%s\n' "$apksigner" "$clean_certs" >&2
    summary=$(printf '%s' "$clean_certs" | tr '\n' ' ' | tail -c 300)
    fail "APK must have exactly one signer with SHA-256 $expected_sha256. Found: ${digest:-none}. Tool: $apksigner. Tail: $summary"
  fi

  printf '%s\n' "$digest"
}

case "${1:-}" in
  restore) restore_keystore "${2:?Expected true for prod or false for dev-only}" ;;
  verify) verify_apk "${2:?Expected the APK path}" ;;
  *) fail 'Usage: check-apk-signing.sh restore <true|false> or verify <apk-path>' ;;
esac
