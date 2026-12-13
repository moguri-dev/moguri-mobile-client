# What a paired phone can and cannot do

## Can

- See sessions, their conversation and Inbox items of the one profile it was paired with.
- Start a session in an existing project or a free chat, with the defaults set on your computer (once the gateway allows it, see the [command scope](gateway-contract.md#command-scope)).
- Send a prompt, steer the running turn, queue a prompt or send a queued one now.
- Edit the text of queued prompts, change their order or delete them (also once the gateway allows it).
- Stop running work.
- Answer structured questions and allow or deny one pending tool call.
- Mark Inbox items read.
- With **Phone terminals** on (off by default, set on your computer): open a terminal in a session's own folder, type into this profile's terminals, read their output and close them. This is a shell on your computer running as you, with no approval step, so turn it on only for phones you trust as much as your keyboard.
- With **Phone terminals** on: read the commands the agent ran in a session and their retained output. No other tool's arguments or output can be read.
- With **Phone notifications** on (off by default): be told that a session needs input, finished or failed.

Every action is recorded as yours, with the phone's device ID as provenance.

## Cannot

- Change settings, permissions, policy, allowed Envs, autonomy defaults, budgets or credentials.
- Choose the Env, model, autonomy, budget or worktree of a new session, or add a project.
- Save a lasting permission rule ("remember" on an approval is refused).
- Log in to providers or delete sessions or projects.
- Open a terminal in any other folder, run a project script, or use a terminal at all while **Phone terminals** is off.
- Reach another profile, or reach Moguri at all while your computer sleeps, is offline or has the gateway off. The app shows that state instead of queuing silently.

## Credential storage

The device token lives in the PWA's `localStorage` for this origin. Anyone who can unlock the phone and open the app can use it. Revoke a lost phone from Moguri on your computer; revocation closes its live connection at once. The service worker caches only the app shell, never API replies.

## Without any code: option A

You can already steer Moguri from a phone with Tailscale SSH (or Mosh) and a terminal app such as Moshi, Termius or Termux, running the `moguri` TUI. That needs no gateway, but gives a terminal rather than a phone UI and no notifications.

## Notifications

A notification is metadata only: its kind (needs input, finished, failed), the session ID and a time. Titles, prompts, paths and output never leave your computer in one; the app shows a fixed sentence and opens the session when tapped.

- **Browsers (Web Push):** the gateway sends an encrypted message to your browser vendor's push service (Apple, Google, Mozilla). That service learns that your computer notified this browser and when, not why.
- **Android app:** no push service is involved. The app holds a metadata-only connection to your gateway over your tailnet while notifications are on, and shows an ongoing "connected" notice as Android requires. It keeps the device token in app-private storage for that connection, and the page hands it the current token and protocol version each time it opens.
