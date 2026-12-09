// Copyright (c) 2026 Erick Bourgeois, Recess
// SPDX-License-Identifier: Apache-2.0

//! The numbers on the boards of the Admin and Kubernetes views: how many nodes, namespaces,
//! pods, Secrets and ConfigMaps the cluster holds, and the Secrets by type, counted as the
//! viewer.
//!
//! Nothing is listed to count a kind. Each is asked for one item, as metadata only, and the API
//! server says how many more there are (`metadata.remainingItemCount`): five small reads every
//! [`EVERY`], made only while someone has the page open, with the person's own credentials. A
//! kind they may not list in every namespace is not counted, and the board says why.
//!
//! A Secret's type is not in its metadata, so each well-known type ([`SECRET_TYPES`]) is counted
//! with a field selector (`type=...`). The API server gives no remaining count for a list cut by
//! a selector, so those are paged through, metadata only, every [`TYPES_EVERY`] rounds. No
//! Secret's data crosses the wire either way (the metadata API returns none).
//!
//! Kept in the view's [`Fleet`] under the kind `count`, one item per number, so the board gets
//! each with the rest of the picture and each change after it.

use std::sync::Arc;
use std::time::Duration;

use kube::api::{ApiResource, DynamicObject, GroupVersionKind, ListParams};
use serde_json::{Value, json};

use crate::admin::Fleet;

/// How often the cluster is counted while the page is open.
const EVERY: Duration = Duration::from_secs(15);

/// How long to wait for a first viewer before looking again.
const IDLE: Duration = Duration::from_secs(1);

/// What is counted, all of it in the core API group: the kind, and its plural (the page's name
/// for the number).
const COUNTED: [(&str, &str); 5] = [
    ("Node", "nodes"),
    ("Namespace", "namespaces"),
    ("Pod", "pods"),
    ("Secret", "secrets"),
    ("ConfigMap", "configmaps"),
];

/// The Secret types counted one by one: the well-known ones. The page shows the rest as the
/// total less these.
const SECRET_TYPES: [&str; 5] = [
    "Opaque",
    "kubernetes.io/service-account-token",
    "kubernetes.io/tls",
    "kubernetes.io/dockerconfigjson",
    "helm.sh/release.v1",
];

/// The types are counted every this many rounds: paging through a cluster's Secrets costs more
/// than the one-item reads.
const TYPES_EVERY: u32 = 4;

/// How many Secrets a page of a type's count asks for.
const PAGE: u32 = 500;

/// The Fleet's key for a number.
fn key(plural: &str) -> String {
    format!("count/{plural}")
}

/// The Fleet's key for one Secret type's number.
fn type_key(t: &str) -> String {
    format!("count/secrets:{t}")
}

/// How many there are, from a list cut at `here` items: those, and the rest the API server
/// counted. It leaves `remainingItemCount` out when nothing is left.
#[must_use]
pub fn total(here: usize, remaining: Option<i64>) -> u64 {
    here as u64 + remaining.map_or(0, |r| u64::try_from(r).unwrap_or(0))
}

/// Why a kind was not counted, as the board says it.
fn refusal(plural: &str, e: &kube::Error) -> String {
    match e {
        kube::Error::Api(s) if s.code == 403 => {
            format!("you may not list {plural} in every namespace")
        }
        kube::Error::Api(s) => format!("the API server refused ({}): {}", s.code, s.message),
        other => other.to_string(),
    }
}

/// A number as the page gets it, or why there is none.
fn counted(n: Result<u64, String>) -> Value {
    match n {
        Ok(n) => json!({"n": n}),
        Err(why) => json!({"why": why}),
    }
}

async fn count(client: &kube::Client, kind: &str, plural: &str) -> Result<u64, kube::Error> {
    let ar = ApiResource::from_gvk_with_plural(&GroupVersionKind::gvk("", "v1", kind), plural);
    let api: kube::Api<DynamicObject> = kube::Api::all_with(client.clone(), &ar);
    let page = api.list_metadata(&ListParams::default().limit(1)).await?;
    Ok(total(page.items.len(), page.metadata.remaining_item_count))
}

