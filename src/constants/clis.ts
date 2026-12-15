// Usage: Shared CLI definitions and derived UI filter helpers.

export const CLI_KEYS = ["claude", "codex", "gemini", "grok"] as const;

export type CliKey = (typeof CLI_KEYS)[number];

export type CliCapability = "gateway" | "provider" | "logs" | "usage" | "pricing";

export type CliCapabilities = Record<CliCapability, boolean>;

export type CliItem = {
  key: CliKey;
  name: string;
  desc: string;
  capabilities: CliCapabilities;
};

const GATEWAY_CAPABILITIES: CliCapabilities = {
  gateway: true,
  provider: true,
  logs: true,
  usage: true,
  pricing: true,
};

export const CLI_REGISTRY: readonly CliItem[] = [
  {
    key: "claude",
    name: "Claude",
    desc: "Claude CLI",
    capabilities: GATEWAY_CAPABILITIES,
  },
  {
    key: "codex",
    name: "Codex",
    desc: "OpenAI Codex CLI",
    capabilities: GATEWAY_CAPABILITIES,
  },
  {
    key: "gemini",
    name: "Gemini",
    desc: "Google Gemini CLI",
    capabilities: GATEWAY_CAPABILITIES,
  },
  {
    key: "grok",
    name: "Grok",
    desc: "xAI Grok CLI",
    capabilities: GATEWAY_CAPABILITIES,
  },
];

export const CLIS = CLI_REGISTRY;

export function clisWith(capability: CliCapability) {
  return CLI_REGISTRY.filter((cli) => cli.capabilities[capability]);
}

export function cliKeysWith(capability: CliCapability): CliKey[] {
  return clisWith(capability).map((cli) => cli.key);
}

export function createCliRecord<T>(factory: (cliKey: CliKey) => T): Record<CliKey, T> {
  return Object.fromEntries(CLI_KEYS.map((cliKey) => [cliKey, factory(cliKey)])) as Record<
    CliKey,
    T
  >;
}

export type CliFilterKey = "all" | CliKey;

export type CliFilterItem = {
  key: CliFilterKey;
  label: string;
};

export const CLI_FILTER_ITEMS: CliFilterItem[] = [
  { key: "all", label: "全部" },
  ...CLIS.map((cli) => ({ key: cli.key, label: cli.name })),
];

const CLI_SHORT_LABELS: Record<CliKey, string> = {
  claude: "Claude",
  codex: "Codex",
  gemini: "Gemini",
  grok: "Grok",
};

export const CLI_SHORT_ITEMS: Array<{ key: CliKey; label: string }> = CLIS.map((cli) => ({
  key: cli.key,
  label: CLI_SHORT_LABELS[cli.key],
}));

export const CLI_FILTER_SHORT_ITEMS: CliFilterItem[] = [
  { key: "all", label: "全部" },
  ...CLI_SHORT_ITEMS,
];

export function cliFilterItemsWith(capability: CliCapability): CliFilterItem[] {
  return [
    { key: "all", label: "全部" },
    ...clisWith(capability).map((cli) => ({ key: cli.key, label: cli.name })),
  ];
}

export function cliShortItemsWith(capability: CliCapability) {
  const allowed = new Set(cliKeysWith(capability));
  return CLI_SHORT_ITEMS.filter((item) => allowed.has(item.key));
}

export function isCliKey(value: unknown): value is CliKey {
  if (typeof value !== "string") return false;
  return CLIS.some((cli) => cli.key === value);
}

export function cliLongLabel(cliKey: string) {
  return CLIS.find((cli) => cli.key === cliKey)?.name ?? cliKey;
}

export function cliFromKeyOrDefault(cliKey: unknown) {
  if (typeof cliKey !== "string") return CLIS[0];
  return CLIS.find((cli) => cli.key === cliKey) ?? CLIS[0];
}

export function cliShortLabel(cliKey: string) {
  if (isCliKey(cliKey)) {
    return CLI_SHORT_LABELS[cliKey];
  }
  return cliKey;
}

const CLI_BADGE_BASE =
  "bg-surface-inset text-secondary-foreground border border-line-subtle";

const CLI_BADGE_HOVER = "group-hover:bg-surface-panel group-hover:border-line";

export function cliBadgeTone(cliKey: string) {
  if (isCliKey(cliKey)) return `${CLI_BADGE_BASE} ${CLI_BADGE_HOVER}`;
  return CLI_BADGE_BASE;
}

export function cliBadgeToneStatic(_cliKey: string) {
  return CLI_BADGE_BASE;
}
