# Moguri mobile client

Steer your [Moguri](https://github.com/moguri-dev/moguri) sessions from your phone. A small installable web app (PWA) for Android and iOS that talks to your own running Moguri through its scoped **phone gateway**, reached privately over [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve).

> **Status: development preview.** The client is tested against a fake gateway. The real phone gateway (pairing, device credentials, scope enforcement) is in review in moguri-dev/moguri-sdk#32 (protocol 127); this client will pin the SDK release that ships it. Tracked in moguri-dev/moguri-mobile-client#3 and moguri-dev/moguri#131.

## What it does

- **Inbox first:** questions, approvals and errors that need you.
- **Sessions** in the desktop's priority order.
- **Chat:** read the conversation, send a prompt, steer or queue while work runs, send a queued prompt now, **Stop**.
- **Answer** structured questions (single or batched) and **allow or deny** one tool call.
- Dark and light themes follow the phone. Works one-handed with 44 px touch targets.

What a paired phone can and cannot do: [docs/threat-model.md](docs/threat-model.md).

## Setup (once the gateway ships)

1. In Moguri on your computer, allow your Tailscale login and turn the gateway on: `/phone allow you@example.com`, then `/phone on`.
2. Expose it on your tailnet only with the command `/phone status` shows, for example `tailscale serve --bg --https=443 http://127.0.0.1:47821`. Moguri never runs it and never uses Funnel.
3. Run `/phone pair`. On the phone (on the same tailnet), open `https://<device>.<tailnet>.ts.net` and type the code.
4. Add to Home Screen to install.

## Development

Needs Node 26 and a GitHub token with `read:packages` (for `@moguri-dev/sdk` from GitHub Packages) in `~/.npmrc` or `NODE_AUTH_TOKEN`.

```sh
npm ci
npm run dev:fake      # build, then serve dist/ and a fake gateway on http://127.0.0.1:8787 (pairing code TEST-CODE)
# or, with hot reload:
npm run fake-gateway  # terminal 1
npm run dev           # terminal 2, proxies /phone to the fake gateway (override with MOGURI_PHONE_GATEWAY)
```

| Command | What it does |
| --- | --- |
| `npm run typecheck` | TypeScript checks |
| `npm run build` | Typecheck and build `dist/` |
| `npm test` | Unit and integration tests against the fake gateway |
| `npm run test:e2e` | Build, then Playwright on Pixel 7 and iPhone-sized Chromium |
| `npm run icons` | Re-render the PWA PNG icons from `public/icon.svg` |
| `npm audit --audit-level=moderate` | Dependency audit |

The fake gateway (`scripts/fake-gateway/`) uses generated, fictional fixtures only. It implements [docs/gateway-contract.md](docs/gateway-contract.md).

## Docs

- [Gateway contract](docs/gateway-contract.md): routes, auth, command scope, replay rules
- [Phase 0 spike and decision](docs/phase-0-spike.md): Tailscale Serve first, relay later; what is still unmeasured
- [Threat model](docs/threat-model.md)

## Releasing

The Moguri desktop app bundles this client from the `@moguri-dev/mobile-client`
package on GitHub Packages, which ships only the built `dist/`. To release, bump
`version` in `package.json` through a PR and merge it. On merge,
`.github/workflows/auto-release.yml` tags any version that has no `vX.Y.Z` tag yet
and dispatches `.github/workflows/release.yml`, which builds, tests, checks the
tarball with `npm run verify:package` and publishes it. Pushing a tag by hand
still works. Bump the client's `@moguri-dev/sdk` pin with every desktop SDK
protocol change: the phone gateway refuses pairing when protocol versions differ.

## License

MIT, see [LICENSE.md](LICENSE.md).
