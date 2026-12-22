/** The desktop's Ask Moguri wording, so the chat reads the same on both. */
export const ASK_MOGURI_INTRO = "Ask about features, setup or a problem. Moguri answers from its bundled docs and code.";

export interface AskMoguriStarter { label: string; prompt: string }
/**
 * The desktop's starters that make sense from a phone. Each one only fills the composer; the user edits and sends it. The desktop's bug
 * report and app tour are left out: the phone has no card that opens a drafted report on GitHub, and the tour describes the desktop's layout.
 */
export const ASK_MOGURI_STARTERS: readonly { title: string; starters: readonly AskMoguriStarter[] }[] = [
  { title: "Fix a problem", starters: [
    { label: "Find out what's wrong", prompt: "Something isn't working as I expect in Moguri. Check the diagnostics, ask me what I see, then find the cause in the docs and code and tell me how to fix it." },
  ] },
  { title: "Improve my setup", starters: [
    { label: "Review my setup", prompt: "Check the setup section of the diagnostics and tell me what I haven't set up yet that would help me, such as guidance, memory, skills, budgets or automations. Explain each change and where I make it." },
    { label: "Speed up my workflow", prompt: "Which Moguri features (held prompts, automations, saved filters, shortcuts, side chats) would save me the most time day to day? Give me concrete steps to set them up." },
    { label: "Tighten safety", prompt: "Explain how Moguri's permissions, allowed environments and budget caps work, and suggest a safer setup that still lets agents get work done." },
    { label: "Pick models", prompt: "Explain how fixed models and kupo routing differ, and suggest which routing preference to use for coding, review and quick questions." },
  ] },
  { title: "Learn Moguri", starters: [
    { label: "Env choices", prompt: "When should I use Local, Sandbox or Remote host for a session? Explain the actual isolation boundary of each." },
    { label: "Worktrees and PRs", prompt: "How does Moguri manage worktrees, branches and pull requests for a session, and what needs my explicit approval?" },
  ] },
];
