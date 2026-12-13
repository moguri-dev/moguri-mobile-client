# Phone gateway contract

The mobile client talks only to Moguri's **phone gateway**, never to the main service port or its full-authority token. The gateway is implemented in `moguri-dev/moguri-sdk` (decision D86, protocol 127, `docs/architecture/phone-gateway.md` there). This document is the client-side view of that contract; `scripts/fake-gateway/` implements it with generated fixtures.

## Topology

```
phone (PWA) ──HTTPS──▶ Tailscale Serve (https://<device>.<tailnet>.ts.net)
                         └─▶ 127.0.0.1:47821 (default)  phone gateway (off by default)
                                └─▶ local Moguri service (same SDK command path, same event stream)
```

- The gateway serves the built PWA at `/` and the API under `/phone/v1/`. One origin keeps the device credential same-origin.
- It listens on `127.0.0.1` only. Moguri never enables Tailscale Funnel or any public exposure; the user runs the command Moguri shows (in the desktop app under **Settings → Integrations → Phone**, in the TUI with `/phone status`), for example `tailscale serve --bg --https=443 http://127.0.0.1:47821`.
- Settings (on/off, port, allowed Tailscale logins) are root-owned; each pairing code and device is bound to the profile that issued it.

## Authentication

Every request after pairing carries:

| Header | Value |
| --- | --- |
| `Authorization` | `Bearer <device token>` |
| `X-Moguri-Profile` | the profile the device was paired with |

Serve also adds `Tailscale-User-Login`; the gateway requires it on every `/phone/v1/*` request (including pairing), requires it to be on the allowlist, and requires it to match the login the device was paired with. Identity headers alone are never enough (any local process can forge them on loopback), and a device token alone is not enough either. Cross-site `Origin` headers are refused. The phone app never sets these headers itself.

## Routes

The data routes mirror the local service's `/v1` routes, so the client reuses `MoguriClient` from `@moguri-dev/sdk` with `baseUrl = <origin>/phone`.

| Method and path | Body | Reply |
| --- | --- | --- |
| `POST /phone/v1/pair` | `{ code: "ABCD-2345", deviceName, protocolVersion }` | `{ deviceId, token, profileId, protocolVersion }`. Codes are one-time and short-lived. |
| `GET /phone/v1/snapshot` | none | `Snapshot` (same shape as the service) |
| `POST /phone/v1/commands` | `CommandEnvelope` | `CommandResult`, or `403 phone_scope` for any command outside the scope below |
| `POST /phone/v1/command-receipt` | `CommandEnvelope` | `{ status: "committed", result }`, `{ status: "pending" }` or `{ status: "unknown" }` |
| `POST /phone/v1/device/revoke` | none | `{ revoked: true }`; the device revokes itself |
| `POST /phone/v1/terminal` | `{ action: "input", terminalId, data }` or `{ action: "resize", terminalId, cols, rows }` | `{ accepted: true }`. Needs the gateway's **terminals** switch. |
| `POST /phone/v1/query` | `{ type: "terminal.read", terminalId, offset, limit }`, or `activity.list` / `activity.read` with `toolName: "run_command"` | The service's query reply. Every other read is `403 phone_scope`. Needs the **terminals** switch. |
| `GET /phone/v1/push/key` | none | `{ publicKey, subscribed }`: the gateway's VAPID key. Needs the **notifications** switch, like the two routes below. |
| `POST /phone/v1/push/subscribe` | `{ subscription: { endpoint, keys: { p256dh, auth } } }` | `{ subscribed: true }` |
| `POST /phone/v1/push/unsubscribe` | `{}` | `{ subscribed: false }` |
| `WS /phone/v1/notifications` | first frame as on `/events` | `ready`, then `{ type: "notification", notification: { id, kind, sessionId, at } }`. Used by the Android app. |
| `WS /phone/v1/events` | first frame `{ type: "authenticate", protocolVersion, token, after, profileId }` | `ready`, `event`, `invalidate` frames as on the service socket |

Errors use the service's shape: `{ "error": { "code": "...", "message": "..." } }`.

