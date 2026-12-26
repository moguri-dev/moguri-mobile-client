# What a paired phone can and cannot do

## Can

- See sessions, their conversation and Inbox items of the one profile it was paired with.
- Start a session in an existing project or a free chat, with the defaults set on your computer or with its own model, effort, context window, Kupo routing, Env and budget (see the [command scope](gateway-contract.md#command-scope)).
- Change those same options of an existing session while it is not working. Only models your computer offers, only Envs its policy allows, and a budget counted from estimates. A phone can lower or remove a session's own budget; the budgets set on your computer still apply.
- Start **Ask Moguri**, the chat that answers from the Moguri docs and code bundled with your computer's Moguri. It runs on Local and reads those files on your computer.
- Attach pictures, PDF, DOCX and XLSX documents, text files and long pasted text to a prompt, in the composer and on a queued prompt. See [Attachments](#attachments).
- Send a prompt, steer the running turn, queue a prompt or send a queued one now.
- Edit the text and attachments of queued prompts, change their order or delete them.
- Stop running work.
- Answer structured questions and allow or deny one pending tool call.
- Mark Inbox items read.
- With **Phone terminals** on (off by default, set on your computer): open a terminal in a session's own folder, type into this profile's terminals, read their output and close them. This is a shell on your computer running as you, with no approval step, so turn it on only for phones you trust as much as your keyboard.
- With **Phone terminals** on: read the commands the agent ran in a session and their retained output. No other tool's arguments or output can be read.
- Read a session's panes: its uncommitted changes, the files of its own folder, the plan, its work item and what it used. Denied folders and protected files stay hidden, as on the computer.
- Read the issues and pull requests of the session project's own repository through your computer's GitHub account, and change them with the same review and confirmations as on the computer: create, edit, label, assign, request reviewers, comment on a line, mark as draft or ready, merge, revert, delete a merged branch, watch CI. A new branch can be created or renamed and pushed to the project's own remote, never by force.
- Ask the session's agent to address a review, fix conflicts, fix CI or write a read-only tour; start a side chat; start a session from an issue or pull request; link a work item or pull request.
- With **Phone notifications** on (off by default): be told that a session needs input, finished, failed or stopped.

Every action is recorded as yours, with the phone's device ID as provenance.

## Cannot

- Change settings, permissions, policy, allowed Envs, the defaults for new chats, the budgets set on your computer or credentials.
- Choose the model that decides how Kupo routes. The app shows which one it is, and says to change it on your computer.
- Choose or change a session's autonomy, automatic approvals or verbosity. The app shows no control for them and the gateway refuses a command that would change one.
- Make a model it picked the default for new chats on your computer, pick a model your computer does not offer or an Env its policy does not allow, choose a worktree, or add a project.
- Attach anything by naming it: no file path, folder, other session or GitHub address on your computer. Videos cannot be attached from a phone.
- Save a lasting permission rule ("remember" on an approval is refused).
- Approve creating a new GitHub repository. The phone can only deny it.
- Log in to providers or delete sessions or projects.
- Open a terminal in any other folder, run a project script, or use a terminal at all while **Phone terminals** is off.
- Commit, stage, rebase, tag, force push or change a remote; publish releases; change repository settings; read CI logs or any repository other than the session project's own.
- Edit files or the plan, change Kanban cards, or turn pull request automation on or off.
- Export or import Moguri's settings file, or read settings beyond what the session list needs.
- See the browser pane. That page lives in the desktop window, can be signed in to your accounts, and has no picture or input stream a phone could use safely.
- Reach another profile, or reach Moguri at all while your computer sleeps, is offline or has the gateway off. The app shows that state instead of queuing silently.

## Attachments

- **They leave the phone.** A file you attach is sent over your tailnet to your computer. Moguri holds it in memory until the prompt is sent, and then it is part of the session like an attachment made on the computer, which includes going to the model provider of that session. Removing an attachment before sending takes it out of the prompt; the copy your computer already received stays in the service's memory until the service drops it.
- **Nothing is kept on the phone.** The app keeps no copy of a file: not in `localStorage`, IndexedDB or the service worker's cache. It reads the file once to encode it and shows no preview, so it creates no object URL that would have to be revoked. Reloading the page forgets what was being read; what your computer had already accepted is still in the draft.
- **File names are your content.** They are shown on screen and sent with the file. The app never writes a file name or file content to the browser console or into a URL; a refused file is logged by its error code only.
- **Checked twice.** The phone refuses what the gateway would refuse (type, size, count) before it reads or sends the file, and the gateway checks again. A photo larger than 2 million pixels is made smaller on the phone first; the app says so next to it.
- **A document is parsed on your computer.** PDF, DOCX and XLSX files are read by Moguri's own parser there, as when you attach one on the computer. Attach only documents you would open on that computer.

## Open: slash commands typed on a phone

The command scope above limits what the app can send as a command. It does not yet limit what a prompt can do when its text is a slash command: the gateway refuses `/yolo`, `/autonomy`, `/approve` and every form of `/kupo` that changes a setting, and every other slash command typed as a prompt runs with the service's full authority. Closing that is an open item in `moguri-dev/moguri-sdk`. This app offers no slash-command menu or completion, but it does not stop you from typing one. Until the gateway scopes them, treat a paired phone as able to do through slash commands what you can do with them at the computer.

## Credential storage

The device token lives in the PWA's `localStorage` for this origin. Anyone who can unlock the phone and open the app can use it. Revoke a lost phone from Moguri on your computer; revocation closes its live connection at once. The service worker caches only the app shell, never API replies.

The defaults you save for new sessions under **Settings** are kept there too: a model, effort, context window, Kupo routing, Env and budget, and nothing of a session. They stay on the phone, the computer's settings never change, the computer still checks every choice when a session starts, and unpairing removes them.

Where you stopped reading a chat is kept in the PWA's `sessionStorage` for this origin, for at most 50 sessions of this computer and this pairing: the session's ID, the IDs of the turn at the top of the screen and of the last message, and a distance in pixels. No text of the chat is in it, nothing of it is sent to the computer, and it is gone when the app is closed.

## Several computers

Each computer's Moguri has its own HTTPS origin on your tailnet, so the browser keeps its credential, cache, service worker and notifications apart from every other one. In a browser, install one app per computer. The Android app keeps a list of computers: each has its own pairing, token and notification connection, and a page learns only the name you gave its own computer. Unpairing or revoking one leaves the others as they are.

## Without any code: option A

You can already steer Moguri from a phone with Tailscale SSH (or Mosh) and a terminal app such as Moshi, Termius or Termux, running the `moguri` TUI. That needs no gateway, but gives a terminal rather than a phone UI and no notifications.

## Notifications

A notification says what happened (needs input, finished, failed, stopped), which session and when. It also carries the session's name and the start of the response only while **Include session title and message preview in OS banners** is on in Moguri's notification settings (off by default). Without it the phone shows a fixed sentence. Prompts and tool output are never added.

- **Browsers (Web Push):** the gateway sends an encrypted message to your browser vendor's push service (Apple, Google, Mozilla). That service learns that your computer notified this browser and when, not why: the name and the preview are inside the encrypted part, and only your browser has the key. It keeps an undelivered message for at most a day.
- **Android app:** no push service is involved. The app holds its own notification connection to your gateway over your tailnet while notifications are on, and shows an ongoing "connected" notice as Android requires. Newer versions hold that connection only while the app is open, show no ongoing notice, and otherwise connect for a short check every few minutes (the page says how often under the notification switch). It keeps the device token in app-private storage for that connection, shows only a fixed sentence on a locked screen that hides sensitive content, and the page hands it the current token and protocol version each time it opens.
