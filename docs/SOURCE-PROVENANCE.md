# Source provenance — Qoopia 6.0.1

This repository has an independent public source history. Private development ancestry and user data are excluded; files are chosen by an allowlist and every exported text file is scanned for private markers before it is written (`scripts/export-public-source.ts`).

- Product version: **6.0.1** (a security release over 6.0.0); database schema **601** (one SQLite file, `memory.db`).
- Signed Mac and Linux package source: `b49a6576901e4d46bacbea20a4499e459ecb338e`. The runtime (`src/`) of this repository is byte-identical to it.
- Installers: [v6.0.1](https://github.com/qoopia/qoopia-downloads/releases/tag/v6.0.1). The Mac app is signed with Developer ID and notarized by Apple; packages, their manifests and each Linux update feed entry (`entry_signature`) are signed with the publisher key (SHA-256 of `publisher-public-key.pem`: `542bd3715cfbc89fbb2df47b8c40f4964e340993f316f0c32866a2972965e33b`).
- Native iOS: a separate Apple channel; the App Store app of 5.0 is kept and opens the 6.0 dashboard.

Qoopia 6 replaces the 5.0 code base: the 5.0 sources (migrations, SDK, templates, the account service, bridges, skills) are not part of this release and remain in this repository's earlier history and tags. SOURCE-MANIFEST.json records every distributed file and its equality to the exported snapshot; RELEASE.json identifies the release for monitoring.

Public CI runs the same gates as the canonical CI (`bun run gates`: types, lint, every test, budgets) under the check name `typecheck + tests`, plus dependency advisories and a secret scan of this repository's own history. Public CI qualifies the source independently; it does not imply an Apple signature or a hosted deployment.

The manifest excludes itself and this document to avoid self-reference.
