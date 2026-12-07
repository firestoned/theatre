<!-- Copyright (c) 2026 Erick Bourgeois, Recess -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# 00: Post-quantum cryptography everywhere

> **Goal.** Bring every piece of cryptography in theatre up to
> `.claude/rules/post-quantum-crypto.md`: post-quantum key exchange on every
> link theatre opens, measured and shown; ML-DSA accepted wherever theatre
> verifies a signature; no crypto library in the graph that cannot do ML-KEM
> and ML-DSA; and deploy docs that name the post-quantum setting for the one
> link theatre does not terminate.
>
> **Stop condition.** Every TLS client theatre builds is TLS 1.3 and offers
> `X25519MLKEM768` first, with a test that says so and an opt-in mode that
> refuses anything else. The ID-token verifier takes ML-DSA. `deny.toml`
> bans every signature and key-agreement crate other than aws-lc-rs, and
> `make check-pqc` fails CI on a new exception. Every remaining classical
> algorithm is in the exceptions table below, naming the peer or verifier
> that forces it and when to revisit it.
>
> **Status (2026-12-07): in progress.** Key exchange is mostly there already
> (see the audit). Phase A (the guard rails) is done, ahead of phase 0: it
> needed none of that phase's decisions. Phases 0 and B to E are open.

Baseline when written: `909884a` (2026-12-03). theatre has no `docs/adr/` yet;
this roadmap's phase 0 writes its first, **ADR-0001**, and reserves
**ADR-0002** for the strict mode.

## Where theatre stands (audit, 2026-12-03)

theatre mints no keys and no certificates. Its cryptography is: four kinds of
TLS client, one verifier of ID tokens, some random secrets and SHA-256, and
whatever CI does to sign a release.

### Already post-quantum

- **The library.** rustls 0.23 on aws-lc-rs 1.19, built with
  `prefer-post-quantum`. `ring` and `openssl-sys` are banned in `deny.toml`,
  and `cargo tree --target all -i ring` prints nothing (the `ring` entry in
  `Cargo.lock` is an optional dependency of `rustls-webpki` that is never
  built). kube and reqwest are built without a provider of their own.
- **Key exchange to the broker and to the issuer.** Both clients take their
  config from `mediatore_proto::tls` (`https_client_config`, or the
  `_with_ca` form): TLS 1.3 only, `X25519MLKEM768` offered first. That is
  the broker client (`mediatore-client`), the sign-in client
  (`src/signin.rs`) and the probe (`src/probe.rs`).
- **The claim is measured, not assumed.** The probe makes theatre's own
  handshake with the broker and the issuer and shows the negotiated version,
  suite and group on the page, marked "seen".
- **Symmetric and random.** SHA-256 only (PKCE S256, session-id hashing, the
  token fingerprint shown on the page). Secrets come from
  `aws_lc_rs::rand` at 192 bits or more (cookie key 24 bytes, session id 32,
  state and nonce 24, PKCE verifier 32) and are compared with
  `aws_lc_rs::constant_time`. No SHA-1 or MD5 anywhere in `src/`.
- **Pins.** Base images by SHA-256 digest, crates by `Cargo.lock` SHA-256
  checksums, docs dependencies by hash.

### Not post-quantum

