# Brain Battle development references

For mini-game work involving native iOS UI, first read [the new-game UI guide](apps/ios/NEW_GAME_UI_GUIDE.md) and the relevant specification in [the mini-game index](docs/minigames/README.md). The guide maps shared UI components, navigation and integration points so new games follow the existing SwiftUI experience.

For backend startup and Simulator setup, use the same UI guide and [the native README](apps/ios/README.md). Preserve existing local changes and player data. Follow any additional instructions in the directory you are editing.

## Security boundaries

- Treat IDs, room codes, clocks, scores and all client data as untrusted. Verify membership and action authorization before returning state or changing it. Check both HTTP and Socket.IO paths and keep replays idempotent at the database boundary.
- Keep seeds, unreleased answers and other players' private data out of every response, acknowledgement and broadcast. Use server-authorized phases and test unauthorized, early and legitimate requests with separate guest identities.
- Keep signing keys, database credentials and service keys on the server. Use certificate-verified TLS in hosted environments. Redact credentials and invitation URLs from logs. Never trust client-supplied forwarding headers.
- Use local disposable databases and fixtures for tests. Record which controls were actually verified and which depend on hosted settings. Production databases, credentials, deployments and billing changes require separate authorization.
- Use additive migrations for existing player data. Keep the security workflow read-only, with no deployment credentials. See [the hosted verification checklist](docs/SECURITY_RELEASE.md).
- Bound new account creation, live room allocation, and background maintenance independently of request volume. Preserve saved player history and avoid automatic deletion without an approved retention policy. Keep old client contracts intact and test an actual prior client before changing a supported protocol. See [the production runbook](docs/PRODUCTION_RUNBOOK.md).
