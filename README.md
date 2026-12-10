# Moguri mobile client

![Status: alpha](https://img.shields.io/badge/status-alpha-orange.svg)

Steer your [Moguri](https://github.com/moguri-dev/moguri) sessions from your phone. A small installable web app (PWA) for Android and iOS that talks to your own running Moguri through its scoped **phone gateway**, reached privately over [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve).

> **Status: alpha.** The real phone gateway (pairing, device credentials, scope enforcement) shipped in moguri-dev/moguri-sdk#32; this client pins `@moguri-dev/sdk` 0.32.9 (protocol 130). Tests run against a fake gateway that implements the same contract, plus starting a session and editing, moving or deleting queued prompts, which the real gateway does not allow yet. Tracked in moguri-dev/moguri-mobile-client#3 and moguri-dev/moguri#131.

## What it does

- **Inbox first:** questions, approvals and errors that need you.
- **Sessions** in the desktop's priority order, with the project name before each title.
- **New session** in an existing project or as a free chat. The real gateway does not allow this yet (checked up to `@moguri-dev/sdk` 0.32.10); until it does, the app shows its refusal.
- **Chat:** read the conversation with Markdown and links (tool calls fold into steps you can open), copy any prompt, reply or code block, send a prompt, steer or queue while work runs, send a queued prompt now, **Stop**.
- **Queue:** copy, edit, move and delete queued prompts. Like New session, editing, moving and deleting need a gateway that allows them ([what the gateway still needs](docs/gateway-contract.md#waiting-for-the-gateway)). Until the gateway can queue a prompt directly, the phone queues through the session's shared draft, so it replaces a prompt left unsent on the computer.
- **Answer** structured questions (single or batched) and **allow or deny** one tool call.
- Dark and light themes follow the phone. Works one-handed with 44 px touch targets.

What a paired phone can and cannot do: [docs/threat-model.md](docs/threat-model.md).

## Setup

You need [Tailscale](https://tailscale.com) on the computer running Moguri and on the phone, both logged in to the same tailnet, with MagicDNS and HTTPS certificates on. The gateway listens on `127.0.0.1:47821` by default; Moguri never runs `tailscale serve` for you and never uses Funnel.

### Desktop app

1. Open **Settings → Integrations → Phone**.
2. Under **Allowed Tailscale logins**, add your login (for example `you@example.com`) and click **Add**.
3. Tick **Let paired phones reach Moguri**.
4. Under **Expose it on your tailnet**, copy the command and run it once in Terminal, for example `tailscale serve --bg --https=443 http://127.0.0.1:47821`.
5. Click **Pair a phone**. It shows a code that works once, for five minutes.
6. On the phone, open `https://<computer>.<tailnet>.ts.net` (`tailscale serve status` shows it), type the code, then Add to Home Screen.

**Paired phones** lists each device; **Unpair** revokes it at once.

### TUI

1. Allow your login and turn the gateway on: `/phone allow you@example.com`, then `/phone on`.
2. Run `/phone status` and run the `tailscale serve` command it shows once in a shell, for example `tailscale serve --bg --https=443 http://127.0.0.1:47821`.
3. Run `/phone pair`. It prints a code that works once, for five minutes.
4. On the phone, open `https://<computer>.<tailnet>.ts.net`, type the code, then Add to Home Screen.

`/phone devices` lists paired phones and `/phone revoke DEVICE_ID` revokes one at once. The gateway serves this app from an installed Moguri desktop app; on a machine with only the TUI, set `MOGURI_PHONE_CLIENT_DIR` to a built copy of this client (`npm run build`, then the `dist` folder) before Moguri starts its service, or the phone sees a placeholder page.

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
