<!-- Copyright (c) 2026 Erick Bourgeois, Recess -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# All Cryptography Is Post-Quantum

> **Every piece of cryptography theatre adds, links, configures or documents is
> post-quantum, or is a recorded exception that names who forces it and when
> to revisit it.** This covers key exchange, signatures, anything encrypted or
> hashed, the libraries that do any of it, the CI that signs what is released,
> and the docs that tell an operator how to put TLS in front of theatre.
> Roadmap 00 (`.github/community/00-post-quantum-cryptography.md`) tracks
> bringing what already exists up to this rule.

The same rule governs banlieue (`.claude/rules/post-quantum-crypto.md` there).
theatre differs in one way: it mints no keys or certificates of its own. It is
a TLS client, a verifier of someone else's ID tokens, and a plain-HTTP server
behind the operator's ingress, so most of this rule is about what theatre
offers, what it accepts, and what it tells the reader it saw.

## Why

- **Harvest now, decrypt later.** theatre's links carry things worth
  recording: ID and refresh tokens to the broker and the issuer, Secret
  values and every watched object from the Kubernetes API, the workload's
  output. Traffic recorded today can be decrypted once a quantum computer
  exists, so classical key exchange is exposed **now** and comes first.
- **Forgery.** A classical signature (an ID token, a certificate, a release
  signature) can only be forged by someone who has a quantum computer at the
  time. That is later, but theatre must be ready to take a post-quantum
  signature the day its issuer can make one, not a release after.

## The rule

### 1. Libraries: only ones that can do post-quantum

Use a crypto library only if it implements ML-KEM (FIPS 203) **and** ML-DSA
(FIPS 204). Here that is **aws-lc-rs**, reached directly or through rustls.

- **Never** `ring`, OpenSSL bindings (`openssl`, `openssl-sys`,
  `native-tls`), or a RustCrypto signature or key-agreement crate (`p256`,
  `p384`, `ed25519-dalek`, `x25519-dalek`, `rsa`, `jsonwebtoken` on anything
  but aws-lc-rs).
- Hash-only and parsing crates (`sha2`, `x509-parser` without its `verify`
  or `ring` features) are fine: they neither agree keys nor sign.
- A new dependency that brings a banned crate into the built graph, even
  through a default feature, is a miss. Turn the feature off or pick another
  crate.
- Randomness for anything secret (cookie keys, session ids, PKCE verifiers,
  state, nonces) comes from `aws_lc_rs::rand`, 24 bytes or more. Secret
  comparisons use `aws_lc_rs::constant_time`.

### 2. Key exchange: X25519MLKEM768, TLS 1.3

- **Every TLS client config comes from `mediatore_proto::tls`**
  (`https_client_config`, `https_client_config_with_ca`), which is TLS 1.3
  only and offers `X25519MLKEM768` first. Never build a rustls config from a
  provider of theatre's own, and never turn off rustls's `prefer-post-quantum`.
- `mediatore_proto::tls::ensure_provider()` runs before any client is built
  (`src/main.rs`), so kube and reqwest get the same provider.
- **A peer theatre does not control** (the issuer, a Kubernetes API server, a
  proxy) may negotiate a classical group, as long as theatre offered the
  hybrid first and **shows the reader what was negotiated** (`src/probe.rs`).
  Each such peer is in roadmap 00's exceptions table with a *Revisit when*.
- **If theatre ever terminates TLS itself**, that listener is TLS 1.3 with
  `X25519MLKEM768` as its only group, as mediatore's sandbox listener is.
  Until then the listener is plain HTTP: loopback only, or behind an ingress
  whose TLS the deploy docs describe (see 5).

### 3. Signatures: take ML-DSA wherever theatre verifies

- theatre verifies ID tokens it did not sign. It accepts ML-DSA (`ML-DSA-44`,
  `ML-DSA-65`, `ML-DSA-87`) as soon as roadmap 00 phase B lands, and from
  then on any new verification path accepts ML-DSA from its first commit.
