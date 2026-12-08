# Copyright (c) 2026 Erick Bourgeois, Recess
# SPDX-License-Identifier: Apache-2.0
#
# Recess as a distroless image: the release binary on gcr.io/distroless/cc (glibc and libgcc,
# nothing else: no shell, no package manager), running as nonroot (65532). Both images are
# pinned by digest; Dependabot moves them.
#
#   podman build -t theatre:dev .        (or: make image)
#
# In a pod, run it shared behind Dex (deploy/): without --oidc-issuer it listens on loopback
# only, which a pod's network does not reach.

FROM docker.io/library/rust:1.100-slim-trixie@sha256:391b75c3f92c9be38199a8c5b93a4e05394f1b33e288aac99f327706f918a578 AS build
WORKDIR /src
# The manifests first, so the dependencies are a layer of their own.
COPY Cargo.toml Cargo.lock ./
RUN mkdir src && echo 'fn main() {}' > src/main.rs \
    && cargo fetch --locked \
    && cargo build --release --locked \
    && rm -rf src
COPY src src
COPY assets assets
# The stub's binary is newer than nothing: touch so cargo rebuilds the real one.
RUN touch src/main.rs && cargo build --release --locked

FROM gcr.io/distroless/cc-debian13:nonroot@sha256:46bae1955087b0be4992274c775bbc94896c664fad4a45c0ab0cbbb6d4cf47ea
LABEL org.opencontainers.image.title="theatre" \
      org.opencontainers.image.description="Recess: every live agent in the cluster, read with each signed-in person's own RBAC" \
      org.opencontainers.image.source="https://github.com/firestoned/theatre" \
      org.opencontainers.image.licenses="Apache-2.0"
COPY --from=build /src/target/release/theatre /usr/local/bin/theatre
COPY LICENSE NOTICE /usr/share/doc/theatre/
USER 65532:65532
EXPOSE 7480
ENTRYPOINT ["/usr/local/bin/theatre"]
CMD ["web", "--no-open"]
