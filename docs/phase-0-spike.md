# Phase 0: connectivity spike and decision

Status as of 2026-12-03. Part of moguri-dev/moguri-mobile-client#3.

## Decision

**Tailscale Serve first; the end-to-end encrypted relay is deferred.** The PWA, gateway contract and tests here assume Serve. The relay is a later, optional transport behind the same gateway contract, for users without Tailscale.

Reasons:

- Serve already gives HTTPS with automatic certificates, tailnet-only reachability and identity headers, with no Moguri-run infrastructure. HTTPS is what makes the client installable as a PWA on Android and iOS.
- A relay needs a hosted rendezvous service, key exchange at pairing, and its own threat model and uptime. Paseo and Orca do this; it is worth copying once the gateway exists, not before.

## What was checked (desk research, no devices)

| Item | Source | Result |
| --- | --- | --- |
| Serve proxies a localhost port to `https://<device>.<tailnet>.ts.net`, tailnet only, auto HTTPS | [Tailscale Serve docs](https://tailscale.com/docs/features/tailscale-serve) | Matches the design in #1 |
| Serve adds `Tailscale-User-Login`/`-Name` and strips spoofed copies; tagged devices get none | same | Gateway must also require a device token (forgeable on loopback) |
| WebSockets through Serve | same (HTTP proxying incl. upgrades) | Expected to work; **not yet measured** |
| PWA install needs HTTPS, a manifest with 192/512 icons and a service worker | web.dev / MDN | Implemented here; verified in Playwright Chromium only |
| Web Push on iOS needs an installed home-screen web app (iOS 16.4+) | WebKit | Phase 3, off by default |

## Still to measure on real hardware

These need the real gateway (moguri-sdk Phase 1) and a personal tailnet, so they are recorded as **not done**:

- [ ] Serve on macOS, App Store and standalone Tailscale variants
- [ ] Identity headers seen by the gateway for owner, shared user and tagged device
- [ ] WebSocket event stream and reconnect through Serve, with measured round-trip latency
- [ ] PWA install on Android Chrome and iOS Safari
- [ ] Web Push delivery on Android Chrome and installed iOS web app

## Reused libraries

| Library | Use | License |
| --- | --- | --- |
| `@moguri-dev/sdk` | Typed client, draft editor, session helpers | MIT |
| React, React DOM | UI | MIT |
| lucide-react | Icons on buttons and tabs, under the desktop app's icon names | ISC |
| Vite, `@vitejs/plugin-react` | Build and dev server | MIT |
| Vitest, Testing Library, jsdom | Unit and integration tests | MIT |
| Playwright | End-to-end tests and icon rendering | Apache-2.0 |
| ws | Fake gateway event socket (dev and tests only) | MIT |
