# Phone gateway contract

The mobile client talks only to Moguri's **phone gateway**, never to the main service port or its full-authority token. The gateway is implemented in `moguri-dev/moguri-sdk` (decisions D86, D109, D113, D124, D125, D126, D127, D128 and D130 to D132, protocol 147, `docs/architecture/phone-gateway.md` there). This document is the client-side view of that contract; `scripts/fake-gateway/` implements it with generated fixtures.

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
| `one_chat.open` | Open the one chat, creating it the first time. Refused with `one_chat_off` while the mode is off on the computer. See [One chat](#one-chat). |
| `session.configure` | Change the options of a session: the whole `controls` at the session's `expectedRevision`. See [Session options](#session-options-protocol-137). |
| `draft.save`, `message.send` | Send, steer, queue or interrupt with a prompt (via the SDK `DraftEditor`) |
| `queue.add` | Reply to a task of the one chat from its card |
| `queue.send-now` | Send a queued prompt now |
| `queue.edit`, `queue.reorder`, `queue.remove` | Edit a queued prompt's text and the attachments the service captured for it, change the order or delete one |
| `attachment.image.add`, `attachment.upload.add`, `attachment.paste.add`, `attachment.document.cancel` | Attach content to the draft or to a queued prompt, and stop a document that is still being read. See [Attachments](#attachments-protocol-137). |
| `session.stop` | Stop running work |
| `session.archive`, `session.restore` | Archive a session and bring it back. Only `sessionId`, and for an archive `expectedRevision`, `children` and `confirmRunning`. See [Archive, restore, delete and continue](#archive-restore-delete-and-continue-protocol-140). |
| `session.delete` | Delete a session for good. Needs `confirm: true` and the session's exact `expectedRevision`; `children` and `confirmRunning` as for an archive. `skipCleanup` is refused: a phone never skips the project's cleanup script. |
| `session.continue` | Continue work that a quit, a restart or a usage limit interrupted. Only `sessionId`. |
| `session.interruption.dismiss` | Take down the reminder of interrupted work. Only `sessionId`. |
| `session.limit.continue_at_reset` | Whether one limit-stopped chat continues by itself when its limit resets. Only `sessionId` and `automatic`. See [Limits, stars and Ultracode](#limits-stars-and-ultracode-protocol-141). |
| `session.limit.switch` | Continue a limit-stopped chat on one offered account or model: `sessionId` and `alternative`. See [Accounts](#accounts-protocol-144). |
| `models.favorite.set` | Star or unstar one model: `modelId`, `favorite` and the settings' `expectedRevision`. No other setting can be written. |
| `review.note.add`, `review.note.resolve`, `review.notes.send`, `review.run.start`, `review.run.stop` | Review notes and the review agent. All but the add also take a pull request in place of the session. See [Review](#review-protocol-142) and [Review of a pull request without a chat](#review-of-a-pull-request-without-a-chat-protocol-146). |
| `external.approval.respond`, `external.question.answer`, `external.follow`, `external.note.queue`, `external.note.withdraw`, `external.prompt.send`, `external.stop` | Claude Code sessions started outside Moguri. See [External sessions](#external-sessions-protocol-143). |
| `approval.respond` | Allow or deny one pending tool call. `remember` is refused: a phone never writes a permission rule. Allowing a request for a new repository (`isRepositoryCreationCall`) is refused too, so the client offers only **Deny** for it. |
| `question.answer`, `question.answer_batch` | Answer structured questions |
| `attention.acknowledge` | Mark Inbox items read (not an answer or approval). Snoozing and marking unread (protocol 139) are refused; the client hides items snoozed on the computer. An ended code review (`review-run`, protocol 147) is an item too; the gateway sends no push notification for it. |
| `terminal.open`, `terminal.close` | Open a terminal in the session's own folder (`root` and `scriptId` are refused) and close one. Only while the gateway's terminals switch is on. |
| `workflow.start` | Only `address-review`, `fix-conflicts`, `fix-ci` and `pr-tour`; `consumeDraft` is refused |
| `session.organize` | Only the work item (`workItemUrl`, `workItemId`) |
| `session.pr.associate`, `session.from-work` | Link a reviewed pull request; start a session from a reviewed issue or pull request |
| `session.side` | Start a side chat |
| `github.execute` | One reviewed Git or GitHub change, with the digest and every confirmation of its preview. The SDK's `PHONE_GITHUB_ACTIONS` lists them; a force push is refused. |
| `job.cancel` | Only the job of such a change, for example a CI watch |

Everything else is refused, including settings, the settings file, permissions, policy, credentials, provider login, a change of autonomy, automatic approvals or verbosity, every attachment that names a path, folder, session or GitHub address on the computer, `session.resume`, changes to several sessions at once, removing a project, editing or removing a review note, notes from a pull request (`review.notes.from_pr`), adding, renaming, removing, selecting or refreshing a harness account (`harness.account.*`, `plan.usage.refresh`), updating Claude Code (`harness.update`), installing or removing the Claude Code hook, `external.refresh` and taking an external session over (`external.adopt`).

## Reads

| Query | Used by |
| --- | --- |
| `terminal.read`; `activity.list` and `activity.read` with `toolName: "run_command"` | Terminal and Agent commands. Need the **terminals** switch. |
| `session.git`, `session.files`, `session.file`, `plan.read` | Code change, Files and Plan of one session |
| `session.pr_status` | Follow-up actions of a linked pull request |
| `github.project`, `github.source`, `github.browse`, `github.preview`, `github.read` | Pull requests, issues and reviewed changes in the session project's own repository. `scope` needs the session. |
| `github.feed` | Open pull requests, issues and security alerts of up to 20 projects, for **GitHub** in the one chat. Needs no session. |
| `routing.options`, `routing.modes` | What Kupo can use in one session: its context windows, and which routings are ready. Only asked while the options of a session that selected Kupo are open. |
| `review.notes`, `session.review_diff`, `review.run.preview` | The **Review** pane: the notes put back on their lines, the session's change against its base, and what a review would send and cost |
| `review.notes`, `review.diff`, `review.run.preview` with `projectId` and `pullRequest` | The same for a pull request without a chat: its state, notes and runs, its diff with every file's size, and the preview |
| `external.status`, `external.activity`, `external.chat`, `external.git`, `external.files`, `external.file` | An external session's chat and panes: whether the hook listener answers, what the session did, its transcript in pages, and its folder's changes and files. `external.hooks.preview` is refused. |
| `attachment.staged` | The attachments one capture produced (`captureId` is the `id` an add command returned), before they are kept in the draft or the queued prompt |

## What the client reads from the snapshot

Besides sessions, questions and attention, the client reads these fields. All but `hostVersions` come with the service's own snapshot.

| Field | Used for |
| --- | --- |
| `protocolVersion` | **About**, and the advice on which side to update when it differs from the client's |
| `sessions[].controls`, `sessions[].revision` and `provider.models` (`thinkingLevels`, `contextWindow`, `supportedContextWindows`, `environments`, `synthetic`) | The options shown in a session's composer and under Insights, and the choices its pickers offer |
| `provider.catalogue.providers` (`id`, `name`, `scope`) and each model's `providerId` and `source` | The provider headings of the model picker, found as the computer's model menu finds them. Filtering uses the SDK's `searchModels`. |
| `sessions[].status`, `sessions[].archivedAt`, `sessions[].parentSessionId`, `sessions[].turnId` and `jobs` | The **Archived** list, the sessions attached to one that is archived or deleted (SDK `sessionSubtree`, `sessionChildBindings`), and the warning before running work is stopped (SDK `runningSessions`) |
| `sessions[].interruption` (with `limit.resetsAt`, `limit.resumeAt`, `limit.automatic`) and `settings.values.interactions.continueAfterLimit` | The **Interrupted work** and **Usage limit** notices of a chat, worded by the SDK's `describeInterruption`, and whether the chat continues at its reset (`limitContinuesAtReset`) |
| `settings.values.favoriteModels` and `settings.revision` | The stars and the **Starred** group of the model picker (SDK `starredModelGroups`) |
| `provider.models[].ultracode` and `sessions[].controls.ultracode` | Whether a session's options offer **Ultracode**, and whether it is on |
| `harnessAccounts`, `planUsageAccounts` (with `source`, `checkedAt`, `readBy`) and `sessions[].agentSession` | **Accounts** under Settings (SDK `accountUsageRows`) and the alternatives of a limit-stopped chat (SDK `limitAlternatives`) |
| `reviewNotes`, `reviewRuns` | The notes and the review agent's runs in the **Review** pane, and those of a pull request without a chat (`sessionId: null` with a `projectId`) |
| `settings.values.experiments.oneChat`, `oneChat` (`sessionId`, `tasks`, `overlaps`) and `ideas` | The **One chat** tab: its messages, tasks, projects and suggestions (SDK `oneChatEnabled`, `oneChatView`, `oneChatSuggestions`) |
| `external` (`sessions`, `approvals`, `actions`, `hooks`, `watch`) and `settings.values.externalSessions.enabled` | The **External** tab, an external session's chat and the permission requests in the Inbox |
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
- **Never sent.** `skipCleanup`, `session.resume` and any change to several sessions at once.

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

## Limits, stars and Ultracode (protocol 141)

Decision D125 in `moguri-dev/moguri-sdk` lets a phone make three of the choices the computer's own chat makes.

- **Continue at reset.** A chat a usage limit stopped carries `interruption.limit`. The client shows `resetsAt` (and `resumeAt` when it differs) and sends `session.limit.continue_at_reset` with `automatic` for that one chat. Without a choice of its own the chat follows `interactions.continueAfterLimit`. The SDK's `limitResumeRefusal` says why a limit cannot continue by itself (no reset time, or it needs more credit); the switch is then disabled with that sentence. **Continue all at reset** is not a command of its own: [`src/ui/limits.ts`](../src/ui/limits.ts) sends the same command once per chat that can continue and is not set to, and reports each chat that was skipped with the reason.
- **Dismiss.** The cross on the notice sends `session.interruption.dismiss`. The chat keeps what it did; only the reminder goes.
- **Stars.** `models.favorite.set` writes one entry of `settings.values.favoriteModels` at `settings.revision`. When another setting changed first (`revision_conflict`) the client reads the snapshot and sends the star once more, since a star does not depend on what changed. A star belongs to one model ID, so the same model from two providers is starred separately.
- **Ultracode.** `controls.ultracode` is sent with `session.configure` and in `session.create` overrides, only for a model whose `ModelInfo.ultracode` is set (the Claude Code agent models). Picking another model drops it.

| Code | Shown as |
| --- | --- |
| `limit_missing`, `limit_not_resumable` | The service's own sentence |
| `model_favorite`, `model_favorite_limit` | The service's own sentence (a model the computer no longer offers; 256 stars at most) |

## Review (protocol 142)

Decision D126. The **Review** pane ([`src/ui/panes/Review.tsx`](../src/ui/panes/Review.tsx)) is shown for a session with a repository.

- **Notes.** `reviewNotes` in the snapshot holds every note; opening the pane sends the `review.notes` query, which puts open notes back on their lines. A note is added with `review.note.add` on one line of the diff that `session.review_diff` returned, with that diff's `target`, the `path`, `side`, `line` and `endLine`, the text and an optional severity. `review.note.resolve` resolves or reopens it. `review.notes.send` sends the picked open notes as one prompt at the session's `queueRevision`, queued, or as a steer while the session works. Note text is shown as plain text.
- **The review agent.** A review is one metered model request. The client first sends `review.run.preview` and shows the model, the bytes that would be sent, the number of requests, the estimated tokens and cost, and what is missing or cut. Only **Start review** sends `review.run.start`, with the preview's `inputDigest` as `expectedDigest` and `confirmCost: true`; the gateway refuses the command without that confirmation. When the change was edited meanwhile the service answers `review_input_changed`, calls no model, and the client shows the new preview before asking again. Without a review model (`missing` holds `model`) the sheet has no start button and says to choose the model on the computer. `review.run.stop` stops a running review.
- **Large changes.** When `session.review_diff` answers `overLimit`, the client lists the files with their sizes and sends the picked `paths` with the diff, the preview and the start. Nothing is read again until the choice is finished with **Use N files**.
- **Not on a phone.** `review.note.edit`, `review.note.remove`, `review.notes.from_pr` and the `review.model` setting.

## Review of a pull request without a chat (protocol 146)

Decision D131. [`src/ui/panes/PullRequestReview.tsx`](../src/ui/panes/PullRequestReview.tsx) shows the parts of the **Review** pane for a pull request of the project's own repository. It opens with **Review with the agent** on a pull request in **Code change**, **Open or link**. The commands and reads carry `projectId` and `pullRequest` in place of `sessionId`.

- **State.** `review.notes` answers `pullRequest`: the state, draft, fork, branches, head commit, a `diagnostic` when GitHub could not be read, and `send`. The notes and runs themselves come from the snapshot. Only an `open` pull request has a start button.
- **Starting.** `review.run.start` repeats the preview's head as `expectedHeadSha` and its `inputDigest` as `expectedDigest`, with `confirmCost: true`. After `review_head_moved` the client drops the picked files, reads the new commit and asks again. The preview holds no list of files, so the client also reads `review.diff` for their names, sizes and number.
- **What was left out.** `truncation.omittedFiles` holds the files that were not picked as well as those over the size bound; the client tells them apart by the paths it sent. `truncation.unseenFiles` are files GitHub shows no text change for. `skippedWorkItems` are shown with their reasons.
- **Notes.** `review.note.resolve` as for a session. `review.notes.send` names one chat of `send.sessionIds` and that chat's `queueRevision`; without one the client shows `send.reason`. Notes of another commit are `outdated`. Notes cannot be written on such a pull request, and `review.note.remove` is refused on a phone.
- **Older computers.** Below protocol 146 the client offers no review here and says that the computer needs a newer Moguri.
- **Finding the pull request.** Every `github.*` read needs a session (`scope.sessionId`), so a project without any session has no list of pull requests on the phone.

## One chat

[`src/ui/OneChat.tsx`](../src/ui/OneChat.tsx) shows the mode of the same name. The tab exists only while `settings.values.experiments.oneChat` is on. A phone cannot turn it on or off.

- **Opening.** When the snapshot has no such chat, the client sends `one_chat.open` once the tab is shown.
- **Sending.** The box is the normal composer on that chat's draft, so attachments work as in any chat. Every message is sent with delivery `auto` and is queued by the service when the chat is busy; there is no steering. The message's attachments go to the tasks it starts.
- **Slash commands.** Only those of the SDK's `oneChatCommands()` are offered. For any other the client shows `oneChatCommandProblem` and disables **Send**; the service refuses it with `one_chat_command`.
- **Tasks.** A card replies with `queue.add`, stops with `session.stop`, and answers questions and approvals as in a chat. **Wrong project** stops a running task and starts the sentence that corrects it.
- **GitHub.** `github.feed` reads 20 projects at a time. A list that could not be read is named with its reason, next to those that could.
- **Older computers.** Attachments and slash commands in this chat need Moguri 0.38.1 on the computer.

## External sessions (protocols 143, 148 and 152)

Decisions D127, D136, D138 and D156. Claude Code sessions started outside Moguri are in `snapshot.external`; the **External** tab shows while `externalSessions.enabled` is on or a session is known. [`src/ui/External.tsx`](../src/ui/External.tsx) asks the SDK's `externalSessionActions` (with `phone: true`) what can be done with a session, and shows its reason for what cannot.

| Action | Command | Notes |
| --- | --- | --- |
| Allow or deny a tool call | `external.approval.respond` with `requestId`, `allow` | Answers that one call. Claude Code waits for a bounded time and then asks in its own terminal; the service then answers `external_approval_expired`. Waiting requests are also listed in the Inbox and counted on its tab. |
| Answer questions | `external.question.answer` with `requestId`, `answers` | One entry per question, in order: `choices` holds the positions of the picked options, `text` the user's own words. An empty entry skips that question. `externalAnswerProblem` checks them before sending. **Don't answer** is `external.approval.respond` with `allow: false`. |
| Follow | `external.follow` with `id`, `follow` | Notifications for that session: it needs the user, finished or failed. Off by default. `externalFollowed` also counts `externalSessions.followAgents`, which only the computer changes; the choice for one session wins. |
| Send a message | `external.note.queue` with `id`, `text` | Needs Moguri's hook in Claude Code. A working session reads it after its current step, an idle one in a terminal wakes up with it when `source.wakes` is true, and otherwise reads it with its next prompt. `externalMessageHint` says which. At most 8 KiB, checked before sending. |
| Withdraw a message | `external.note.withdraw` with `noteId` | Only while it waits. |
| Send a prompt | `external.prompt.send` with `id`, `text` | Background sessions, and sessions that have ended, which continue in the background. A working session gets a message instead when it can. Sent once, never repeated. |
| Stop | `external.stop` with `id` | Background sessions only. |

A session opens as a normal chat. The SDK's `ExternalChatFeed` reads `external.chat` every 3 seconds while the chat is on screen, sending the version it already has, so an unchanged transcript is not sent again; earlier pages are read when asked for, and nothing is kept once the chat closes. Thoughts are left out, as in every chat on the phone. **Code change**, **Files**, **Plan** and **Insights** come from `external.git`, `external.files`, `external.file` and the transcript; `external.activity` is read again every 5 seconds while **Insights** is open and the session works or waits. A notification about an external session carries `externalSessionId` and no `sessionId`; tapping it opens `#external=<id>`.

Installing or removing the hook (`external.hooks.*`), `external.refresh` and `external.adopt` are refused by the gateway and have no control in the app.

## Accounts (protocol 144)

Decision D128. A profile keeps named accounts per agent harness. A phone reads them and never changes them.

- **The list.** [`src/ui/Accounts.tsx`](../src/ui/Accounts.tsx) shows, under **Settings**, one row per account from the SDK's `accountUsageRows`: its name and plan, whether it is selected and signed in, every usage window, the `source` of the values and their age from `checkedAt` with `readBy` (reported during a turn, or read on a refresh). An account that was never read says so; a harness with one account shows the SDK's reason. There is no control: `harness.account.add`, `.rename`, `.remove`, `.select`, `.refresh` and `plan.usage.refresh` are refused by the gateway.
- **At a limit.** For a chat stopped at a usage limit the notice lists what the SDK's `limitAlternatives` returns: the harness's other accounts and the other models, each with `offered` and the `reason` when it is not (the account that reached the limit, not signed in, at its own limit, a model on the same account, a model that does not run in the session's Env). Tapping an offered one opens a sheet that says what changes, and only its button sends `session.limit.switch` with `{ kind: "account", accountId }` or `{ kind: "model", modelId }`. An account switch selects that account for every new turn of the harness in the profile, and the sheet says so.
- **Never by itself.** The client sends `session.limit.switch` only from that button. Continue at reset and continue all never switch anything.
- A gateway older than protocol 144 sends no `harnessAccounts`; **Accounts** then says the computer's Moguri is too old, and a limit-stopped chat offers no alternatives.

| Code | Shown as |
| --- | --- |
| `limit_missing`, `limit_alternative_missing`, `limit_alternative_refused` | The service's own sentence, which carries the reason |

## Claude models and the installed Claude Code (protocol 145)

Decision D130. The snapshot carries the model list the computer's Claude Code reports, with exact names.

- **The picker.** [`src/ui/ModelPicker.tsx`](../src/ui/ModelPicker.tsx) lists each provider's models without `ModelInfo.older` first and the others under **More models** (the SDK's `splitOlderModels`), closed until tapped. An older version in use is listed at once. A search and the **Starred** group show every match without that split. Choosing an older version sends its own `modelId`, like any other model.
- **The installed version.** `installation` of the `claude-agent` provider gives the version, whether it is outdated and the newest one, shown under that provider's heading, with `modelsDiagnostic` when only the model families are offered.
- **No update from a phone.** `harness.update` is refused by the gateway and by [`src/gateway/scope.ts`](../src/gateway/scope.ts), and so is a change of `claudeAgent.autoUpdate`. The app says to update on the computer.
- **A version that is gone.** The session keeps its `modelId`, its options say "not available here", and a prompt is refused with `claude_agent_model`, shown in the service's own words. New sessions never start on an older version because another chat uses one.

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
- A snapshot read may take 45 seconds. One failed read while the event stream is live keeps the last snapshot and reads again; a second one in a row shows the app as offline. Offline keeps the last snapshot on screen with the day and time it was read. [`saved-state.ts`](../src/gateway/saved-state.ts) also saves it on the phone, at most every 5 seconds and when the app goes to the background, and a cold start shows it until the first live snapshot. A saved snapshot of another pairing or protocol version is ignored.
- Sending or queuing a prompt finishes with the gateway's reply, not with the next snapshot. So do draft saves and attachment uploads. Slash commands still wait for the snapshot.
- After 15 seconds in the background, or when the network returns, it opens a new event stream. Coming back to the app sooner does the same when it is not connected.
- `MoguriClient.connect()` opens the event stream, which reconnects by itself, only after a first snapshot. `connect({ retry: true })` keeps trying after a first read that only timed out, but not after one that was refused (the login is not allowed yet), and it reports neither the attempt in progress nor the pause before the next one, which the offline banner shows. `PhoneClient.open()` therefore keeps its own loop: it repeats the whole attempt after 1 second, doubling up to 30 seconds, with the time of the next attempt in `LinkState.retryAt`, until it connects, the credential turns out dead, the protocol versions differ or the user unpairs. **Try again** starts a fresh attempt at once and replaces one that hangs.
