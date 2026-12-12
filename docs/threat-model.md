# What a paired phone can and cannot do

## Can

- See sessions, their conversation and Inbox items of the one profile it was paired with.
- Start a session in an existing project or a free chat, with the defaults set on your computer (once the gateway allows it, see the [command scope](gateway-contract.md#command-scope)).
- Send a prompt, steer the running turn, queue a prompt or send a queued one now.
- Edit the text of queued prompts, change their order or delete them (also once the gateway allows it).
- Stop running work.
- Answer structured questions and allow or deny one pending tool call.
- Mark Inbox items read.

Every action is recorded as yours, with the phone's device ID as provenance.

## Cannot

- Change settings, permissions, policy, allowed Envs, autonomy defaults, budgets or credentials.
- Choose the Env, model, autonomy, budget or worktree of a new session, or add a project.
- Save a lasting permission rule ("remember" on an approval is refused).
- Log in to providers, delete sessions or projects, or type into terminals.
- Reach another profile, or reach Moguri at all while your computer sleeps, is offline or has the gateway off. The app shows that state instead of queuing silently.

## Credential storage

The device token lives in the PWA's `localStorage` for this origin. Anyone who can unlock the phone and open the app can use it. Revoke a lost phone from Moguri on your computer; revocation closes its live connection at once. The service worker caches only the app shell, never API replies.

## Without any code: option A

You can already steer Moguri from a phone with Tailscale SSH (or Mosh) and a terminal app such as Moshi, Termius or Termux, running the `moguri` TUI. That needs no gateway, but gives a terminal rather than a phone UI and no notifications.
