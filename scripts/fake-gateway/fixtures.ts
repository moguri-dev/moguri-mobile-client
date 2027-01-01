import { defaultProjectConfiguration, PROTOCOL_VERSION, type Attention, type ModelInfo, type ModelProvider, type PublicMessage, type Session, type Snapshot, type UserQuestion } from "@moguri-dev/sdk";

/** Generated, fictional data only. Every value here is invented for development and tests. */
export const FIXTURE_PROFILE = "fixture-profile";
const at = (minutes: number) => new Date(Date.UTC(2026, 0, 2, 9, minutes)).toISOString();

export function session(id: string, title: string, change: Partial<Session> = {}): Session {
  return {
    id, projectId: "project-sample", workspaceId: null, title, titleSource: "user", revision: 1, status: "idle",
    draft: { revision: 0, text: "", attachments: [] }, queue: [], queueRevision: 0, messages: [], usage: [], processes: [],
    turnId: null, pendingApproval: null, pendingQuestionId: null, lastError: null, localFinishing: false,
    createdAt: at(0), updatedAt: at(0), mode: "agent", pendingMode: null, kind: "agent", pinned: false, unread: false,
    groupId: null, archivedAt: null, prUrl: null, workItemId: null, browserUrl: null,
    parentSessionId: null, createdParentSessionId: null, repositories: null, taskPlan: null, prAssociations: [],
    controls: { env: "Local", modelId: "fixture-model", autonomy: "Manual", budget: null },
    ...change,
  } as unknown as Session;
}

/** A long generated chat: each turn is a numbered prompt and a reply of several paragraphs, tall enough that a few turns fill a phone screen. */
export function longChat(turns: number): PublicMessage[] {
  return Array.from({ length: turns }, (_, index) => index + 1).flatMap((turn): PublicMessage[] => [
    { id: `long-prompt-${turn}`, turnId: `turn-long-${turn}`, role: "user", text: `Generated prompt ${turn}: what grows in sample bed ${turn}?`, timestamp: at(10 + 2 * turn) },
    { id: `long-reply-${turn}`, turnId: `turn-long-${turn}`, role: "assistant", timestamp: at(11 + 2 * turn),
      text: Array.from({ length: 6 }, (_, line) => `Generated reply ${turn}, paragraph ${line + 1}: sample bed ${turn} has room for another row of invented plants.`).join("\n\n") },
  ]);
}

const models = (): ModelInfo[] => [
  { id: "fixture-model", name: "Fixture Model", contextWindow: 200_000, imageInput: false, thinkingLevels: ["low", "medium", "high"], providerId: "fixture-cloud", source: "hosted" },
  { id: "fixture-small", name: "Fixture Small", contextWindow: 32_000, imageInput: false, providerId: "fixture-cloud", source: "hosted" },
  // Offered on this computer only, so a session that runs in the sandbox cannot select it.
  { id: "fixture-local", name: "Fixture Local Only", contextWindow: 400_000, supportedContextWindows: [400_000, 200_000, 64_000], imageInput: true, thinkingLevels: ["high", "xhigh"], environments: ["Local"], providerId: "fixture-desk", source: "local" },
  // The same model as the cloud's, offered by a second provider under its own ID.
  { id: "fixture-desk-small", name: "Fixture Small", contextWindow: 32_000, imageInput: false, environments: ["Local"], providerId: "fixture-desk", source: "local" },
  { id: "kupo", name: "Kupo", contextWindow: 200_000, imageInput: false, synthetic: true },
];
const provider = (id: string, name: string, source: ModelProvider["source"], scope: ModelProvider["scope"]): ModelProvider => ({ id, name, source, scope, status: "connected", diagnostic: null, enabled: true, endpointId: null });
/** The providers the fake computer is signed in to. The phone reads only their names, for the headings of its model picker. */
const providers = (): ModelProvider[] => [provider("fixture-cloud", "Fixture Cloud", "hosted", "hosted"), provider("fixture-desk", "Fixture Desk", "local", "local")];
/** The folder the service runs an Ask Moguri chat in. `isAskMoguriSession` recognizes the session by it. */
export const REFERENCE_ROOT = "/Users/sample/Library/Application Support/moguri/moguri-reference/0.36.0";
/** What the fake computer says it runs. Generated, like everything here. */
export const FIXTURE_HOST_VERSIONS = { sdk: "0.36.0", app: "0.36.0" };