- A classical algorithm stays accepted only while the signer cannot do
  better (Dex signs RS256 today). **Never add a new classical algorithm to
  an accept list**, never accept a symmetric one (`HS*`) or `none`, and
  never accept RSA under 2048 bits, SHA-1 or MD5 in any signature.
- If theatre ever signs something (a cookie, a token, a certificate), the key
  is ML-DSA-65 when theatre is also the verifier, and ECDSA P-384 or larger
  when someone else verifies and cannot take ML-DSA yet. Never RSA-2048,
  P-256 or Ed25519 for a new key.
- Keys theatre does not choose (the issuer's, the cluster CA's, WebPKI, a
  TPM's endorsement key that theatre only hashes for display) are recorded as
  exceptions, not wrapped in a weaker check.

### 4. Symmetric primitives and hashes

- Hashes for integrity or identity are SHA-256 or larger. SHA-1 and MD5 are
  refused, never accepted as a fallback. (Git's own commit ids, which pin
  the GitHub Actions and the mediatore crates, are the recorded exception.)
- A truncated hash is for display only (`util::fingerprint`), never for a
  lookup or a comparison that grants anything.
- If theatre ever encrypts data, it is AES-256-GCM or ChaCha20-Poly1305, and
  anything encrypted to a public key uses a hybrid ML-KEM recipient (age 1.3
  or later with `mlkem768x25519`). Never AES-128 for new data, never a
  classical OpenPGP or RSA recipient.

### 5. Deploy files, CI, scripts and docs follow the same rule

- A doc or manifest that tells an operator to put TLS in front of theatre
  names the post-quantum setting (an ingress that offers `X25519MLKEM768`)
  and says what a reader gets on one that cannot.
- A script or doc that makes a key or a certificate names the algorithm
  explicitly (ML-DSA, or P-384 where the verifier cannot take it). It never
  takes a tool's default and never writes `rsa:2048`.
- Release signing (Cosign, build attestations, commit signatures) moves to a
  post-quantum scheme when the tool offers one. Until then each is in
  roadmap 00's exceptions table.

### 6. Never claim it without measuring it

"Post-quantum" in a doc, a changelog, a PR or **on a theatre page** is a
measured property. The pages already mark each fact as seen, derived,
reported or by design: a key exchange group is "seen" only when theatre's own
handshake negotiated it. Keep a test that fails if the property regresses
(the provider's group order, the accept list of token algorithms).

## Checks before finishing

```sh
cargo tree --target all -e normal,build -i ring          # "nothing to print"
cargo deny check bans                                     # ring and OpenSSL stay banned
rg -n 'p256|p384|ed25519-dalek|x25519-dalek|^rsa |native-tls|openssl|jsonwebtoken' Cargo.toml
rg -n 'ClientConfig::builder|ServerConfig::builder|CryptoProvider|kx_groups' src
rg -n 'rsa:2048|newkey rsa|ssh-keygen|RSA_PKCS1|ECDSA_P256|ED25519|"HS(256|384|512)"' src deploy scripts docs/src Makefile
```

The third and fourth print nothing. Each hit in the last one is either in
roadmap 00's inventory or gone. A new one is a miss.

## Checklist

- [ ] No crypto library without ML-KEM and ML-DSA in the built graph (`cargo tree -i ring` empty, `cargo deny check bans` passes)
- [ ] Every TLS config comes from `mediatore_proto::tls`: TLS 1.3, `X25519MLKEM768` offered first
- [ ] No new classical algorithm accepted; a new verification path takes ML-DSA
- [ ] SHA-256 or larger; secrets from `aws_lc_rs::rand`, compared in constant time
- [ ] Deploy docs and scripts name the post-quantum setting and the key algorithm
- [ ] Every post-quantum claim measured (by the probe or a test), and any new exception added to roadmap 00
