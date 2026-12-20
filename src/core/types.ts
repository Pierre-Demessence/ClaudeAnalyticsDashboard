// Keys are in lint-sorted order; each doc comment starts a sorting partition,
// so a documented key must sort first among the keys that follow it.

/**
 * Something in a transcript besides a usage record: a rate-limit hit, a server
 * overload or a conversation compaction. Never holds message text.
 */
export interface ApiEvent {
  /** Transcript entry `uuid`; unique per event. */
  key: string;
  kind: 'compaction' | 'limit' | 'overload';
  /** `quotaLimits.rateLimitType` of a limit hit (`five_hour`, …); absent when the entry has none. */
  limitType?: string;
  /** ISO end of the limited window, on a limit hit that reports it. */
  resetsAt?: string;
  sessionId?: string;
  /** ISO timestamp. */
  ts: string;
}

/**
 * Why a tool call failed: the user said no, a rule or hook stopped it, the command exited with
 * an error, the call itself was wrong, something it needed does not exist, or it ran out of time.
 */
export type ErrorKind = 'blocked' | 'failed' | 'invalid' | 'missing' | 'other' | 'rejected' | 'timeout';

/**
 * What a shell command does, by the program it runs: git, tests, lint and type checks, builds,
 * installs, web requests, system and process tools, reading or changing files, running a program.
 */
export type CommandKind = 'build' | 'check' | 'edit' | 'git' | 'install' | 'other' | 'read' | 'run' | 'system' | 'test' | 'web';

/** What the results of one tool's calls sent back into the context. Sizes only. */
export interface ToolContext {
  /** Text length of the results, in characters. */
  chars: number;
  images: number;
  results: number;
}

/** One deduplicated assistant message, as stored by the collector. No content. */
export interface UsageRecord {
  /** The subagent's id, which names its transcript; present only on a subagent's message, and not on one imported before it was kept whose transcript is gone. */
  agentId?: string;
  /** The subagent's type (`Explore`, `general-purpose`, …); present only on a subagent's message, and not when its metadata file was missing. */
  agentType?: string;
  /** Present only on a main-thread call of a turn Claude Code started (a task notification, a peer message), not one the user typed. */
  auto?: true;
  cacheRead: number;
  cacheWrite1h: number;
  cacheWrite5m: number;
  /** The kind of each shell command (Bash and PowerShell calls) of this message, counted per kind. Counts only; absent when it ran none, or when the call was read before they were kept (`hasQualityFields`). */
  commands?: Partial<Record<CommandKind, number>>;
  /** Size of the results of this message's tool calls, by tool name. Absent until a result is read. */
  context?: Record<string, ToolContext>;
  /** Raw working directory; its drive letter's case can vary within a session. */
  cwd?: string;
  /** `low`…`max`; absent on subagent messages. */
  effort?: string;
  /** Claude Code client: `cli`, `claude-vscode`, … */
  entrypoint?: string;
  /** Failed tool calls of this message by tool name and kind. Counts only; absent when none failed or the call was read before they were kept (`hasQualityFields`). */
  errors?: Record<string, Partial<Record<ErrorKind, number>>>;
  /** The scan format the call was read with (`hasQualityFields` tells what it covers); absent on a call read before it was kept. */
  format?: number;
  gitBranch?: string;
  input: number;
  /** Present only when the user interrupted this call: the last main-thread call of its turn when the interruption was written. Absent on a call read before it was kept (`hasQualityFields`). */
  interrupted?: true;
  /** Lines the message's Edit calls added to a file and its Write calls added or created. Counts only; absent when none, or when the call was read before they were kept (`hasQualityFields`). */
  linesAdded?: number;
  /** `message.id|requestId`; unique per API response. */
  key: string;
  /** Lines the message's Edit and Write calls removed, by their patches. Counts only; absent when none, or when the call was read before they were kept (`hasQualityFields`). */
  linesRemoved?: number;
  model: string;
  output: number;
  /** Transcript folder name under `~/.claude/projects`. */
  project: string;
  /** The turn the call belongs to: the id of the line that started it. A subagent's call carries the main thread's turn. Absent before a first turn or on a call read before it was kept. */
  promptId?: string;
  sessionId?: string;
  /** Present only on a subagent's message. */
  sidechain?: true;
  /** The skill or slash command (`/commit`) this main-conversation message ran under. */
  skill?: string;
  /** Present only when the request ran in fast mode. */
  speed?: 'fast';
  /** Output tokens spent thinking, part of `output`. */
  thinking?: number;
  /** Characters of the tool-call input by tool name (the input itself is never kept). Absent on a message imported before they were sized. */
  toolInput?: Record<string, number>;
  /** Tool calls by tool name; `{}` for a reply without any. Absent on a message imported before they were kept. */
  tools?: Record<string, number>;
  /** ISO timestamp. */
  ts: string;
  /** Claude Code version that wrote the message. */
  version?: string;
}

