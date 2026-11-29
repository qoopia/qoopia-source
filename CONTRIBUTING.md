# Contributing to Qoopia

Use an issue for a reproducible bug or a concrete proposal. Include your platform, Qoopia version, expected behavior and a minimal synthetic example. Do not attach keys, personal memory, private conversations or a database. Report vulnerabilities through [SECURITY.md](SECURITY.md).

Keep pull requests focused. Explain the user-visible problem, the change and how you verified it. Preserve the existing brand and access boundaries. Distinguish a configured connection from a verified call, and a sent letter from a confirmed delivery.

Use Bun 1.4.5: `bun install --frozen-lockfile`, `bun run model:prepare` (the built-in embedding model), then `bun run gates`. It runs type checking, lint, every test and the budgets in `BUDGET.json` in under three minutes; CI runs the same command. Tests must use disposable data and never connect to a real installation or account.

Raising a budget, changing the database schema, the MCP surface, keys or the move from 5.0 needs negative-case and compatibility evidence in the pull request. Release signing, publication and production deployment are maintainer operations; a merged pull request does not perform them.

Contributions are provided under the repository's MIT license. Keep third-party license notices intact. Be respectful and focus review comments on the work.
