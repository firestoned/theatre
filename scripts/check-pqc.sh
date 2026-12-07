#!/usr/bin/env bash
# Copyright (c) 2026 Erick Bourgeois, Recess
# SPDX-License-Identifier: Apache-2.0
#
# The post-quantum gate (`make check-pqc`): the checks of .claude/rules/post-quantum-crypto.md,
# made to fail. Roadmap 00 (.github/community/00-post-quantum-cryptography.md) has the
# inventory the last check is held against. cargo-deny bans the same crates (`make deny`);
# this also holds what cargo-deny cannot see: the code and the docs.
set -euo pipefail
cd "$(dirname "$0")/.."

# grep -a throughout: a file grep takes for binary would otherwise match without a line, and
# pass.
fail=0
miss() { echo "✗ $1" >&2; fail=1; }

# 1. No crypto library without ML-KEM and ML-DSA in the built graph. A crate that is in
#    Cargo.lock but never built (ring, an optional dependency of rustls-webpki) is fine.
for crate in ring openssl openssl-sys native-tls p256 p384 ed25519-dalek x25519-dalek rsa jsonwebtoken; do
  err=$(mktemp)
  out=$(cargo tree --locked --target all -e normal,build -i "$crate" 2>"$err" || true)
  if [ -n "$out" ]; then
    miss "$crate is in the built graph (aws-lc-rs is the only crypto library):"
    echo "$out" >&2
  elif ! grep -qE 'nothing to print|did not match any packages' "$err"; then
    miss "cargo tree could not answer for $crate:"
    cat "$err" >&2
  fi
  rm -f "$err"
done

# 2. None of them named in Cargo.toml either, behind a feature or a target.
if hits=$(grep -anE 'p256|p384|ed25519-dalek|x25519-dalek|^rsa |native-tls|openssl|jsonwebtoken' Cargo.toml); then
  miss "Cargo.toml names a classical crypto crate:"
  echo "$hits" >&2
fi

# 3. Every TLS config comes from mediatore_proto::tls: theatre builds none, and picks no
#    provider or key exchange group of its own. (tests/pqc.rs reads the order; it is not src.)
if hits=$(grep -arnE 'ClientConfig::builder|ServerConfig::builder|CryptoProvider|kx_groups' src); then
  miss "src builds a TLS config or a provider of its own (use mediatore_proto::tls):"
  echo "$hits" >&2
fi

# 4. Classical algorithms by name. The only place they may be is the ID-token verifier, whose
#    accept list roadmap 00 records as an exception. Anywhere else is new: remove it, or add it
#    to the roadmap's inventory and to INVENTORY here in the same change.
INVENTORY='^src/signin\.rs:'
if hits=$(grep -arnE --exclude=check-pqc.sh \
    'rsa:2048|newkey rsa|ssh-keygen|RSA_PKCS1|ECDSA_P256|ED25519|"HS(256|384|512)"' \
    src deploy scripts docs/src Makefile | grep -avE "$INVENTORY"); then
  miss "a classical algorithm outside roadmap 00's inventory:"
  echo "$hits" >&2
fi

if [ "$fail" -ne 0 ]; then
  echo "check-pqc failed: see .claude/rules/post-quantum-crypto.md" >&2
  exit 1
fi
echo "✓ check-pqc: aws-lc-rs only, no TLS config of theatre's own, no classical algorithm outside the inventory"