/// How many Secrets of type `t`, paged through as metadata.
async fn count_type(client: &kube::Client, t: &str) -> Result<u64, kube::Error> {
    let ar =
        ApiResource::from_gvk_with_plural(&GroupVersionKind::gvk("", "v1", "Secret"), "secrets");
    let api: kube::Api<DynamicObject> = kube::Api::all_with(client.clone(), &ar);
    let mut lp = ListParams::default()
        .fields(&format!("type={t}"))
        .limit(PAGE);
    let mut n = 0;
    loop {
        let page = api.list_metadata(&lp).await?;
        n += page.items.len() as u64;
        match page.metadata.continue_ {
            Some(token) if !token.is_empty() => lp = lp.continue_token(&token),
            _ => return Ok(n),
        }
    }
}

/// Count the cluster every [`EVERY`] while the page is watched, and the Secrets by type every
/// [`TYPES_EVERY`] rounds.
pub async fn run(fleet: Arc<Fleet>, client: kube::Client) {
    let mut round: u32 = 0;
    loop {
        if !fleet.watched() {
            tokio::time::sleep(IDLE).await;
            continue;
        }
        let reads = COUNTED.map(|(kind, plural)| {
            let client = client.clone();
            async move {
                let n = count(&client, kind, plural).await;
                (plural, n.map_err(|e| refusal(plural, &e)))
            }
        });
        for (plural, n) in futures::future::join_all(reads).await {
            fleet.put("count", key(plural), counted(n));
        }
        if round.is_multiple_of(TYPES_EVERY) {
            let reads = SECRET_TYPES.map(|t| {
                let client = client.clone();
                async move {
                    (
                        t,
                        count_type(&client, t)
                            .await
                            .map_err(|e| refusal("secrets", &e)),
                    )
                }
            });
            for (t, n) in futures::future::join_all(reads).await {
                fleet.put("count", type_key(t), counted(n));
            }
        }
        round = round.wrapping_add(1);
        tokio::time::sleep(EVERY).await;
    }
}

/// The demo's Secrets of each well-known type but Opaque, which takes the rest of the total but
/// [`DEMO_OTHER`].
const DEMO_TYPED: [u64; 4] = [9, 12, 4, 6];
const DEMO_OTHER: u64 = 2;

/// The demo's cluster: a steady few nodes and a handful of namespaces, and pods, Secrets and
/// ConfigMaps that come and go a few at a time.
pub async fn demo(fleet: Arc<Fleet>) {
    let mut rng = crate::admin::Lcg::new(0xc0_0c1e);
    let mut have: [u64; 5] = [6, 12, 87, 64, 93];
    // How far each may wander from where it began, and how likely it is to move at all.
    let sway: [(u64, u64); 5] = [(0, 0), (1, 4), (14, 70), (6, 25), (5, 15)];
    let begin = have;
    loop {
        for (i, (_, plural)) in COUNTED.iter().enumerate() {
            fleet.put("count", key(plural), counted(Ok(have[i])));
        }
        let typed: u64 = DEMO_TYPED.iter().sum();
        let opaque = have[3].saturating_sub(typed + DEMO_OTHER);
        for (t, n) in SECRET_TYPES
            .iter()
            .zip([opaque].into_iter().chain(DEMO_TYPED))
        {
            fleet.put("count", type_key(t), counted(Ok(n)));
        }
        tokio::time::sleep(Duration::from_secs(4)).await;
        for i in 0..have.len() {
            let (reach, pct) = sway[i];
            if !rng.chance(pct) {
                continue;
            }
            let step = 1 + rng.below(3) as u64;
            let up = rng.chance(50);
            let next = if up {
                have[i] + step
            } else {
                have[i].saturating_sub(step)
            };
            have[i] = next.clamp(begin[i] - reach, begin[i] + reach);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_cut_list_counts_what_it_holds_and_what_is_left() {
        assert_eq!(total(1, Some(76)), 77);
        // The last page, or the only one: nothing is left, and the field is absent.
        assert_eq!(total(1, None), 1);
        assert_eq!(total(0, None), 0);
        // A count the API server could not give is never taken from the total.
        assert_eq!(total(1, Some(-1)), 1);
    }

    #[test]
    fn a_number_or_the_reason_there_is_none() {
        assert_eq!(counted(Ok(31)), json!({"n": 31}));
        assert_eq!(
            counted(Err("you may not list secrets in every namespace".into())),
            json!({"why": "you may not list secrets in every namespace"})
        );
    }

    #[test]
    fn a_refusal_names_what_the_person_may_not_list() {
        let denied = kube::Error::Api(
            kube::core::Status::failure("secrets is forbidden", "Forbidden")
                .with_code(403)
                .boxed(),
        );
        assert_eq!(
            refusal("secrets", &denied),
            "you may not list secrets in every namespace"
        );
    }
}
