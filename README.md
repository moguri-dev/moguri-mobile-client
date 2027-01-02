# Moguri mobile client

![Status: alpha](https://img.shields.io/badge/status-alpha-orange.svg)

Steer your [Moguri](https://github.com/moguri-dev/moguri) sessions from your phone. A small installable web app (PWA) for Android and iOS that talks to your own running Moguri through its scoped **phone gateway**, reached privately over [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve).

> **Status: alpha.** The real phone gateway (pairing, device credentials, scope enforcement) shipped in moguri-dev/moguri-sdk#32; this client needs protocol 147 of the gateway (decisions D125 to D128 and D130 to D132 in moguri-dev/moguri-sdk) and pins the `@moguri-dev/sdk` release named in `package.json`. Tests run against a fake gateway that implements the same contract. Tracked in moguri-dev/moguri-mobile-client#3 and moguri-dev/moguri#131.

## What it does

- **Inbox first:** questions, approvals and errors that need you.
- **One chat:** with **One chat** on in Moguri on your computer (**Settings**, **Experiments**), the phone opens on that chat. Write anything, with files and the short list of slash commands that work there, and Moguri hands it to the right project. Answer, stop or correct each task from its card, see one chat per project, and start work from the pull requests, issues and security alerts of your projects under **GitHub**. The mode is turned on and off only on the computer.
- **Sessions** in the desktop's priority order, with search that ignores case and accents, status and project filters, and sorting by prompt time. **Archived** shows the archived sessions in place of the others.
- **New session** in an existing project (searchable) or as a free chat. It shows the model, effort and Env the computer's defaults give, and any project that has its own. **Change** picks a model, effort, context window, Env and budget for this one session; nothing you pick becomes a default on the computer. With your own defaults saved under **Settings**, it starts from those instead and says so.
- **Ask Moguri** (on New session): a chat that answers from the Moguri docs and code bundled with your computer's Moguri, with the desktop's starters to draft a prompt. It runs on Local.
- **Chat:** read the conversation with Markdown and links (tool calls fold into steps you can open), copy any prompt, reply or code block, send a prompt, steer or queue while work runs, send a queued prompt now, stop the work. The composer stays at the bottom of the screen and shows the session's model, effort and where it runs.
- **Finding your way in a chat:** a chat opens at its end and follows new output while you read the end. Scroll up and it stays where you are. Two buttons sit in a row above the composer: the up arrow goes to the first prompt, and the down arrow, shown once you left the end, goes back to the latest message and follows again. It reads **New messages** when something arrived since you left the end. **Turns** in the session's header (shown from two prompts on) lists every prompt with its number and time and marks the one at the top of the screen; tap one to jump to it. Leave a session further up and it reopens at that turn, also from a notification, until you close the app. This place is kept on the phone only. The other tabs start at their top, and the chat is where you left it when you come back.
- **Session options:** **Change** in the composer picks the session's model, effort, context window, Kupo routing, Env and budget while the session is not working. With Kupo it also names the model that decides how Kupo routes, which only the computer can change, and each finished Kupo turn says which model decided, how long that took and any warning about it. The choices are the ones your computer offers; a refused choice says why and the pickers stay on what the session really runs with. Autonomy, approvals and verbosity are set on the computer only.
- **Picking a model:** wherever a model is chosen (a session's options, a new session, your defaults under **Settings**), the **Model** button opens a list of the models your computer offers, under a heading per provider. **Search models** filters it by model name, ID, provider or AI lab while you type and keeps the provider headings. A model two providers offer is listed under both, and each entry is a choice of its own. The current model is marked; tapping one selects it and closes the list. The **star** beside a model keeps it in a **Starred** group at the top; stars are the ones of your computer's model menu, and a model two providers offer is starred per provider. The latest version of each model family comes first; exact older versions are under **More models** at the end of their provider, and a search finds them too. Above the Claude Code models the list says which Claude Code version your computer runs and whether it is outdated. Updating it is done on the computer. A chat on a version your computer no longer offers keeps it, says it is not available, and a prompt is refused with the reason; no other model is used.
- **Archive, restore and delete:** the **Session actions** button (three dots) in a session's header and beside every row of the list. **Archive** takes the session out of the list without asking and the notice that follows offers **Undo**; an archived session opens read-only from **Archived** and has **Restore**. **Delete** always asks first, in a sheet that names the session, says what is lost and that it cannot be undone. Sessions attached to it, such as side chats, go with it, and when work is still running the sheet says so before anything is stopped. After archiving or deleting from inside a session you are back on the list. When your computer refuses, for example because the project's cleanup script failed, the app shows its reason and the session is kept ([details](docs/threat-model.md#deleting-from-a-phone)).
- **Ultracode:** a chat that runs a Claude Code agent model has an **Ultracode** switch in its options, for longer and more thorough work that uses more of your plan. No other model shows it.
- **Interrupted work:** a chat that a quit or restart of Moguri stopped says so above the composer and has **Continue**; the cross dismisses the reminder.
- **Usage limits:** a chat that a usage limit stopped shows when the limit resets and a **Continue automatically at reset** switch for that chat. **Continue all at reset**, there and above the session list, turns it on for every chat a limit stopped and says which ones cannot continue by themselves and why. When your computer keeps several accounts for that agent, the notice also lists the other accounts and models the chat could continue on now, each with the reason when it is not offered. Tapping one asks first and nothing is ever switched by itself, not by continue at reset either.
- **Review:** a session with a repository has a **Review** pane. It lists the review notes on the session's change, lets you write one by tapping a line number of the change, resolve or reopen a note, and send the picked notes to the agent as one prompt. **Review this change** (or the pull request) shows the reviewer's model, what would be sent and the estimated cost, and starts the review agent only after you confirm; a running review can be stopped. Editing or removing a note, notes from a pull request's review threads and the reviewer's model stay on the computer.
- **Reviewing a pull request without a chat:** open any session of the project, then **Code change**, **Open or link**, a pull request, and **Review with the agent**. It works for every open pull request of the project's repository, also a draft or one from a fork, whether or not a chat belongs to it. You see its state, the notes with their file and line, and the change. **Review this pull request** first shows the files, the work items used and skipped, the size, the model and the estimated cost, and calls no model until you confirm. Over 512 KiB of diff you pick the files. The notes can be resolved, reopened and sent to the chat that owns the pull request's branch or is linked to it; without one the app says why. A computer with an older Moguri shows that it needs an update instead.
- **External sessions:** with **External sessions** on in Moguri on your computer, an **External** tab lists the Claude Code sessions started outside Moguri, marked with the Claude logo. Open one to read its transcript as a normal chat, with its code change, files, tasks and usage in the same panes, allow or deny the tool call it asks permission for, answer its questions in the same form a Moguri chat has (both also shown in the Inbox), and send it a message: a working session reads it after its current step, an idle one wakes up when Moguri can wake it (the message box says so), and an ended one continues in the background. A message it hasn't read yet can be taken back. A background session can also be stopped. The bell in the session's header turns notifications on for that session: when it needs you, finishes or fails. They are off by default; the switch for all sessions is in Settings on the computer. Installing Moguri's hook in Claude Code and taking a session over into a Moguri chat are done on the computer.
- **Attachments:** the photo button (the phone's camera or gallery) and the file button attach PNG, JPEG and WebP pictures, PDF, DOCX and XLSX documents and text files, and pasting more than 50 lines attaches them as a file. Each one shows its name, size or progress, and a button to remove or cancel it. Limits: 8 MiB per picture or document, 128 KiB per text file, 16 attachments and 12 MiB per message, no video. A large camera photo is made smaller first, and the app says so. Sending waits until every attachment is ready. Inside the Android app this needs a version with a file picker ([details](docs/android-shell.md#filechooser)).
- **Queue:** copy, edit, move and delete queued prompts, and add or remove their attachments. The phone queues through the session's shared draft, so it replaces a prompt left unsent on the computer ([why](docs/gateway-contract.md#queueing-through-the-draft)).
- **Answer** structured questions (single or batched) and **allow or deny** one tool call.
- **Terminal:** open the session's own terminal at the phone's width, see the command in it while you type, and read what it prints. The session's folder is shortened to its name; **Full paths** shows it whole. Plain output; full-screen programs need the computer. Off until you turn on **Phone terminals** on the computer.
- **Agent commands:** the commands the agent ran in the session, with each one's output, read-only.
- **Session panes:** Code change (local changes, pull requests with files, reviews, checks, commits, tour, merge and the other desktop buttons), Files, Plan, Work item, Side chat and Insights. Git and GitHub changes show the same review and confirmations as on the computer. The browser pane stays on the computer ([why](docs/threat-model.md#cannot)).
- **Notifications** when a session needs input, finished, failed or stopped. Off by default: turn on **Phone notifications** on the computer, then **Turn on notifications** under **Settings** on the phone. They show the session's name and the start of the response only if **Include session title and message preview in OS banners** is on there too. Browsers use Web Push (on iPhone, add Moguri to the Home Screen first); the Android app uses its own connection, and newer versions of it check every few minutes while the app is off screen (the switch says how often).
- **Several computers:** every computer has its own address, so its pairing and data stay apart. The header names the one you are looking at. In a browser, install the app once per computer; the Android app has a list, opened with **Switch computer** under **Settings**.
- **Offline:** when the computer sleeps, leaves the tailnet or answers too slowly, the app keeps its screens and the last data it read (marked with its day and time), says why, counts down to its next try with growing pauses in between, and tries at once when you return to it or the network comes back, and whenever you tap **Try again**. The last state is also saved on the phone, so your Inbox and chats are readable after a restart of the app; you cannot start or change anything until the computer answers. Unpairing removes it ([what is kept](docs/threat-model.md#credential-storage)).
- **Settings** (the gear in the header, also while offline), in this order:
  - **Computer:** its name, **Switch computer** in the Android app, and **Unpair**, which asks first.
  - **Notifications:** the switch described above.
  - **New sessions:** **Same as on your computer**, or **Custom** to keep your own model, effort, Env and budget for new sessions. The choice is stored on this phone only, for this computer and this pairing, and nothing is sent to the computer. A saved model the computer no longer offers is not used: new sessions then use the computer's default, and the app says so.
  - **Accounts:** the accounts your computer keeps per agent (Claude, Codex and the others), read-only: which one is selected, whether it is signed in, its own usage per limit, where those values come from and how old they are. Adding, signing in, selecting and refreshing an account are done on the computer.
  - **About:** versions of this app, its SDK and protocol, the Android app's version and build inside it, the computer's name, address and protocol, which Moguri app and SDK the computer runs, and **Copy details** for a bug report. When the two sides speak different protocol versions it says which one to update.
- **Icons:** common actions are icon buttons (back, settings, send, stop, attach, copy, edit, refresh, delete, move, close, turns, session actions, first prompt, latest message). Each keeps its name for screen readers and as a tooltip. Tabs show an icon next to their name, and decisions such as **Allow once**, **Deny**, **Confirm** and **Cancel** stay words.
- Dark and light themes follow the phone. Works one-handed with 44 px touch targets.

What a paired phone can and cannot do: [docs/threat-model.md](docs/threat-model.md).

## Setup

You need [Tailscale](https://tailscale.com) on the computer running Moguri and on the phone, both logged in to the same tailnet, with MagicDNS and HTTPS certificates on. The gateway listens on `127.0.0.1:47831` by default; Moguri never runs `tailscale serve` for you and never uses Funnel.

### Desktop app

1. Open **Settings → Integrations → Phone**.
2. Under **Allowed Tailscale logins**, add your login (for example `you@example.com`) and click **Add**.
3. Tick **Let paired phones reach Moguri**.
4. Under **Expose it on your tailnet**, copy the command and run it once in Terminal, for example `tailscale serve --bg --https=443 http://127.0.0.1:47831`.
5. Click **Pair a phone**. It shows a code that works once, for five minutes.
6. On the phone, open `https://<computer>.<tailnet>.ts.net` (`tailscale serve status` shows it), type the code, then Add to Home Screen.

**Paired phones** lists each device; **Unpair** revokes it at once.

### TUI

1. Allow your login and turn the gateway on: `/phone allow you@example.com`, then `/phone on`.
2. Run `/phone status` and run the `tailscale serve` command it shows once in a shell, for example `tailscale serve --bg --https=443 http://127.0.0.1:47831`.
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

The fake gateway (`scripts/fake-gateway/`) uses generated, fictional fixtures only. It implements [docs/gateway-contract.md](docs/gateway-contract.md). To see the app against a computer that stops answering, send the running fake gateway `SIGUSR2` (`kill -USR2 <pid>`, it prints its pid): requests and event streams hang until you send it again.

## Docs

- [Gateway contract](docs/gateway-contract.md): routes, auth, command scope, replay rules
- [Phase 0 spike and decision](docs/phase-0-spike.md): Tailscale Serve first, relay later; what is still unmeasured
- [Threat model](docs/threat-model.md)
- [Android shell bridge](docs/android-shell.md): what the client reads from `window.MoguriAndroid` and the user agent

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
