# Phone gateway contract

The mobile client talks only to Moguri's **phone gateway**, never to the main service port or its full-authority token. The gateway is implemented in `moguri-dev/moguri-sdk` (decisions D86, D109, D113 and D124, protocol 140, `docs/architecture/phone-gateway.md` there). This document is the client-side view of that contract; `scripts/fake-gateway/` implements it with generated fixtures.

## Topology

```
phone (PWA) ──HTTPS──▶ Tailscale Serve (https://<device>.<tailnet>.ts.net)
                         └─▶ 127.0.0.1:47831 (default)  phone gateway (off by default)
                                └─▶ local Moguri service (same SDK command path, same event stream)
```

- The gateway serves the built PWA at `/` and the API under `/phone/v1/`. One origin keeps the device credential same-origin.
- It listens on `127.0.0.1` only. Moguri never enables Tailscale Funnel or any public exposure; the user runs the command Moguri shows (in the desktop app under **Settings → Integrations → Phone**, in the TUI with `/phone status`), for example `tailscale serve --bg --https=443 http://127.0.0.1:47831`.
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
| `POST /phone/v1/commands` | `CommandEnvelope`, up to 1 MiB. Only `attachment.image.add` and `attachment.upload.add` may be larger, up to 12 MiB + 64 KiB (`PHONE_UPLOAD_BODY_BYTES`); anything over is `413 body_limit`. | `CommandResult`, or `403 phone_scope` for any command outside the scope below |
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
| `device_revoked` | 401 | The phone was unpaired. Forget the credential and show pairing again. |
| `device_unknown` | 401 | This Moguri does not know the credential; another one may answer at the address. Keep it, show pairing and offer to try again. |
| `device_profile`, `device_identity` | 403 | Token belongs to another profile or Tailscale user. Keep it, show pairing and offer to try again. |
| `identity_not_allowed`, `origin_denied` | 403 | Not reached through Serve by an allowed login. Keep the credential; show the error. |
| `protocol_mismatch` | 409 | Update the phone app or Moguri. |
| `pairing_code`, `pairing_expired` | 403 | Ask for a new code. |
| `phone_terminals_off`, `phone_notifications_off` | 403 | The switch is off on the computer. Show the message; it says where to turn it on. |
| `phone_scope` | 403 | Command outside the phone scope. Never retried. |
| `revision_conflict`, `question_closed`, `approval_resolved` | 409 | Another client acted first; nothing was applied. |
| `session_running`, `session_children_review`, `session_children_stale`, `cleanup_failed`, `cleanup_unconfirmed`, `winddown_inspection`, `not_archived`, `not_interrupted`, `session_busy`, `workspace_unconfirmed` | 409 | Archiving, restoring, deleting or continuing a session was refused; see [Archive, restore, delete and continue](#archive-restore-delete-and-continue-protocol-140). Nothing was changed. |
| `turn_active`, `model_unavailable`, `model_env`, `model_thinking`, `model_context`, `env_denied`, `env_unavailable`, `budget_policy`, `budget_limit` | 400, 403 or 409 | A session option was refused; see [Session options](#session-options-protocol-137). Nothing was applied. |
| `moguri_reference_env`, `moguri_reference_missing` | 409 | Ask Moguri cannot start; see [Ask Moguri](#ask-moguri). No session was created. |
| `attachment_image`, `attachment_image_limit`, `attachment_upload`, `file_limit`, `attachment_limit`, `attachment_text`, `attachment_denied`, `document_pending`, `document_capture`, `body_limit` | 400, 403, 409 or 413 | An attachment was refused; see [Attachments](#attachments-protocol-137). |

A revoked device or a disabled gateway gets its event sockets closed with code `1008` at once. After any socket drop, the client reads one snapshot to tell revocation apart from a sleeping host.

Only the two dead-credential rows end a pairing. After every other failed connection attempt the client keeps the credential and tries again, see [Slow links](#slow-links); after `protocol_mismatch` (or a snapshot whose `protocolVersion` is not the client's) it stops trying on its own, because only an update helps.

## Command scope

Defined once in the SDK (`PHONE_COMMAND_TYPES`, `PHONE_QUERY_TYPES`, `phoneScopeViolation`, `phoneQueryViolation`) and enforced on both sides; [`src/gateway/scope.ts`](../src/gateway/scope.ts) applies it before anything leaves the phone:

| Command | Purpose |
| --- | --- |
| `session.create` | Start a session in an existing project (`projectId`) or a free chat (`projectId: null`). `overrides` may choose the options below; `reference: "moguri"` starts [Ask Moguri](#ask-moguri) and needs `projectId: null`. Every other field is refused. |
| `session.configure` | Change the options of a session: the whole `controls` at the session's `expectedRevision`. See [Session options](#session-options-protocol-137). |
| `draft.save`, `message.send` | Send, steer, queue or interrupt with a prompt (via the SDK `DraftEditor`) |
| `queue.send-now` | Send a queued prompt now |
| `queue.edit`, `queue.reorder`, `queue.remove` | Edit a queued prompt's text and the attachments the service captured for it, change the order or delete one |
| `attachment.image.add`, `attachment.upload.add`, `attachment.paste.add`, `attachment.document.cancel` | Attach content to the draft or to a queued prompt, and stop a document that is still being read. See [Attachments](#attachments-protocol-137). |
| `session.stop` | Stop running work |
| `session.archive`, `session.restore` | Archive a session and bring it back. Only `sessionId`, and for an archive `expectedRevision`, `children` and `confirmRunning`. See [Archive, restore, delete and continue](#archive-restore-delete-and-continue-protocol-140). |
| `session.delete` | Delete a session for good. Needs `confirm: true` and the session's exact `expectedRevision`; `children` and `confirmRunning` as for an archive. `skipCleanup` is refused: a phone never skips the project's cleanup script. |
| `session.continue` | Continue work that a quit, a restart or a usage limit interrupted. Only `sessionId`. |
| `approval.respond` | Allow or deny one pending tool call. `remember` is refused: a phone never writes a permission rule. Allowing a request for a new repository (`isRepositoryCreationCall`) is refused too, so the client offers only **Deny** for it. |
| `question.answer`, `question.answer_batch` | Answer structured questions |
| `attention.acknowledge` | Mark Inbox items read (not an answer or approval). Snoozing and marking unread (protocol 139) are refused; the client hides items snoozed on the computer. |
| `terminal.open`, `terminal.close` | Open a terminal in the session's own folder (`root` and `scriptId` are refused) and close one. Only while the gateway's terminals switch is on. |
| `workflow.start` | Only `address-review`, `fix-conflicts`, `fix-ci` and `pr-tour`; `consumeDraft` is refused |
| `session.organize` | Only the work item (`workItemUrl`, `workItemId`) |
| `session.pr.associate`, `session.from-work` | Link a reviewed pull request; start a session from a reviewed issue or pull request |
| `session.side` | Start a side chat |
| `github.execute` | One reviewed Git or GitHub change, with the digest and every confirmation of its preview. The SDK's `PHONE_GITHUB_ACTIONS` lists them; a force push is refused. |
| `job.cancel` | Only the job of such a change, for example a CI watch |

Everything else is refused, including settings, the settings file, permissions, policy, credentials, provider login, a change of autonomy, automatic approvals or verbosity, every attachment that names a path, folder, session or GitHub address on the computer, `session.resume`, dismissing the reminder of interrupted work (`session.interruption.dismiss`), changes to several sessions at once and removing a project.

## Reads

| Query | Used by |
| --- | --- |
| `terminal.read`; `activity.list` and `activity.read` with `toolName: "run_command"` | Terminal and Agent commands. Need the **terminals** switch. |
| `session.git`, `session.files`, `session.file`, `plan.read` | Code change, Files and Plan of one session |
| `session.pr_status` | Follow-up actions of a linked pull request |
| `github.project`, `github.source`, `github.browse`, `github.preview`, `github.read` | Pull requests, issues and reviewed changes in the session project's own repository. `scope` needs the session. |
| `routing.options`, `routing.modes` | What Kupo can use in one session: its context windows, and which routings are ready. Only asked while the options of a session that selected Kupo are open. |
| `attachment.staged` | The attachments one capture produced (`captureId` is the `id` an add command returned), before they are kept in the draft or the queued prompt |

## What the client reads from the snapshot

Besides sessions, questions and attention, the client reads these fields. All but `hostVersions` come with the service's own snapshot.

| Field | Used for |
| --- | --- |
| `protocolVersion` | **About**, and the advice on which side to update when it differs from the client's |
| `sessions[].controls`, `sessions[].revision` and `provider.models` (`thinkingLevels`, `contextWindow`, `supportedContextWindows`, `environments`, `synthetic`) | The options shown in a session's composer and under Insights, and the choices its pickers offer |
| `provider.catalogue.providers` (`id`, `name`, `scope`) and each model's `providerId` and `source` | The provider headings of the model picker, found as the computer's model menu finds them. Filtering uses the SDK's `searchModels`. |
| `sessions[].status`, `sessions[].archivedAt`, `sessions[].parentSessionId`, `sessions[].turnId` and `jobs` | The **Archived** list, the sessions attached to one that is archived or deleted (SDK `sessionSubtree`, `sessionChildBindings`), and the warning before running work is stopped (SDK `runningSessions`) |
| `sessions[].interruption` and `settings.values.interactions.continueAfterLimit` | The **Interrupted work** notice of a chat, worded by the SDK's `describeInterruption` |
| `policy.allowedEnvs` and `capabilities` | The Envs offered under **Runs on**; one that is not ready is listed with its reason and cannot be chosen |
| `settings.values.kupo.workflow` | Whether Kupo's routing can be chosen at all (only while it is `auto`) |
| `settings.values.kupo.decisionModelId` | The model that decides how Kupo routes, shown read-only in the session options and under Insights; absent or `null` reads **Automatic**. A phone cannot change it, and the gateway refuses the `routing.decision-models` query and `/kupo decision MODEL_ID`. |
| `routings[].decision` | On a finished Kupo turn: the model that decided, whether it is local or hosted, how long it took and the SDK's own `warnings`, shown as they are |
| `sessions[].draft.attachments`, `sessions[].queue[].attachments`, `sessions[].messages[].attachments` | The attachments of the composer, of a queued prompt and of a sent prompt |
| `sessions[].homeRoot` | Recognizing an Ask Moguri chat, with the SDK's `isAskMoguriSession` |
| `hostVersions` (`{ sdk, app }`, added by the gateway from protocol 137) | **About**: which Moguri the computer runs. `app` is `null` when the service runs outside the desktop app. |
| `settings.values.startup.global` and `.profile`, `projectConfigurations[].values.defaults`, `lastModelSelection`, `provider.catalogue` | The defaults shown on **New session**, resolved with the SDK's `resolveControls` and `fallbackUnavailableDefaultModel` in the same order as the service resolves them for `session.create` |

A gateway older than protocol 137 sends no `hostVersions`; **About** then says the computer's Moguri is too old to report it.

## Session options (protocol 137)

A phone may choose six things, for a new session (`overrides` of `session.create`) and for an existing one (`session.configure`). The SDK names them in `PHONE_CONTROL_KEYS`:

| Key | Choices come from |
| --- | --- |
| `modelId` | `provider.models`, narrowed to the session's Env with the SDK's `modelsForEnv` |
| `modelOptions.thinkingEffort`, `preferredThinkingEffort` | The selected model's `thinkingLevels`. Kupo chooses the effort itself and an agent harness uses its own, so neither has a picker. |
| `modelOptions.contextWindow` | The SDK's `modelContextWindows` for the selected model, or `routing.options` for Kupo |
| `kupoMode` | `routing.modes`, only the routings it reports as available. A new session has no ID to ask with, so Kupo starts with Balanced and its routing is chosen in the session. |
| `env` | `policy.allowedEnvs` that `capabilities` report as ready |
| `budget` | No limit, or a token limit, a USD limit or both, with `basis: "estimate"` |

`autonomy`, `automaticApprovals` and `verbosity` are locked (`PHONE_LOCKED_CONTROL_KEYS`). The client shows no control for them, never puts them in `overrides`, and sends them back unchanged in `session.configure`, which carries the whole `controls` object. It never sends `rememberModelSelection`, so a choice made on the phone does not become the default for new chats on the computer. [`src/ui/controls.ts`](../src/ui/controls.ts) builds every change from the controls in the snapshot.

The pickers always show the snapshot. A refused choice therefore leaves them on what the session really runs with, and the client reads a fresh snapshot after every refusal:

| Code | Shown as |
| --- | --- |
| `revision_conflict` | The options changed elsewhere first; choose again. When the newer revision has the very same options (a saved draft, a new message), the client sends the choice again once by itself. |
| `turn_active` | The session is working. The pickers are disabled with that sentence before anything is sent. |
| `model_unavailable` | The model was disabled or removed. Nothing is selected in its place. |
| `model_env` | The model is not offered where the session runs. When the user changes Env and the model does not follow, the client asks first and then sends the Env with the model cleared. |
| `model_thinking`, `model_context` | The model does not support that effort or context window. |
| `env_denied`, `env_unavailable` | The computer's policy does not allow that Env, or it is not ready (with the service's reason). |
| `budget_policy`, `budget_limit` | A limit needs a token or a USD amount, of at least 1 token or above 0 USD. |
| `phone_scope` | A locked control would have changed. The client cannot produce this. |

## Archive, restore, delete and continue (protocol 140)

Since protocol 140 (decision D124 in `moguri-dev/moguri-sdk`) a phone may send what the computer's own archive, delete and Continue dialogs send. [`src/ui/session-lifecycle.ts`](../src/ui/session-lifecycle.ts) builds the commands and [`src/ui/SessionActions.tsx`](../src/ui/SessionActions.tsx) asks the questions.

| Action | What the client sends | What it asks first |
| --- | --- | --- |
| Archive | `session.archive` with `sessionId`. No `expectedRevision`: an archive can be undone. | Nothing, unless work would stop. The notice that follows offers **Undo**, which sends `session.restore` for every session the archive took. |
| Restore | `session.restore` with `sessionId` | Nothing |
| Delete | `session.delete` with `sessionId`, `confirm: true` and the `expectedRevision` that was on screen when the user confirmed | Always: a sheet that names the session, says what is lost and that it cannot be undone. **Cancel deletion** has the focus. Nothing is sent before **Delete session** is tapped. |
| Continue | `session.continue` with `sessionId` | Nothing. It is offered only while the snapshot carries `sessions[].interruption`. |

- **Attached sessions.** Side chats and other sessions attached to the one being archived or deleted go with it: the client sends `children: { action, expected }` with the same action and the exact tree from the snapshot (`sessionChildBindings`), and the sheet says how many there are. The client never detaches them and never follows the computer's saved preference for that; choose that on the computer.
- **Running work.** When a session of that tree has a turn (also one that waits for an answer or an approval) or a running job, the client shows the computer's warning and sends `confirmRunning: true` only after the user tapped **Stop work and archive** or **Stop work and delete**. Without it the service answers `session_running` and changes nothing; the client then reads the snapshot again and asks with that warning.
- **Never sent.** `skipCleanup`, `session.resume`, `session.interruption.dismiss` and any change to several sessions at once.

| Code | Shown as |
| --- | --- |
| `session_running` | The warning that work would stop, as a new question. Nothing was changed. |
| `revision_conflict` | The session changed on the computer or another device after the question was shown. Nothing was deleted; the client reads again and the user confirms again. |
| `session_children_review`, `session_children_stale` | The attached sessions changed meanwhile. Nothing was changed; choose again. |
| `cleanup_failed` | The service's own message with the script's name and output. The session is kept; the text says to fix the script or delete the session on the computer, where the cleanup can be skipped. |
| `cleanup_unconfirmed`, `winddown_inspection`, `workspace_unconfirmed` | The service's message, and that it needs Moguri on the computer |
| `not_archived`, `not_interrupted`, `session_busy` | Another client restored, continued or removed it first |

After an archive or a deletion made inside a session the client returns to the list. An archived session stays in the snapshot, is listed only under **Archived**, opens read-only and offers **Restore**.

## Ask Moguri

`session.create` with `projectId: null` and `reference: "moguri"` starts the chat that answers from the Moguri docs and code bundled with the computer's Moguri. It is recognized afterwards with `isAskMoguriSession` (no project, and a home folder inside the reference bundle) and named **Ask Moguri** in lists and in the session's header. Its empty state and starters use the desktop's wording; a starter only fills the composer.

| Code | Shown as |
| --- | --- |
| `moguri_reference_env` | Ask Moguri reads files on the computer, so it has to run on Local. |
| `moguri_reference_missing` | The computer's Moguri has no bundled docs and code. |

The desktop's card for a drafted bug report (`moguriReportDraft`) is not built on the phone.

## Attachments (protocol 137)

A phone attaches content, never a path: the bytes travel in the command and the service holds them in memory until the prompt is sent or the capture is dropped.

| Command | Content | Limits |
| --- | --- | --- |
| `attachment.upload.add` | `data` (canonical base64) and `name`, the file's own name without a folder, at most 200 characters. The extension selects the kind. | `.png`, `.jpg`, `.jpeg`, `.webp`: a picture up to 8 MiB and 16 million pixels, kept as a PNG that must itself fit 8 MiB. `.pdf`, `.docx`, `.xlsx`: a parsed document up to 8 MiB, with `captureId` so it can be cancelled. Anything else: UTF-8 text without NUL up to 128 KiB. Videos are refused. |
| `attachment.image.add` | `data` and `name` of a picture | As for pictures above. The client uses `attachment.upload.add` for every file, so the service decides the kind. |
| `attachment.paste.add` | `text` of more than 50 lines | Up to 128 KiB. Shorter text belongs in the prompt (`attachment_text`). |
| `attachment.document.cancel` | `captureId` of a document that is still being read | `409 document_capture` when none is running, which the SDK ignores |

Each add command carries `stage: "draft"` or the `queueItemId` of a queued prompt, and returns an `id`. `attachment.staged` then returns the attachments, and `draft.save` or `queue.edit` keeps them. A message holds at most 16 attachments and 12 MiB (`ATTACHMENT_LIMITS`). The SDK's `DraftEditor` and `AttachmentCaptures` run this sequence; the client hands them base64 that the browser encodes off the main thread ([`src/gateway/files.ts`](../src/gateway/files.ts)).

The client checks the same limits before it reads a file in full or sends anything, and names the file in the reason. The service still decides: `attachment_image` (not a picture it can read), `attachment_image_limit`, `attachment_upload` (name or encoding), `file_limit`, `attachment_limit`, `attachment_denied` (the service no longer holds that attachment), and `document_pending` when a prompt is sent or a queued prompt saved while a document is still being read. The client does not offer Send or Save while one of its own captures is pending.

A camera photo is far larger than 8 MiB once it is a PNG. A JPEG or WebP picture of more than 2 million pixels is therefore made smaller on the phone and sent as JPEG, and the composer says so ([`src/gateway/pictures.ts`](../src/gateway/pictures.ts)). A PNG is sent as it is.

### Slash commands typed on a phone

The gateway refuses `/yolo`, `/autonomy`, `/approve` and every form of `/kupo` that changes a setting as prompt text (`phoneSlashViolation`). Every other slash command a phone types as a prompt still runs with the service's full authority, which is wider than the command scope above. That is an open item in the SDK, not something this client can close. The client offers no slash-command menu and no completion.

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
- Sending or queuing a prompt finishes with the gateway's reply, not with the next snapshot. So do draft saves and attachment uploads. Slash commands still wait for the snapshot.
- After 15 seconds in the background, or when the network returns, it opens a new event stream. Coming back to the app sooner does the same when it is not connected.
- `MoguriClient.connect()` opens the event stream, which reconnects by itself, only after a first snapshot. `connect({ retry: true })` keeps trying after a first read that only timed out, but not after one that was refused (the login is not allowed yet), and it reports neither the attempt in progress nor the pause before the next one, which the offline banner shows. `PhoneClient.open()` therefore keeps its own loop: it repeats the whole attempt after 1 second, doubling up to 30 seconds, until it connects, the credential turns out dead, the protocol versions differ or the user unpairs. **Try again** starts a fresh attempt at once and replaces one that hangs.
