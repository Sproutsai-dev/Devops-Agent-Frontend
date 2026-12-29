/** The shapes of the backend answers that the pages show. The backend code (Devops-Agent-Backend/engine/lib) owns them. */

export type AgentName = "orchestrator" | "research" | "build" | "review" | "person";

/** One line of the agent team's work, in order. */

export type TeamLine = {
  at: number;
  round: number;
  agent: AgentName;
  kind: "assign" | "report" | "change" | "approve" | "revise" | "reject" | "stop" | "fail";
  text: string;
  /** An assignment: who works next, and on what. */
  to?: "research" | "build" | "review";
  tasks?: string[];
  /** A research report: the question it answers. */
  question?: string;
  confidence?: number;
  reads?: { what: string; ok: boolean }[];
  concerns?: string[];
  /** The build agent's change, exactly as it would run. */
  step?: string;
};

export type AwsMatrixRow = { call: string; access: string; count: number; where: Record<string, number>; denied_regions: string[]; errors: Record<string, string> };

export type AwsStatus = {
  connected: boolean;
  error?: string;
  account?: string;
  identity?: string;
  root?: boolean;
  region?: string;
  source?: string;
  regions?: string[];
  region_error?: string;
  matrix?: AwsMatrixRow[];
  cost?: { status: string; total?: number; unit?: string; days?: number; code?: string; top?: { service: string; amount: number }[] };
  scan_seconds?: number;
};

export type AwsItem = { name?: string; id?: string; state?: string; type?: string; region: string; [key: string]: unknown };

export type AwsInventory = {
  connected: boolean;
  error?: string;
  scanned_at?: string;
  regions?: string[];
  instances?: AwsItem[];
  buckets?: string[];
  bucket_regions?: Record<string, string>;
  zone_list?: AwsItem[];
  ses_list?: AwsItem[];
  other?: Record<string, AwsItem[]>;
  denied?: string[];
  matrix?: AwsMatrixRow[];
};

export type LearningDay = { day: string; questions: number; good: number; bad: number; unjudged: number; asked_back: number; choices: number; fallbacks: number; accuracy: number | null };

export type LearningStats = {
  days: number;
  questions: number;
  good: number;
  bad: number;
  accuracy: number | null;
  accuracy_last_7_days: number | null;
  accuracy_previous_7_days: number | null;
  signals: Record<string, number>;
  daily: LearningDay[];
};

export type PromptTemplate = {
  id: string;
  title: string;
  prompt: string;
  agent: "release" | "operations";
  enabled: boolean;
  adminOnly: boolean;
};

export type LlmMode = "hosted" | "api_key";

export type LlmSettings = {
  mode: LlmMode;
  /** Optional Key Vault names when env is empty. Hosted mode never sends a token. */
  hostedBaseUrlSecret: string;
  hostedModelSecret: string;
  apiBaseUrl: string;
  apiKeySet: boolean;
};
