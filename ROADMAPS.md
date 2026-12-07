<!-- Copyright (c) 2026 Erick Bourgeois, Recess -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Roadmaps

High-level index of theatre's roadmap documents. The detail for each one
(the audit, the task lists, the reasons) lives in
[`.github/community/`](.github/community/); this file says what each is and
how far along it is.

## Status legend

| Symbol | Meaning |
|---|---|
| ✅ | Done: implemented, tested, in the codebase today |
| 🔶 | In progress: some of it exists, not complete |
| ⛔ | Not started |

## Index

| # | Roadmap | Status | Notes |
|---|---|---|---|
| [00](.github/community/00-post-quantum-cryptography.md) | Post-quantum cryptography everywhere | 🔶 | Written 2026-12-03 from an audit at `909884a`, to bring the tree up to [`.claude/rules/post-quantum-crypto.md`](.claude/rules/post-quantum-crypto.md). Already there: aws-lc-rs only (`ring` banned), TLS 1.3 with `X25519MLKEM768` offered first to the broker and the issuer, and a probe that shows what was negotiated. Phase A done 2026-12-07: the wider `deny.toml` bans, tests that hold the group order and the ID-token accept list, and `make check-pqc` in `make check` and CI. Open: the Kubernetes API client still allows TLS 1.2 and is never measured, the ID-token verifier takes no ML-DSA, there is no mode that refuses a classical peer, and the deploy docs do not name a post-quantum setting for the ingress |
| [01](.github/community/01-a-generic-stage-for-demos-and-live-views.md) | A generic stage for demos and live views | ⛔ | Written 2026-12-03. Turn the 3D code under `assets/` into a framework for every Recess project: scripted demos as data ("acts and scenes", played with no server, the first being how OpenBao creates the CA PKI in banlieue's x509pop install) and live views of any objects and their relations (Kubernetes, a controller's resources, a network). The framework (theatre.js, name to be settled: an animation library already uses it) is for people outside Recess too, who build a demo act by act and scene by scene with a live-reloading player, a builder API and an edit mode on the stage; Recess is its worked example and real-world use. Four layers: stage, graph, director, set. Split in place first, prove it with two consumers, then move it to its own repo as one vendored file with no build step |