export function fixtureSnapshot(): Snapshot {
  const garden = defaultProjectConfiguration("project-garden");
  const sessions = [
    session("session-question", "Rename the sample widget", {
      status: "waiting_input", turnId: "turn-q", pendingQuestionId: "question-1",
      messages: [
        { id: "m1", turnId: "turn-q", role: "user", text: "Rename SampleWidget to DemoWidget everywhere.", timestamp: at(1) },
        { id: "m2", turnId: "turn-q", role: "assistant", text: "I found two candidates. Which name should the file use?", timestamp: at(2) },
      ],
    }),
    session("session-approval", "Run the fixture test suite", {
      status: "running", turnId: "turn-a",
      pendingApproval: { id: "approval-1", stepId: "step-1", policyRevision: 1, call: { id: "call-1", name: "shell", arguments: { command: "npm test -- fixtures" } } },
      messages: [{ id: "m3", turnId: "turn-a", role: "user", text: "Run the tests.", timestamp: at(3) }],
    }),
    session("session-running", "Draft release notes", {
      status: "running", turnId: "turn-r", taskPlan: { title: "Release notes", turnId: "turn-r", steps: [{ text: "Collect the changes", status: "done" }, { text: "Write the notes", status: "in_progress" }] } as unknown as NonNullable<Session["taskPlan"]>,
      queue: [{ id: "queued-1", text: "Also mention the new icon.", attachments: [], delivery: "queue" }],
      messages: [{ id: "m4", turnId: "turn-r", role: "user", text: "Draft notes for the sample release.", timestamp: at(4) }],
    }),
    session("session-done", "Tidy the demo README", { status: "completed", completedAt: at(5), prUrl: "https://github.com/sample-owner/sample-project/pull/12",
      controls: { env: "Local", modelId: "fixture-model", autonomy: "Manual", budget: { kind: "unlimited" }, modelOptions: { thinkingEffort: "high" } },
      messages: [
        { id: "m5a", turnId: "turn-d", role: "assistant", text: "Let me check the **README**.", timestamp: at(5), toolCalls: [{ id: "call-d1", name: "bash", arguments: { command: "wc -l README.md" } }] },
        { id: "call-d1", turnId: "turn-d", role: "tool", text: "42 README.md", timestamp: at(5), outcome: "completed", toolCalls: [{ id: "call-d1", name: "bash", arguments: { command: "wc -l README.md" } }] },
        { id: "m5b", turnId: "turn-d", role: "assistant", text: "", timestamp: at(5), toolCalls: [{ id: "call-d2", name: "bash", arguments: { command: "npm run lint" } }] },
        { id: "call-d2", turnId: "turn-d", role: "tool", text: "No problems found.", timestamp: at(5), outcome: "completed", toolCalls: [{ id: "call-d2", name: "bash", arguments: { command: "npm run lint" } }] },
        { id: "m5", turnId: "turn-d", role: "assistant", timestamp: at(6), text: [
          "## Done", "", "The README is tidier. See [the sample guide](https://example.com/guide), https://example.com/plain and [the file](README.md).", "",
          "- Shorter intro", "- Working `npm` commands", "", "| Section | Lines |", "| --- | --- |", "| Setup | 12 |", "", "```sh", "npm run demo", "```", "", "<b>raw</b> ![logo](https://example.com/logo.png)",
        ].join("\n") },
      ] }),
  ];
  const questions: UserQuestion[] = [{
    id: "question-1", sessionId: "session-question", projectId: "project-sample", workspaceId: null, turnId: "turn-q", stepId: "s", callId: "c",
    modelId: "fixture-model", sourceEventId: null, revision: 1, createdAt: at(2), status: "open", answer: null, diagnostic: null,
    question: "Which file name should DemoWidget use?", choices: ["demo-widget.ts", "DemoWidget.ts"], allowFreeform: true,
  }];
  const attention: Attention[] = [
    { id: "attention-q", sessionId: "session-question", projectId: "project-sample", kind: "question", reason: "question", source: "state", messageId: null, acknowledged: false, active: true, createdAt: at(2) },
    { id: "attention-a", sessionId: "session-approval", projectId: "project-sample", kind: "question", reason: "approval", source: "state", messageId: null, acknowledged: false, active: true, createdAt: at(3) },
  ];
  return {
    protocolVersion: PROTOCOL_VERSION, seq: 10, profileId: FIXTURE_PROFILE,
    projects: [{ id: "project-sample", name: "sample-project", path: "/Users/sample/workspace/sample-project" }, { id: "project-garden", name: "garden-notes", path: "/Users/sample/workspace/garden-notes" }],
    sessions, questions, attention, provider: { status: "connected", models: models(), login: null, diagnostic: null, catalogue: { providers: providers(), models: [] } }, policy: { revision: 1, allowedEnvs: ["Local", "Sandbox"] },
    capabilities: [{ env: "Local", ready: true, reason: "" }, { env: "Sandbox", ready: true, reason: "" }, { env: "Remote", ready: false, reason: "No remote host is set up." }], githubOperations: [], sessionTelemetry: {},
    // The garden project has its own default model; everything else starts with the computer's.
    projectConfigurations: [{ ...garden, revision: 1, values: { ...garden.values, defaults: { modelId: "fixture-small" } } }], lastModelSelection: null,
    settings: { revision: 1, permissionRevision: 1, values: { notifications: { inApp: true }, kupo: { workflow: "auto" }, startup: { global: { modelId: "fixture-model", modelOptions: { thinkingEffort: "medium" } }, profile: {} } }, defaults: {} },
    routings: [], issues: [{ id: "card-1", projectId: "project-sample", number: 3, title: "Rename the widget", body: "Keep the old export.", archived: false }], managedWorkspaces: [], changeSets: [], terminals: [], jobs: [],
    oneChat: { sessionId: null, tasks: [], overlaps: [] }, ideas: [],
  } as unknown as Snapshot;
}
