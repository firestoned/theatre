// Copyright (c) 2026 Erick Bourgeois, Recess
// SPDX-License-Identifier: Apache-2.0

//! The post-quantum key exchange every TLS client here offers, held by a test
//! (`.claude/rules/post-quantum-crypto.md`, roadmap 00 phase A). The provider and the client
//! config are mediatore's (`mediatore_proto::tls`), pinned in `Cargo.toml`: moving that pin or
//! a rustls feature must not drop the hybrid group unnoticed.
//!
//! Here and not under `src/`, where `make check-pqc` refuses any mention of a provider or of
//! key exchange groups: theatre builds no TLS config of its own.

use rustls::NamedGroup;

/// kube and reqwest take the process's default provider, so its order is theirs.
#[test]
fn the_provider_every_client_shares_offers_the_hybrid_group_first() {
    mediatore_proto::tls::ensure_provider();
    let provider = rustls::crypto::CryptoProvider::get_default()
        .expect("ensure_provider installs the process's provider");
    assert_eq!(
        provider.kx_groups.first().map(|g| g.name()),
        Some(NamedGroup::X25519MLKEM768),
        "the default provider no longer prefers X25519MLKEM768"
    );
}

/// The broker client, the sign-in client and the probe all start from this config.
#[test]
fn the_broker_and_issuer_client_offers_the_hybrid_group_first() {
    mediatore_proto::tls::ensure_provider();
    let config = mediatore_proto::tls::https_client_config();
    assert_eq!(
        config.crypto_provider().kx_groups.first().map(|g| g.name()),
        Some(NamedGroup::X25519MLKEM768),
        "https_client_config no longer offers X25519MLKEM768 first"
    );
}