| # | What | Today | Who peers or verifies | Where |
| --- | --- | --- | --- | --- |
| 1 | Kubernetes API client: protocol version | TLS 1.3, **or TLS 1.2** (kube builds its own `ClientConfig::builder()`, and rustls's `tls12` feature is on). A TLS 1.2 handshake has no ML-KEM group at all | the API server | `kube` in `src/engine.rs` (`kube_config`), `src/signin.rs` (`user_client`), every watcher |
| 2 | Kubernetes API client: never measured | `X25519MLKEM768` is offered first (same provider), but nothing checks what the API server picked, and the page shows no group for this hop. This is the link that carries Secret values | the API server (Go 1.24 or later picks the hybrid by default) | `src/probe.rs` covers the broker and the issuer only |
| 3 | Classical fallback on every client | A peer without ML-KEM gets X25519, P-256 or P-384, silently apart from the probe's line on the page. There is no way to make theatre refuse | the broker (mediatore, ours, on the same rustls build), the issuer, the API server | `mediatore_proto::tls`, kube |
| 4 | ID-token signatures | RS256/384/512, ES256, ES384 and EdDSA accepted; **no ML-DSA**, though aws-lc-rs 1.19 has `ML_DSA_44/65/87` in its stable `signature` module | theatre verifies; Dex signs (RS256 by default) | `src/signin.rs` `verify_with_key`, `verify_signature` |
| 5 | Browser to a shared theatre | Plain HTTP from theatre; the TLS is the operator's ingress, and `deploy/README.md` says "an ingress with TLS" without naming a group. The ingress to Service hop is clear text inside the cluster. This link carries the session cookie and every page's data | the browser and the ingress | `deploy/README.md` step 4, `deploy/service.yaml` |
| 6 | No regression test and no gate | Nothing in this repo asserts the provider's group order or the token accept list, and CI has no PQC check. `deny.toml` bans only `ring` and `openssl-sys` | CI | `deny.toml`, `Makefile`, `.github/workflows/build.yaml` |
| 7 | Server certificates | RSA or ECDSA chains (WebPKI, the cluster CA, a private CA) | outside theatre | every TLS hop |
| 8 | Release signing | Cosign keyless (ECDSA P-256 certificates from Fulcio), GitHub build attestations (the same), commits signed with an Ed25519 OpenPGP key | Sigstore, GitHub, GnuPG | `.github/workflows/build.yaml`, `CONTRIBUTING.md` |
| 9 | Git commit ids as pins | SHA-1 object ids pin each GitHub Action and the mediatore crates (`rev = ...`) | git, GitHub | `.github/workflows/*.yaml`, `Cargo.toml` |
| 10 | The session file | Tokens at rest in clear, mode 0600. Not a quantum question, but listed so nobody takes it for encrypted | mediatore's CLI format | `engine::session_path` |

Rows 1 to 6 are this roadmap's work. Rows 7 to 10 are not theatre's to fix,
only to record and re-measure: they are the exceptions table at the end.

Not a finding: an `HTTPS_PROXY` or SOCKS5 hop (`src/proxy.rs`) carries the
TLS session end to end inside the tunnel, so the proxy sees nothing the
handshake does not protect. Loopback HTTP on the user's own machine is not a
network link.

## Phases

### Phase 0: decide (ADR-0001)

- [ ] **ADR-0001, post-quantum cryptography as a project rule**: adopt
      `.claude/rules/post-quantum-crypto.md` as the decision of record: the
      library rule (aws-lc-rs only), TLS 1.3 with `X25519MLKEM768` first on
      every client, ML-DSA accepted wherever theatre verifies, the
      measure-before-claiming rule, and the CI gate.
- [ ] Confirm what the pinned versions can do, with sources, in the ADR:
      - JOSE for ML-DSA: the registered `alg` names (`ML-DSA-44`, `-65`,
        `-87`), the `AKP` key type and its JWK fields, and the exact message
        that is signed, so the verifier matches the standard and not a draft.
      - Whether Dex (and the other issuers people put in front of theatre)
        can sign ID tokens with ML-DSA, and from which version.
      - How to give kube a rustls config: `kube::Config` has no hook for
        one, so either a custom connector through
        `kube::client::ClientBuilder`, or rustls built without `tls12`
        (mediatore's workspace turns it on for the guest's upstream setting,
        and features unify, so that needs a look at what theatre links).
      - Which Kubernetes API servers negotiate `X25519MLKEM768` (Go 1.24 or
        later by default; k0s on the core cluster), measured from theatre.

### Phase A: guard rails (done 2026-12-07)

The gate is `scripts/check-pqc.sh`; the group-order test is `tests/pqc.rs`
(outside `src/`, which the gate keeps free of any provider or group); the
accept list is `ACCEPTED_ALGS` in `src/signin.rs`.

- [x] `deny.toml` also bans `openssl`, `native-tls`, `p256`, `p384`,
      `ed25519-dalek`, `x25519-dalek`, `rsa` and `jsonwebtoken`.
- [x] A test in this repo that the installed provider's first group is
      `X25519MLKEM768` (as mediatore's `tls.rs` has), so moving the mediatore
      pin or a rustls feature cannot drop it unnoticed.
- [x] A test that pins the ID-token accept list: `none`, `HS*` and anything
      unlisted are refused (the `HS256` case exists; make the list itself
      the assertion).
- [x] `make check-pqc` (the rule's `cargo tree` and `rg` checks), part of
      `make check` and run by `build.yaml`.
- [x] `CONTRIBUTING.md` links the rule and the gate.

### Phase B: ML-DSA where theatre verifies (row 4)

- [ ] `verify_with_key` takes `ML-DSA-44`, `ML-DSA-65` and `ML-DSA-87` with
      aws-lc-rs's `ML_DSA_*`, and `Jwk` reads an `AKP` key. Tests sign with
      `PqdsaKeyPair` and check a good token, a forged one, and a key of the
      wrong parameter set.
- [ ] The sign-in page and the identity drawer say which algorithm signed the
      ID token, so a classical one is visible rather than assumed.
- [ ] No classical algorithm is removed yet (Dex signs RS256). The accept
      list gets a comment naming the issuer that keeps each one, and the
      exceptions table gets the *Revisit when*.

### Phase C: the Kubernetes API link (rows 1 and 2)

- [ ] Every kube client is TLS 1.3 only, by the route phase 0 picked. A test
      against a TLS 1.2-only server asserts the refusal.
- [ ] The probe also handshakes with the API server (the kubeconfig's CA,
      through its proxy if it has one), and the Kubernetes hop on each view
      shows the negotiated group as "seen", as the broker's and the issuer's
      do. Shared mode probes with no credentials at all (a handshake needs
      none), keeping the rule that theatre has no access of its own.
- [ ] A classical group on any probed hop is drawn as a warning, not just as
      a different string.

### Phase D: a strict mode (rows 3 and 5, ADR-0002)

- [ ] **ADR-0002**: `--require-pq` (and `RECESS_REQUIRE_PQ`): every client
      offers `X25519MLKEM768` and nothing else, so a classical peer fails the
      handshake with a message that names the peer. Decide whether the
      broker hop is strict by default, since both ends are ours and
      mediatore's listener is the same rustls build. That needs a provider
      with one group from `mediatore-proto` (its `mediatore-tls` crate has
      one for the sandbox leg), so the change may start in mediatore.
- [ ] Decide, in the same ADR, whether theatre should terminate TLS itself
      when shared (TLS 1.3, `X25519MLKEM768` only, the certificate from a
      mounted Secret), which would close the clear-text ingress to Service
      hop, or stay plain HTTP behind the ingress.
- [ ] Implement what the ADR decides, with a test per refused peer.

### Phase E: deploy docs and the exceptions

- [ ] `deploy/README.md` step 4 names the post-quantum setting for the
      ingress: which controllers offer `X25519MLKEM768` and from which
      version (an OpenSSL 3.5 or BoringSSL build), how to check it
      (`openssl s_client -groups X25519MLKEM768`), and what a reader gets on
      one that cannot. It also says the ingress to Service hop is clear text
      unless phase D changed that.
- [ ] `docs/src/security.md` gains a "Cryptography" section: what is
      post-quantum, what is not and why, taken from this roadmap's tables.
      `README.md`'s provenance table keeps saying "seen" only for what the
      probe saw.
- [ ] Re-measure the exceptions below and date each row.

## Exceptions (classical, recorded)

| What | Forced by | Revisit when |
| --- | --- | --- |
| RS256/384/512, ES256/384 and EdDSA accepted on ID tokens | Dex and other issuers cannot sign ML-DSA | an issuer release signs ML-DSA; then drop RSA and P-256 from the list |
| Classical key-exchange fallback (outside `--require-pq`) | an issuer, API server or proxy without ML-KEM | the probe shows the hybrid on every hop of the clusters theatre is run against |
| RSA and ECDSA server certificates | WebPKI, the cluster CA, cert-manager issuers | rustls verifies ML-DSA certificates and a CA theatre meets issues them |
| Cosign keyless and build attestations (ECDSA P-256) | Sigstore's Fulcio and Rekor | Sigstore ships a post-quantum signing option |
| Commits signed with an Ed25519 OpenPGP key | GitHub's verification and the key in use | GitHub verifies a post-quantum OpenPGP (GnuPG 2.5 composite) key |
| SHA-1 commit ids pinning Actions and the mediatore crates | git and GitHub | those repositories use SHA-256 object ids |
| TLS from the browser to the ingress | the operator's ingress controller and the reader's browser | phase E documents it; phase D may move it into theatre |

## Out of scope

- mediatore's own cryptography (the sandbox leg, sealing, SVIDs, the
  gateway): theatre draws it "by design" from the pinned version, and it is
  mediatore's to keep post-quantum.
- Keys theatre only looks at: the TPM endorsement certificates it hashes for
  display (`admin.rs` `ek_hash_of`), the certificate chains the probe prints.
- The demo's placeholder certificates and scripted probe (`src/demo.rs`,
  `cluster.rs`): they are text, not keys.