/** Where a conversation's title comes from: `claude --name` or `/rename`, Claude Code's summary, or the first prompt. */
export type TitleSource = 'ai' | 'custom' | 'prompt';

/** What is kept per conversation, in `sessions.json`, keyed by session id. */
export interface SessionInfo {
  /** Absent on a title stored before the sources were kept: those were all `ai`. */
  source?: TitleSource;
  /** A custom title beats an AI one, which beats the first prompt; the latest custom or AI title wins. */
  title: string;
}

export type Plan = 'pro' | 'max5' | 'max20';

/** A weekly cap on one model, inside the weekly limit (Settings > Usage shows Fable's). */
export interface ModelCap {
  /** The cap's size as a % of the weekly limit; its share of the week is `percent × allowance / 100`. */
  allowance?: number;
  /** The model's display name. */
  model: string;
  /** % of the cap used, 0–100, as claude.ai shows it. */
  percent: number;
}

/** One reading of the plan limits, from the endpoint or typed in by hand. */
export interface Snapshot {
  /** Claude Code's share of the weekly usage, 0–100. */
  claudeCodeShare?: number;
  /** 5-hour utilization, 0–100: one decimal on an endpoint reading, whole on an older or manual one. */
  fiveHour?: number;
  fiveHourResetsAt?: string;
  /** The weekly caps on single models, from an endpoint reading that lists them; never an empty list. */
  modelCaps?: ModelCap[];
  rateLimitTier?: string;
  source: 'endpoint' | 'manual';
  subscriptionType?: string;
  /** ISO timestamp of the reading. */
  ts: string;
  /** Weekly utilization, 0–100: one decimal on an endpoint reading, whole on an older or manual one. */
  weekly: number;
  /** ISO, rounded to the minute (as is `fiveHourResetsAt`). */
  weeklyResetsAt: string;
}

export interface PlanPeriod {
  /** ISO start; the period runs until the next entry. */
  from: string;
  plan: Plan;
  source: 'detected' | 'manual';
}

export type EndpointError = 'no-token' | 'expired' | 'bad-shape' | 'network' | `http-${number}`;

export interface Settings {
  endpointEnabled: boolean;
  /** 5-hour % from which a past window counts as having hit the limit. */
  limitThreshold: number;
  planHistory: PlanPeriod[];
  throttleMinutes: number;
  /** Asks npm once a day whether a newer release is out; on unless the user turns it off. */
  updateCheck: boolean;
  /** Weekly % from which a past week counts as having hit the limit. */
  weekLimitThreshold: number;
}

/**
 * How the server was installed, which decides what it offers on an update: `docker` is the
 * published image, `npm` a global npm install, `clone` a working copy and `other` any other layout.
 */
export type Install = 'clone' | 'docker' | 'npm' | 'other';

/** The answer of `GET /api/version`: `latest` is set only when the check is on and npm has a newer release. */
export interface VersionAnswer {
  install: Install;
  latest?: string;
  version: string;
}

/** What the last collector run did. */
export interface Status {
  claudeCodeVersion?: string;
  endpointResult?: 'ok' | EndpointError;
  lastEndpointAttemptAt?: string;
  /** Message of the last run's unexpected failure, cleared by a successful run. */
  lastError?: string;
  lastRunAt?: string;
  malformedLines?: number;
  messages?: number;
  /** ISO. When the paid subscription started; it is billed on the same day each month. */
  subscriptionStartedAt?: string;
}