| Code | Status | Meaning for the client |
| --- | --- | --- |
| `device_unknown`, `device_revoked` | 401 | Credential is dead. Forget it and show pairing again. |
| `device_profile`, `device_identity` | 403 | Token belongs to another profile or Tailscale user. Forget it. |
| `identity_not_allowed`, `origin_denied` | 403 | Not reached through Serve by an allowed login. Keep the credential; show the error. |
| `protocol_mismatch` | 409 | Update the phone app or Moguri. |
| `pairing_code`, `pairing_expired` | 403 | Ask for a new code. |
| `phone_terminals_off`, `phone_notifications_off` | 403 | The switch is off on the computer. Show the message; it says where to turn it on. |
| `phone_scope` | 403 | Command outside the phone scope. Never retried. |
| `revision_conflict`, `question_closed`, `approval_resolved` | 409 | Another client acted first; nothing was applied. |

A revoked device or a disabled gateway gets its event sockets closed with code `1008` at once. After any socket drop, the client reads one snapshot to tell revocation apart from a sleeping host.

## Command scope

Defined once in [`src/gateway/scope.ts`](../src/gateway/scope.ts) and enforced on both sides:

| Command | Purpose |
| --- | --- |
| `session.create` | Start a session in an existing project (`projectId`) or a free chat (`projectId: null`). Every other field is refused, so the session gets the defaults set on the computer. |
| `draft.save`, `message.send` | Send, steer, queue or interrupt with a prompt (via the SDK `DraftEditor`) |
| `queue.send-now` | Send a queued prompt now |
| `queue.edit`, `queue.reorder`, `queue.remove` | Edit the text of a queued prompt (`attachments` is refused), change the order or delete one |
| `session.stop` | Stop running work |
| `approval.respond` | Allow or deny one pending tool call. `remember` is refused: a phone never writes a permission rule. |
| `question.answer`, `question.answer_batch` | Answer structured questions |
| `attention.acknowledge` | Mark Inbox items read (not an answer or approval) |
| `terminal.open`, `terminal.close` | Open a terminal in the session's own folder (`root` and `scriptId` are refused) and close one. Only while the gateway's terminals switch is on. |

Everything else is refused, including settings, permissions, policy, credentials, provider login, autonomy or Env changes and session deletion.

## Terminals and notifications (protocol 132)

Both are off by default and switched on per gateway on the computer. Terminal keystrokes go through `POST /phone/v1/terminal`, not through a command, and output is read by polling `terminal.read` from the last `nextOffset`; a reply whose `baseOffset` is past the offset asked for means older output was dropped. A push message and a `/notifications` frame carry the same metadata-only notification, so the client supplies the words.

### Queueing through the draft

From protocol 131 (`@moguri-dev/sdk` 0.32.12) the gateway allows every command above. It also allows `queue.add`, which queues a prompt without the session's shared draft; the phone does not send it yet. The phone queues through the session's one shared draft: `draft.save`, then `message.send`. A prompt left unsent on the computer shows in the phone's composer, and whatever the phone sends replaces it. If the computer saves the draft at the same moment, the phone gets `revision_conflict` and keeps both texts for you to choose.

## Provenance and replay

- The gateway records every accepted command with the paired `deviceId` as an actual-user action. It never overrides hard policy.
- Commands are never replayed. A reconnect reads a fresh snapshot and resumes events from the last cursor. If a command's reply is lost, the client reads its exact receipt instead of resending it, and re-reads a `pending` one for up to 30 seconds.

## Slow links

Events carry no state, so each one calls for a full snapshot, which can be large. [`PhoneClient`](../src/gateway/client.ts) keeps that from blocking you:

- While connected, it waits between snapshot reads for as long as the last one took (250 ms to 10 s). An action you take, other than typing, reads at once.
- A snapshot read may take 45 seconds. One failed read while the event stream is live keeps the last snapshot and reads again; a second one in a row shows the app as offline.
- Sending or queuing a prompt finishes with the gateway's reply, not with the next snapshot. Slash commands still wait for the snapshot.
- After 15 seconds in the background, or when the network returns, it opens a new event stream.
