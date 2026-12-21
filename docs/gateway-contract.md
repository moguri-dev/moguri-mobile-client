# Phone gateway contract

The mobile client talks only to Moguri's **phone gateway**, never to the main service port or its full-authority token. The gateway is implemented in `moguri-dev/moguri-sdk` (decisions D86 and D109, protocol 136, `docs/architecture/phone-gateway.md` there). This document is the client-side view of that contract; `scripts/fake-gateway/` implements it with generated fixtures.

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
| `POST /phone/v1/query` | One allowlisted read, below | The service's query reply. Every other read is `403 phone_scope`. |
| `POST /phone/v1/query-cancel` | `{ requestId }` of an earlier query's `X-Moguri-Query-Id` | `{ requested: true }` |
| `GET /phone/v1/push/key` | none | `{ publicKey, subscribed }`: the gateway's VAPID key. Needs the **notifications** switch, like the two routes below. |
| `POST /phone/v1/push/subscribe` | `{ subscription: { endpoint, keys: { p256dh, auth } } }` | `{ subscribed: true }` |
| `POST /phone/v1/push/unsubscribe` | `{}` | `{ subscribed: false }` |
| `WS /phone/v1/notifications` | first frame as on `/events` | See [Notifications](#notifications-protocol-134). Used by the Android app. |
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

Only the two dead-credential rows end a pairing. After every other failed connection attempt the client keeps the credential and tries again, see [Slow links](#slow-links); after `protocol_mismatch` (or a snapshot whose `protocolVersion` is not the client's) it stops trying on its own, because only an update helps.

## Command scope

Defined once in the SDK (`PHONE_COMMAND_TYPES`, `PHONE_QUERY_TYPES`, `phoneScopeViolation`, `phoneQueryViolation`) and enforced on both sides; [`src/gateway/scope.ts`](../src/gateway/scope.ts) applies it before anything leaves the phone:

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
| `workflow.start` | Only `address-review`, `fix-conflicts`, `fix-ci` and `pr-tour`; `consumeDraft` is refused |
| `session.organize` | Only the work item (`workItemUrl`, `workItemId`) |
| `session.pr.associate`, `session.from-work` | Link a reviewed pull request; start a session from a reviewed issue or pull request |
| `session.side` | Start a side chat |
| `github.execute` | One reviewed Git or GitHub change, with the digest and every confirmation of its preview. The SDK's `PHONE_GITHUB_ACTIONS` lists them; a force push is refused. |
| `job.cancel` | Only the job of such a change, for example a CI watch |

Everything else is refused, including settings, the settings file, permissions, policy, credentials, provider login, autonomy or Env changes and session deletion.

## Reads

| Query | Used by |
| --- | --- |
| `terminal.read`; `activity.list` and `activity.read` with `toolName: "run_command"` | Terminal and Agent commands. Need the **terminals** switch. |
| `session.git`, `session.files`, `session.file`, `plan.read` | Code change, Files and Plan of one session |
| `session.pr_status` | Follow-up actions of a linked pull request |
| `github.project`, `github.source`, `github.browse`, `github.preview`, `github.read` | Pull requests, issues and reviewed changes in the session project's own repository. `scope` needs the session. |

## What the client reads from the snapshot

Besides sessions, questions and attention, the client reads these fields. All of them come with the service's own snapshot; the gateway adds nothing for the phone.

| Field | Used for |
| --- | --- |
| `protocolVersion` | **About**, and the advice on which side to update when it differs from the client's |
| `sessions[].controls` (`modelId`, `modelOptions.thinkingEffort`, `env`) and `provider.models` | The model, effort and Env shown in a session's composer and under Insights |
| `settings.values.startup.global` and `.profile`, `projectConfigurations[].values.defaults`, `lastModelSelection`, `provider.catalogue` | The defaults shown on **New session**, resolved with the SDK's `resolveControls` and `fallbackUnavailableDefaultModel` in the same order as the service resolves them for `session.create` |

No route and no snapshot field says which Moguri version (service, desktop app or SDK build) the computer runs. **About** shows that as unknown.

## Notifications (protocol 134)

A push message and a `/notifications` frame carry the same object: `{ id, kind, sessionId, at, title?, body? }`. `kind` is `needs-input`, `finished`, `failed` or `stopped`; show a new notification with a known `id` in place of the old one. `title` (the session's name) and `body` (the start of the response) are present only while the computer's preview setting is on; otherwise show a fixed sentence.

On the socket, `after` is the last `seq` handled, or 0 to start from now. The gateway then sends what was missed (at most 50, at most a day old), `{ type: "ready", seq }`, and from then on `{ type: "notification", seq, notification }` and `{ type: "dismiss", seq, ids }` when something was answered or read elsewhere.

## Terminals and notifications (protocol 132)

Both are off by default and switched on per gateway on the computer. Terminal keystrokes go through `POST /phone/v1/terminal`, not through a command, and output is read by polling `terminal.read` from the last `nextOffset`; a reply whose `baseOffset` is past the offset asked for means older output was dropped.

### Queueing through the draft

From protocol 131 (`@moguri-dev/sdk` 0.32.12) the gateway allows every command above. It also allows `queue.add`, which queues a prompt without the session's shared draft; the phone does not send it yet. The phone queues through the session's one shared draft: `draft.save`, then `message.send`. A prompt left unsent on the computer shows in the phone's composer, and whatever the phone sends replaces it. If the computer saves the draft at the same moment, the phone gets `revision_conflict` and keeps both texts for you to choose.

## Provenance and replay

- The gateway records every accepted command with the paired `deviceId` as an actual-user action. It never overrides hard policy.
- Commands are never replayed. A reconnect reads a fresh snapshot and resumes events from the last cursor. If a command's reply is lost, the client reads its exact receipt instead of resending it, and re-reads a `pending` one for up to 30 seconds.

## Slow links

Events carry no state, so each one calls for a full snapshot, which can be large. [`PhoneClient`](../src/gateway/client.ts) keeps that from blocking you:

- While connected, it waits between snapshot reads for as long as the last one took (250 ms to 10 s). An action you take, other than typing, reads at once.
- A snapshot read may take 45 seconds. One failed read while the event stream is live keeps the last snapshot and reads again; a second one in a row shows the app as offline. Offline keeps the last snapshot on screen, in memory only, with the time it was read.
- Sending or queuing a prompt finishes with the gateway's reply, not with the next snapshot. Slash commands still wait for the snapshot.
- After 15 seconds in the background, or when the network returns, it opens a new event stream. Coming back to the app sooner does the same when it is not connected.
- `MoguriClient.connect()` opens the event stream, which reconnects by itself, only after a first snapshot. When that first read times out or is refused (the computer sleeps, the login is not allowed yet), nothing in the SDK tries again. `PhoneClient.open()` therefore repeats the whole attempt after 1 second, doubling up to 30 seconds, until it connects, the credential turns out dead, the protocol versions differ or the user unpairs. **Try again** starts a fresh attempt at once and replaces one that hangs.
