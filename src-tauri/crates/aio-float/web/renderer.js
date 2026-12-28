// Shared pure formatting, telemetry mapping, bucket aggregation, and safe DOM helpers
// for AIO Float (dashboard, popover, and settings). Zero external deps, CSP-safe.

export const SCOPE_ORDER = ['codex', 'claude', 'gemini', 'grok', 'all'];
export const VIEW_MODE_ORDER = ['stack', 'side', 'providers', 'requests'];
export const SURFACE_ORDER = ['dark', 'light', 'hud'];

export const SCOPE_LABELS = {
  codex: 'Codex',
  claude: 'Claude',
  gemini: 'Gemini',
  grok: 'Grok',
  all: '全部',
};

export const VIEW_MODE_LABELS = {
  stack: '上下双卡',
  side: '左右双卡',
  providers: '仅供应商',
  requests: '仅请求',
};

export const SURFACE_LABELS = {
  dark: '深色磨砂',
  light: '浅色磨砂',
  hud: '透明穿透',
};

export const POLICY_SOURCE_LABELS = {
  global: '全局规则',
  provider: '供应商规则',
  provider_cross: '跨供应商规则',
};

const SPEND_WINDOW_LABELS = {
  '5h': '5h',
  daily: '日',
  weekly: '周',
  monthly: '月',
  total: '总',
};

export function spendWindowLabel(raw) {
  const key = String(raw || '').trim().toLowerCase();
  return SPEND_WINDOW_LABELS[key] || (raw ? String(raw) : '限');
}

function formatAccountBalance(amount, unit) {
  const num = Number(amount);
  if (!Number.isFinite(num)) return null;
  const u = String(unit || '').trim();
  const upper = u.toUpperCase();
  if (upper === 'USD' || u === '$') return `$${num.toFixed(num >= 100 ? 0 : 1)}`;
  if (upper === 'CNY' || u === '¥' || u === '￥') return `¥${num.toFixed(num >= 100 ? 0 : 1)}`;
  return u ? `${num.toFixed(num >= 100 ? 0 : 1)} ${u}` : `${num.toFixed(num >= 100 ? 0 : 1)}`;
}

export const DEFAULT_FIELDS = {
  headConcurrency: true,
  headCli: true,
  headCost: true,
  headTokens: true,
  capCli: true,
  capStrip: true,
  capSpeed: true,
  capCost: true,
  provStrip: true,
  provDual: true,
  provIqBadge: true,
  provMeter: true,
  provBalance: true,
  provOauth: true,
  provCircuit: true,
  provRank: false,
  reqRewrite: true,
  reqCompaction: true,
  reqRoute: true,
  reqSpeed: true,
  reqCost: true,
  reqFolder: false,
  reqTokens: false,
};

export const DEFAULT_HOTKEYS = {
  toggleVisible: null,
  toggleClickThrough: null,
  toggleCapsule: null,
  toggleLock: null,
};

export const HOTKEY_ACTIONS = [
  { key: 'toggleVisible', label: '显示 / 隐藏悬浮窗' },
  { key: 'toggleClickThrough', label: '切换鼠标穿透' },
  { key: 'toggleCapsule', label: '切换胶囊 / 展开' },
  { key: 'toggleLock', label: '锁定 / 解锁窗口' },
];

export const DEFAULT_CONFIG = {
  ip: '127.0.0.1',
  port: 13799,
  fontSize: 12,
  background: '#12161e',
  surface: 'dark',
  opacity: 0.76,
  alwaysOnTop: true,
  clickThrough: false,
  locked: false,
  capsule: false,
  viewMode: 'stack',
  reversed: false,
  sideRatio: 0.52,
  scope: 'codex',
  bucketCount: 36,
  providerCount: 4,
  stripRatioPct: 52,
  pinAbnormal: false,
  requestCount: 5,
  fields: { ...DEFAULT_FIELDS },
  hotkeys: { ...DEFAULT_HOTKEYS },
};

const VALID_EFFORTS = new Set([
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'ultra',
]);

const VALID_POLICY_SOURCES = new Set(['global', 'provider', 'provider_cross']);

const AVAILABILITY_SEVERITY = {
  no_data: 0,
  healthy: 1,
  degraded: 2,
  unhealthy: 3,
};

const IQ_AGGREGATE_SEVERITY = {
  no_data: 0,
  pass: 1,
  transport_error: 2,
  judge_error: 3,
  review: 4,
  truncated: 5,
  degraded: 6,
  fail: 7,
};

export const AVAILABILITY_META = {
  healthy: { label: '高可用', cls: 'av-ok', tone: 'var(--s-ok)' },
  degraded: { label: '可用性降级', cls: 'av-deg', tone: 'var(--s-warn)' },
  unhealthy: { label: '低可用', cls: 'av-bad', tone: 'var(--s-err)' },
  no_data: { label: '无数据', cls: 'av-nil', tone: 'var(--s-muted)' },
};

export const IQ_VERDICT_META = {
  pass: {
    label: '健康',
    shortLabel: '智',
    cls: 'iq-pass',
    cfCls: 'iq-pass-cf',
    pillCls: 'pass',
    tone: 'var(--s-ok)',
  },
  degraded: {
    label: '疑似降智',
    shortLabel: '疑似降智',
    cls: 'iq-deg',
    cfCls: 'iq-deg-cf',
    pillCls: 'deg',
    tone: 'var(--s-iq-deg)',
  },
  fail: {
    label: '确认降智',
    shortLabel: '降智',
    cls: 'iq-fail',
    cfCls: 'iq-fail-cf',
    pillCls: 'fail',
    tone: 'var(--s-iq-fail)',
  },
  truncated: {
    label: '输出截断',
    shortLabel: '截断',
    cls: 'iq-trunc',
    cfCls: 'iq-trunc-cf',
    pillCls: 'warn',
    tone: 'var(--s-warn)',
  },
  review: {
    label: '待复核',
    shortLabel: '待复核',
    cls: 'iq-rev',
    cfCls: 'iq-rev-cf',
    pillCls: 'info',
    tone: 'var(--s-info)',
  },
  judge_error: {
    label: '裁判异常',
    shortLabel: '裁判异常',
    cls: 'iq-judge',
    cfCls: 'iq-judge',
    pillCls: 'muted',
    tone: 'var(--s-muted)',
  },
  transport_error: {
    label: '传输异常',
    shortLabel: '传输异常',
    cls: 'iq-nil',
    cfCls: 'iq-nil',
    pillCls: 'muted',
    tone: 'var(--s-muted)',
  },
  no_data: {
    label: '无数据',
    shortLabel: '',
    cls: 'iq-nil',
    cfCls: 'iq-nil',
    pillCls: 'muted',
    tone: 'var(--s-muted)',
  },
};

export const IQ_JUDGE_MODE_LABELS = {
  visual: '视觉评判',
  source: '代码评判',
  source_fallback: '降级代码',
  none: '',
};

export const IQ_FINGERPRINT_DECISION_LABELS = {
  scored: '已评分',
  partial: '部分有效',
  unscorable: '采样不足',
  not_model: '特征不符',
  error: '检测失败',
};

export const REQUEST_TIMING_PHASE_META = {
  prepare: { label: '准备', color: 'var(--wf-prepare)' },
  failover: { label: '重试与切换', color: 'var(--wf-failover)' },
  connect: { label: '建连等待', color: 'var(--wf-connect)' },
  upload: { label: '请求体上传', color: 'var(--wf-upload)' },
  headers: { label: '上游等待响应头', color: 'var(--wf-headers)' },
  uploadAndHeaders: { label: '上传与等待响应头', color: 'var(--wf-headers)' },
  firstByte: { label: '等待首包', color: 'var(--wf-first-byte)' },
  firstOutput: { label: '等待真首字', color: 'var(--wf-first-output)' },
  decode: { label: '流式吐字', color: 'var(--wf-decode)' },
  finish: { label: '收尾', color: 'var(--wf-finish)' },
};

export const LIVE_PHASE_STEPS = [
  { id: 'preparing', label: '准备', color: 'var(--wf-prepare)' },
  { id: 'uploading', label: '上传', color: 'var(--wf-upload)' },
  { id: 'waiting_first_byte', label: '等首字', color: 'var(--wf-first-byte)' },
  { id: 'streaming', label: '吐字', color: 'var(--wf-decode)' },
];

export const ELIGIBILITY_META = {
  ready: { label: '可用', tone: 'var(--s-ok)', abnormal: false },
  half_open: { label: '半开', tone: 'var(--s-warn)', abnormal: true },
  circuit_open: { label: '熔断', tone: 'var(--s-err)', abnormal: true },
  cooldown: { label: '冷却', tone: 'var(--s-warn)', abnormal: true },
  spend_limited: { label: '限额', tone: 'var(--s-warn)', abnormal: true },
  oauth_limited: { label: '超额', tone: 'var(--s-warn)', abnormal: true },
  provider_disabled: { label: '停用', tone: 'var(--s-faint)', abnormal: false },
  route_disabled: { label: '未启用', tone: 'var(--s-faint)', abnormal: false },
  not_in_route: { label: '未路由', tone: 'var(--s-faint)', abnormal: false },
  gateway_stopped: { label: '停机', tone: 'var(--s-faint)', abnormal: false },
  unknown: { label: '未知', tone: 'var(--s-muted)', abnormal: false },
};

const COMPACTION_MODE_LABELS = {
  local: '压缩·本地',
  remote: '压缩·远程',
};

const COMPACTION_DETAIL_LABELS = {
  local: '本地压缩',
  remote: '远程压缩',
};

const IQ_PHASE_LABELS = {
  queued: '排队',
  preparing: '准备',
  running: '测',
  generating: '测',
  testing: '测',
  capturing: '采图',
  judging: '评',
  scoring: '评',
  finalizing: '收尾',
};

const CLOCK_FMT = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

// ── Safe DOM helpers (never use innerHTML with dynamic data) ──

export function el(tag, attrs = null, children = null) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value == null || value === false) continue;
      if (key === 'class') {
        node.className = value;
      } else if (key === 'text') {
        node.textContent = String(value);
      } else if (key === 'style' && typeof value === 'object') {
        for (const [sk, sv] of Object.entries(value)) {
          if (sv == null) continue;
          if (sk.startsWith('--')) node.style.setProperty(sk, String(sv));
          else node.style[sk] = String(sv);
        }
      } else if (key.startsWith('data-')) {
        node.setAttribute(key, String(value));
      } else if (value === true) {
        node.setAttribute(key, '');
      } else {
        node.setAttribute(key, String(value));
      }
    }
  }
  if (children != null) {
    const list = Array.isArray(children) ? children : [children];
    for (const child of list) {
      if (child == null || child === false) continue;
      if (typeof child === 'string' || typeof child === 'number') {
        node.appendChild(document.createTextNode(String(child)));
      } else {
        node.appendChild(child);
      }
    }
  }
  return node;
}

export function setText(node, value) {
  const str = value == null ? '' : String(value);
  if (node && node.textContent !== str) node.textContent = str;
}

export function setClass(node, className) {
  if (node && node.className !== className) node.className = className;
}

export function setStyleProp(node, prop, value) {
  if (!node) return;
  const str = value == null ? '' : String(value);
  if (prop.startsWith('--')) {
    if (node.style.getPropertyValue(prop) !== str) node.style.setProperty(prop, str);
  } else if (node.style[prop] !== str) {
    node.style[prop] = str;
  }
}

export function clearNode(node) {
  while (node && node.firstChild) node.removeChild(node.firstChild);
}

// ── Config normalization ──

export function normalizeConfig(raw) {
  const merged = {
    ...DEFAULT_CONFIG,
    ...(raw && typeof raw === 'object' ? raw : {}),
  };
  merged.fontSize = clampNumber(merged.fontSize, 8, 32, DEFAULT_CONFIG.fontSize);
  merged.opacity = clampNumber(merged.opacity, 0, 1, DEFAULT_CONFIG.opacity);
  merged.sideRatio = clampNumber(merged.sideRatio, 0.3, 0.7, DEFAULT_CONFIG.sideRatio);
  merged.providerCount = Math.round(clampNumber(merged.providerCount, 1, 20, DEFAULT_CONFIG.providerCount));
  merged.stripRatioPct = Math.round(clampNumber(merged.stripRatioPct, 30, 62, DEFAULT_CONFIG.stripRatioPct));
  merged.requestCount = Math.round(clampNumber(merged.requestCount, 1, 50, DEFAULT_CONFIG.requestCount));
  merged.bucketCount = merged.bucketCount === 12 ? 12 : 36;
  merged.surface = SURFACE_ORDER.includes(merged.surface) ? merged.surface : 'dark';
  merged.viewMode = VIEW_MODE_ORDER.includes(merged.viewMode) ? merged.viewMode : 'stack';
  merged.scope = SCOPE_ORDER.includes(merged.scope) ? merged.scope : 'codex';
  merged.capsule = Boolean(merged.capsule);
  merged.reversed = Boolean(merged.reversed);
  merged.pinAbnormal = Boolean(merged.pinAbnormal);
  merged.locked = Boolean(merged.locked);
  merged.alwaysOnTop = merged.alwaysOnTop !== false;
  merged.clickThrough = Boolean(merged.clickThrough);
  merged.fields = {
    ...DEFAULT_FIELDS,
    ...(raw && raw.fields && typeof raw.fields === 'object' ? raw.fields : {}),
  };
  const rawHotkeys = raw && raw.hotkeys && typeof raw.hotkeys === 'object' ? raw.hotkeys : {};
  merged.hotkeys = {};
  for (const { key } of HOTKEY_ACTIONS) {
    const val = typeof rawHotkeys[key] === 'string' ? rawHotkeys[key].trim() : '';
    merged.hotkeys[key] = val || null;
  }
  return merged;
}

const KEY_CODE_TO_TOKEN = {
  Space: 'Space',
  Tab: 'Tab',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  Insert: 'Insert',
  Delete: 'Delete',
  Minus: 'Minus',
  Equal: 'Equal',
  BracketLeft: 'BracketLeft',
  BracketRight: 'BracketRight',
  Backslash: 'Backslash',
  Semicolon: 'Semicolon',
  Quote: 'Quote',
  Comma: 'Comma',
  Period: 'Period',
  Slash: 'Slash',
  Backquote: 'Backquote',
};

const MODIFIER_CODES = new Set([
  'ControlLeft', 'ControlRight',
  'AltLeft', 'AltRight',
  'ShiftLeft', 'ShiftRight',
  'MetaLeft', 'MetaRight',
]);

const DISPLAY_TOKEN_MAP = {
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backquote: '`',
};

export function formatShortcutDisplay(combo, isMac = false) {
  if (!combo || typeof combo !== 'string') return '未设置';
  const parts = combo.split('+').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return '未设置';
  const mapped = parts.map((p) => {
    if (p === 'Ctrl') return isMac ? '⌃' : 'Ctrl';
    if (p === 'Alt') return isMac ? '⌥' : 'Alt';
    if (p === 'Shift') return isMac ? '⇧' : 'Shift';
    if (p === 'Super') return isMac ? '⌘' : 'Win';
    return DISPLAY_TOKEN_MAP[p] || p;
  });
  return isMac ? mapped.join(' ') : mapped.join(' + ');
}

export function keyboardEventToShortcut(event) {
  const code = String(event?.code || '');
  if (!code || MODIFIER_CODES.has(code)) return { ignore: true };

  let token = null;
  if (/^Key([A-Z])$/.test(code)) token = code.slice(3);
  else if (/^Digit([0-9])$/.test(code)) token = code.slice(5);
  else if (/^F([1-9]|1[0-2])$/.test(code)) token = code;
  else if (KEY_CODE_TO_TOKEN[code]) token = KEY_CODE_TO_TOKEN[code];

  if (!token) return { ok: false, reason: `不支持的按键：${event.key || code}` };

  const isFn = /^F([1-9]|1[0-2])$/.test(token);
  const mods = [];
  if (event.ctrlKey) mods.push('Ctrl');
  if (event.altKey) mods.push('Alt');
  if (event.shiftKey) mods.push('Shift');
  if (event.metaKey) mods.push('Super');

  if (mods.length === 0 && !isFn) {
    return { ok: false, reason: '请至少搭配一个修饰键（Ctrl / Alt / Shift）' };
  }
  const combo = [...mods, token].join('+');
  if (combo === 'Alt+F4' || combo === 'Ctrl+Alt+Delete') {
    return { ok: false, reason: '系统保留快捷键不可占用' };
  }
  return { ok: true, combo };
}

export function effectiveSurface(config) {
  if (config?.clickThrough) return 'hud';
  const s = config?.surface;
  return SURFACE_ORDER.includes(s) ? s : 'dark';
}

export function surfaceClassName(surface) {
  if (surface === 'light') return 'surf-light';
  if (surface === 'hud') return 'surf-hud';
  return 'surf-dark';
}

export function clampNumber(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function cliLabel(cliKey) {
  const key = String(cliKey || '').trim().toLowerCase();
  return SCOPE_LABELS[key] || (key ? key : '未知');
}

export function scopeLabel(scope) {
  return cliLabel(scope);
}

// ── Formatting helpers (matches aio-tui/src/format.rs) ──

export function formatDuration(ms) {
  if (ms == null || !Number.isFinite(Number(ms))) return '—';
  const safe = Math.max(0, Math.round(Number(ms)));
  if (safe < 1000) return `${safe}ms`;
  if (safe < 60_000) return `${(safe / 1000).toFixed(1)}s`;
  const minutes = Math.floor(safe / 60_000);
  const seconds = Math.floor((safe % 60_000) / 1000);
  return `${minutes}m${String(seconds).padStart(2, '0')}s`;
}

export function formatTokens(value) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  const num = Math.max(0, Number(value));
  if (num >= 1_000_000_000) return formatCompact(num / 1_000_000_000, 'B');
  if (num >= 1_000_000) return formatCompact(num / 1_000_000, 'M');
  if (num >= 1_000) return formatCompact(num / 1_000, 'K');
  return String(Math.floor(num));
}

function formatCompact(value, suffix) {
  if (value >= 100) return `${value.toFixed(0)}${suffix}`;
  if (value >= 10) return `${value.toFixed(1)}${suffix}`;
  return `${value.toFixed(2)}${suffix}`;
}

export function formatCost(value) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  const num = Number(value);
  if (num >= 100) return `$${num.toFixed(2)}`;
  if (num >= 1) return `$${num.toFixed(3)}`;
  if (num >= 0.01) return `$${num.toFixed(3)}`;
  return `$${num.toFixed(6)}`;
}

export function formatCostShort(value) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  const num = Number(value);
  if (num >= 100) return `$${num.toFixed(2)}`;
  if (num >= 1) return `$${num.toFixed(2)}`;
  return `$${num.toFixed(3)}`;
}

export function formatUsdWindow(value) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  const num = Number(value);
  if (num >= 100) return `$${num.toFixed(0)}`;
  if (num >= 10) return `$${num.toFixed(1)}`;
  return `$${num.toFixed(2)}`;
}

export function formatRateShort(rate, approximate = false) {
  if (rate == null || !Number.isFinite(rate) || rate < 0) return null;
  const unit = approximate ? '≈t/s' : 't/s';
  if (rate >= 1000) return `${(rate / 1000).toFixed(1)}k${unit}`;
  if (rate >= 100) return `${Math.round(rate)}${unit}`;
  return `${rate.toFixed(1)}${unit}`;
}

export function formatRateSpaced(rate, approximate = false) {
  if (rate == null || !Number.isFinite(rate) || rate < 0) return '—';
  const unit = approximate ? ' ≈t/s' : ' t/s';
  if (rate >= 1000) return `${(rate / 1000).toFixed(1)}k${unit}`;
  return `${rate.toFixed(1)}${unit}`;
}

export function relativeTime(createdAtMs, nowMs = Date.now()) {
  if (!Number.isFinite(Number(createdAtMs))) return '—';
  const elapsed = Math.max(0, Math.round(nowMs - Number(createdAtMs)));
  if (elapsed < 60_000) return `${Math.max(1, Math.floor(elapsed / 1000))}s前`;
  if (elapsed < 3_600_000) return `${Math.floor(elapsed / 60_000)}m前`;
  if (elapsed < 86_400_000) return `${Math.floor(elapsed / 3_600_000)}h前`;
  return `${Math.floor(elapsed / 86_400_000)}d前`;
}

export function formatCountdownUnix(unixSecs, nowMs = Date.now()) {
  if (!Number.isFinite(Number(unixSecs)) || Number(unixSecs) <= 0) return null;
  const remainSec = Math.round(Number(unixSecs) - nowMs / 1000);
  if (remainSec <= 0) return null;
  if (remainSec < 60) return `${remainSec}s`;
  if (remainSec < 3600) return `${Math.ceil(remainSec / 60)}m`;
  if (remainSec < 86_400) {
    const h = Math.floor(remainSec / 3600);
    const m = Math.floor((remainSec % 3600) / 60);
    return m > 0 ? `${h}h${m}m` : `${h}h`;
  }
  const d = Math.floor(remainSec / 86_400);
  const h = Math.floor((remainSec % 86_400) / 3600);
  return h > 0 ? `${d}d${h}h` : `${d}d`;
}

export function formatUnixAge(unixSecs, nowMs = Date.now()) {
  if (!Number.isFinite(Number(unixSecs)) || Number(unixSecs) <= 0) return null;
  const elapsed = Math.max(0, Math.round(nowMs / 1000 - Number(unixSecs)));
  if (elapsed < 60) return `${elapsed}s前`;
  if (elapsed < 3600) return `${Math.floor(elapsed / 60)}分钟前`;
  if (elapsed < 86_400) return `${Math.floor(elapsed / 3600)}小时前`;
  return `${Math.floor(elapsed / 86_400)}天前`;
}

export function formatClockRange(startAtMs, endAtMs) {
  if (!Number.isFinite(Number(startAtMs)) || !Number.isFinite(Number(endAtMs))) return '—';
  try {
    return `${CLOCK_FMT.format(new Date(Number(startAtMs)))} - ${CLOCK_FMT.format(new Date(Number(endAtMs)))}`;
  } catch {
    return '—';
  }
}

// ── Request semantics (matches aio-tui/src/format.rs & contract) ──

function isValidConfiguredModelRoute(route) {
  if (!route || typeof route !== 'object') return false;
  if (typeof route.sourceModel !== 'string' || !route.sourceModel.trim()) return false;
  if (typeof route.effectiveModel !== 'string' || !route.effectiveModel.trim()) return false;
  if (!VALID_POLICY_SOURCES.has(route.policySource)) return false;
  if (route.reasoningEffortApplied && (!route.reasoningEffort || !String(route.reasoningEffort).trim())) {
    return false;
  }
  return true;
}

function modelWithEffort(model, effort) {
  const base = String(model || '').trim();
  if (!base) return '—';
  const normEffort = String(effort || '').trim().toLowerCase();
  if (!normEffort || !VALID_EFFORTS.has(normEffort)) return base;
  if (base.toLowerCase().endsWith(`-${normEffort}`)) return base;
  return `${base}-${normEffort}`;
}

export function getRequestModelInfo(request) {
  const isCodex = String(request?.cliKey || '').toLowerCase() === 'codex';
  const rawModel = request?.model ? String(request.model) : '—';
  const route = isValidConfiguredModelRoute(request?.configuredModelRoute)
    ? request.configuredModelRoute
    : null;

  if (!route) {
    const plain = isCodex ? modelWithEffort(rawModel, request?.requestedReasoningEffort) : rawModel;
    return {
      plain,
      display: plain,
      rewritten: false,
      source: plain,
      effective: plain,
      policyLabel: null,
    };
  }

  const requestedEffort = isCodex ? request.requestedReasoningEffort : null;
  const effectiveEffort = isCodex
    ? (route.reasoningEffortApplied ? route.reasoningEffort : requestedEffort)
    : null;

  const modelChanged = Boolean(route.modelApplied) && route.sourceModel !== route.effectiveModel;
  const effortChanged = Boolean(route.reasoningEffortApplied) && route.reasoningEffort !== requestedEffort;
  const policyLabel = POLICY_SOURCE_LABELS[route.policySource] || null;

  if (!modelChanged) {
    let display = rawModel;
    if (isCodex) {
      display = modelWithEffort(route.sourceModel, effectiveEffort);
    } else if (route.reasoningEffortApplied) {
      display = `${route.sourceModel}·${route.reasoningEffort}`;
    } else {
      display = route.sourceModel;
    }
    const sourcePlain = isCodex ? modelWithEffort(route.sourceModel, requestedEffort) : route.sourceModel;
    return {
      plain: sourcePlain,
      display,
      rewritten: effortChanged,
      source: sourcePlain,
      effective: display,
      policyLabel,
    };
  }

  const source = isCodex
    ? modelWithEffort(route.sourceModel, requestedEffort)
    : route.sourceModel;
  const effective = isCodex
    ? modelWithEffort(route.effectiveModel, effectiveEffort)
    : (route.reasoningEffortApplied ? `${route.effectiveModel}·${route.reasoningEffort}` : route.effectiveModel);

  return {
    plain: source,
    display: `${source} → ${effective}`,
    rewritten: true,
    source,
    effective,
    policyLabel,
  };
}

export function getCompactionInfo(request) {
  const marker = request?.contextCompaction;
  if (!marker || typeof marker !== 'object' || !marker.mode) return null;
  const mode = String(marker.mode).toLowerCase();
  const label = COMPACTION_MODE_LABELS[mode] || '压缩·未知';
  const modeText = COMPACTION_DETAIL_LABELS[mode] || '未知模式';
  const parts = [modeText];
  if (marker.trigger) parts.push(String(marker.trigger));
  if (marker.strategy) parts.push(String(marker.strategy));
  return {
    label,
    detail: parts.join(' · '),
    raw: marker,
  };
}

function normalizeHopAttempts(attempts) {
  const n = Number(attempts);
  if (!Number.isFinite(n)) return 1;
  return Math.min(9999, Math.max(1, Math.floor(n)));
}

export function getRoutePresentation(request) {
  const hops = Array.isArray(request?.route) ? request.route : [];
  if (hops.length === 0) {
    const attemptCount = Math.min(9999, Math.max(0, Number(request?.attemptCount) || 0));
    return {
      hasHopEvidence: false,
      skippedCount: 0,
      sentAttemptCount: attemptCount,
      retryCount: Math.min(9999, Math.max(0, Number(request?.retryCount) || 0)),
      providerSwitchCount: Math.min(9999, Math.max(0, Number(request?.providerSwitchCount) || 0)),
      hasSentAttempt: attemptCount > 0,
    };
  }
  let skippedCount = 0;
  let sentAttemptCount = 0;
  for (const hop of hops) {
    if (hop?.skipped) skippedCount += 1;
    else sentAttemptCount = Math.min(9999, sentAttemptCount + normalizeHopAttempts(hop?.attempts));
  }
  return {
    hasHopEvidence: true,
    skippedCount: Math.min(9999, skippedCount),
    sentAttemptCount,
    retryCount: Math.min(9999, Math.max(0, Number(request?.retryCount) || 0)),
    providerSwitchCount: Math.min(9999, Math.max(0, Number(request?.providerSwitchCount) || 0)),
    hasSentAttempt: sentAttemptCount > 0,
  };
}

export function getRouteSummaryCompact(request) {
  const route = getRoutePresentation(request);
  const tokens = [];
  if (route.providerSwitchCount > 0) tokens.push(`切${route.providerSwitchCount}`);
  if (route.skippedCount > 0) tokens.push(`跳过${route.skippedCount}`);
  if (route.retryCount > 0) tokens.push(`重试${route.retryCount}`);
  if (tokens.length > 0) return tokens.join(' ');
  if (route.hasSentAttempt) return '直连';
  return '未上游';
}

export function getRouteSummaryDetail(request) {
  const route = getRoutePresentation(request);
  const tokens = [];
  if (route.providerSwitchCount > 0) tokens.push(`切换${route.providerSwitchCount}`);
  if (route.skippedCount > 0) tokens.push(`跳过${route.skippedCount}`);
  if (route.retryCount > 0) tokens.push(`重试${route.retryCount}`);
  if (route.hasHopEvidence) {
    if (route.sentAttemptCount > 0 && (tokens.length > 0 || route.sentAttemptCount > 1)) {
      tokens.push(`请求${route.sentAttemptCount}`);
    }
    if (tokens.length === 0) return route.hasSentAttempt ? '直连' : '未上游';
    if (!route.hasSentAttempt) tokens.push('未发出上游请求');
    return tokens.join('/');
  }
  if (tokens.length > 0) return tokens.join('/');
  return route.hasSentAttempt ? '直连' : '未上游';
}

export function getHopOutcome(hop, isActiveRequest) {
  const attempts = normalizeHopAttempts(hop?.attempts);
  if (hop?.skipped) {
    return { text: hop.errorCode ? `已跳过 · ${hop.errorCode}` : '已跳过/未发送', tone: 'var(--s-muted)' };
  }
  if (hop?.ok) {
    const base = hop.status != null ? `${hop.status} 成功` : '成功';
    return { text: attempts > 1 ? `${base} · ${attempts}次` : base, tone: 'var(--s-ok)' };
  }
  if (isActiveRequest && hop?.status == null && !hop?.errorCode) {
    return { text: attempts > 1 ? `进行中 · ${attempts}次` : '进行中', tone: 'var(--s-ok)' };
  }
  const errParts = [];
  if (hop?.status != null) errParts.push(`${hop.status} 失败`);
  else errParts.push('失败');
  if (hop?.errorCode) errParts.push(String(hop.errorCode));
  if (attempts > 1) errParts.push(`${attempts}次`);
  return { text: errParts.join(' · '), tone: 'var(--s-err)' };
}

export function outputTokensPerSecond(request) {
  if (request?.state !== 'terminal') return null;
  if (request.finalUpstreamAttemptTimingVersion !== 1) return null;
  if (request.errorCode) return null;
  const status = Number(request.status);
  if (!Number.isFinite(status) || status < 200 || status >= 300) return null;
  const outTokens = Number(request.usage?.outputTokens);
  const durMs = Number(request.finalUpstreamAttemptDurationMs);
  if (!Number.isFinite(outTokens) || outTokens <= 0 || !Number.isFinite(durMs) || durMs <= 0) {
    return null;
  }
  const rate = outTokens / (durMs / 1000);
  return Number.isFinite(rate) ? rate : null;
}

export function estimatedOutputTokensPerSecond(request) {
  if (outputTokensPerSecond(request) != null) return null;
  if (request?.state !== 'terminal') return null;
  if (request.errorCode) return null;
  const status = Number(request.status);
  if (!Number.isFinite(status) || status < 200 || status >= 300) return null;
  const outTokens = Number(request.usage?.outputTokens);
  const durMs = Number(request.estimatedFinalUpstreamAttemptDurationMs);
  if (!Number.isFinite(outTokens) || outTokens <= 0 || !Number.isFinite(durMs) || durMs <= 0) {
    return null;
  }
  const rate = outTokens / (durMs / 1000);
  return Number.isFinite(rate) ? rate : null;
}

export function getRequestRateInfo(request) {
  const exact = outputTokensPerSecond(request);
  if (exact != null) return { rate: exact, approximate: false, short: formatRateShort(exact, false), spaced: formatRateSpaced(exact, false) };
  const est = estimatedOutputTokensPerSecond(request);
  if (est != null) return { rate: est, approximate: true, short: formatRateShort(est, true), spaced: formatRateSpaced(est, true) };
  return { rate: null, approximate: false, short: null, spaced: '—' };
}

export function getRequestTimingMs(request) {
  if (request?.state === 'active') return request.durationMs ?? null;
  return request?.ttfbMs ?? null;
}

export function getRequestStatus(request) {
  if (request?.state === 'active') {
    return { short: '进行中', detail: 'SSE 流式进行中', tone: 'var(--s-ok)', isOk: true, isActive: true };
  }
  if (request?.interrupted) {
    return { short: '499', detail: '499 已中断', tone: 'var(--s-warn)', isOk: false, isActive: false };
  }
  const route = getRoutePresentation(request);
  if (route.hasHopEvidence && route.skippedCount > 0 && !route.hasSentAttempt) {
    return { short: '跳过', detail: '已跳过（未发出上游请求）', tone: 'var(--s-warn)', isOk: false, isActive: false };
  }
  const status = request?.status != null ? Number(request.status) : null;
  if (status != null && status >= 200 && status < 300) {
    const suffix = request.hasFailover || route.providerSwitchCount > 0 ? '（故障转移成功）' : ' 成功';
    return { short: String(status), detail: `HTTP ${status}${suffix}`, tone: route.providerSwitchCount > 0 || route.retryCount > 0 ? 'var(--s-warn)' : 'var(--s-ok)', isOk: true, isActive: false };
  }
  if (status != null) {
    const code = request.errorCode ? ` · ${request.errorCode}` : '';
    return { short: String(status), detail: `HTTP ${status}${code}`, tone: 'var(--s-err)', isOk: false, isActive: false };
  }
  if (request?.errorCode) {
    return { short: 'ERR', detail: `失败 · ${request.errorCode}`, tone: 'var(--s-err)', isOk: false, isActive: false };
  }
  return { short: '—', detail: '状态未知', tone: 'var(--s-muted)', isOk: false, isActive: false };
}

export function getRequestCacheTokens(usage) {
  if (!usage) return null;
  const r = usage.cacheReadTokens;
  const c = usage.cacheCreationTokens;
  if (r == null && c == null) return null;
  return (Number(r) || 0) + (Number(c) || 0);
}

function safeNonNegativeInt(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function buildRequestTimingWaterfall(request) {
  const totalMs = safeNonNegativeInt(request?.durationMs);
  const ttfbMs = safeNonNegativeInt(request?.ttfbMs);
  const streamDurationMs = safeNonNegativeInt(request?.upstreamStreamDurationMs);
  const streamTimingVersion = Number(request?.upstreamStreamTimingVersion) || 0;
  const timing = request?.timing && typeof request.timing === 'object' ? request.timing : null;
  const uploadUnmeasured = Boolean(timing?.uploadUnmeasured);

  const within = (value, max = totalMs) => {
    const n = safeNonNegativeInt(value);
    if (n == null) return null;
    if (max != null && n > max) return null;
    return n;
  };

  const segments = [];
  const add = (id, start, end) => {
    if (start == null || end == null || end < start || within(end) == null) return;
    if (id === 'failover' && end === start) return;
    const prev = segments[segments.length - 1];
    if (prev && prev.startMs + prev.durationMs > start) return;
    const meta = REQUEST_TIMING_PHASE_META[id];
    segments.push({
      id,
      label: meta?.label || id,
      color: meta?.color || 'var(--s-muted)',
      startMs: start,
      durationMs: end - start,
    });
  };

  if (timing) {
    const prepareMs = within(timing.gatewayPrepareMs);
    const offset = within(timing.finalAttemptSendOffsetMs);
    const sendMs = offset != null && (prepareMs == null || offset >= prepareMs) ? offset : null;
    const attemptMax = totalMs != null && sendMs != null ? totalMs - sendMs : null;
    const connectMs = within(timing.connectWaitMs, attemptMax);
    const uploadMs = within(timing.uploadMs, attemptMax);
    const headersMs = within(timing.responseHeadersMs, attemptMax);
    const firstByteMs = within(ttfbMs, attemptMax);
    const firstOutputMs = within(timing.firstOutputMs, attemptMax);
    const decodeMs = streamTimingVersion === 1 ? within(streamDurationMs, attemptMax) : null;

    add('prepare', 0, prepareMs);
    add('failover', prepareMs, sendMs);
    if (sendMs != null) {
      const connectEnd = connectMs == null ? null : sendMs + connectMs;
      const headersEnd = headersMs == null ? null : sendMs + headersMs;
      const uploadEnd = connectEnd == null || uploadMs == null ? null : connectEnd + uploadMs;
      add('connect', sendMs, connectEnd);
      if (uploadUnmeasured && connectEnd != null && headersEnd != null && connectEnd <= headersEnd) {
        add('uploadAndHeaders', connectEnd, headersEnd);
      } else {
        if (headersEnd == null || uploadEnd == null || uploadEnd <= headersEnd) {
          add('upload', connectEnd, uploadEnd);
        }
        add('headers', uploadEnd, headersEnd);
      }
      const firstByte = firstByteMs == null || (headersMs != null && firstByteMs < headersMs)
        ? null
        : sendMs + firstByteMs;
      const firstOutput = firstOutputMs == null
        || (headersMs != null && firstOutputMs < headersMs)
        || (firstByteMs != null && firstOutputMs < firstByteMs)
        ? null
        : sendMs + firstOutputMs;
      add('firstByte', headersEnd, firstByte);
      add('firstOutput', firstByte, firstOutput);
      const decodeEnd = firstOutput == null || decodeMs == null ? null : within(firstOutput + decodeMs);
      add('decode', firstOutput, decodeEnd);
      add('finish', decodeEnd ?? firstOutput ?? firstByte ?? headersEnd, totalMs);
    }
  } else if (totalMs != null && totalMs > 0 && ttfbMs != null && ttfbMs <= totalMs) {
    // Graceful fallback against older AIO observers that don't yet emit detailed timing.
    add('firstByte', 0, ttfbMs);
    const decodeEnd = streamTimingVersion === 1 && streamDurationMs != null
      ? within(ttfbMs + streamDurationMs)
      : null;
    if (decodeEnd != null && decodeEnd > ttfbMs) {
      add('decode', ttfbMs, decodeEnd);
      add('finish', decodeEnd, totalMs);
    } else if (totalMs > ttfbMs) {
      add('decode', ttfbMs, totalMs);
    }
  }

  return {
    segments: segments.filter((s) => s.durationMs > 0),
    totalMs,
    uploadUnmeasured,
  };
}

// ── Provider & Dual Strip helpers ──

export function getLatestIqState(iq) {
  if (!iq || !Array.isArray(iq.buckets)) return null;
  if (iq.isQuarantined) return { verdict: 'fail', isQuarantined: true };
  for (let i = iq.buckets.length - 1; i >= 0; i -= 1) {
    const v = iq.buckets[i]?.effectiveVerdict;
    if (v && v !== 'no_data') {
      return { verdict: v, isQuarantined: false };
    }
  }
  if (iq.latestVerdict && iq.latestVerdict !== 'no_data') {
    return { verdict: iq.latestVerdict, isQuarantined: false };
  }
  return null;
}

export function isIqAbnormal(iq) {
  if (!iq) return false;
  if (iq.isQuarantined) return true;
  const latest = getLatestIqState(iq);
  if (!latest) return false;
  return latest.verdict === 'degraded' || latest.verdict === 'fail';
}

export function isProviderAbnormal(provider) {
  if (!provider) return false;
  const elig = ELIGIBILITY_META[provider.eligibility];
  if (elig?.abnormal) return true;
  const cs = String(provider.circuitState || '').toLowerCase();
  if (cs === 'open' || cs === 'half_open') return true;
  if (isIqAbnormal(provider.iq)) return true;
  return false;
}

export function orderAndSliceProviders(items, config) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const list = items.slice();
  if (config?.pinAbnormal) {
    list.sort((a, b) => {
      const abDiff = Number(isProviderAbnormal(b)) - Number(isProviderAbnormal(a));
      if (abDiff !== 0) return abDiff;
      const ra = Number.isFinite(Number(a.routeRank)) ? Number(a.routeRank) : 9999;
      const rb = Number.isFinite(Number(b.routeRank)) ? Number(b.routeRank) : 9999;
      return ra - rb;
    });
  }
  const limit = Math.max(1, Number(config?.providerCount) || 4);
  return list.slice(0, limit);
}

export function getProviderStateBadge(provider, nowMs = Date.now()) {
  if (provider?.iq?.isQuarantined) {
    return { text: '降智隔离', tone: 'var(--s-iq-fail)' };
  }
  const elig = provider?.eligibility || 'unknown';
  if (elig === 'cooldown') {
    const cd = formatCountdownUnix(provider.recoverAtUnix, nowMs);
    return { text: cd ? `冷${cd}` : '冷却中', tone: 'var(--s-warn)' };
  }
  if (elig === 'circuit_open') {
    const cd = formatCountdownUnix(provider.recoverAtUnix, nowMs);
    return { text: cd ? `熔${cd}` : '熔断', tone: 'var(--s-err)' };
  }
  if (elig === 'half_open') {
    return { text: '半开', tone: 'var(--s-warn)' };
  }
  const meta = ELIGIBILITY_META[elig] || ELIGIBILITY_META.unknown;
  return { text: meta.label, tone: meta.tone };
}

export function getProviderRouteDescription(provider, nowMs = Date.now()) {
  const parts = [];
  if (Number.isFinite(Number(provider?.routeRank)) && Number(provider.routeRank) > 0) {
    parts.push(`第 ${provider.routeRank} 位`);
  }
  if (provider?.iq?.isQuarantined) {
    const cd = formatCountdownUnix(provider.iq.quarantineExpiresAtUnix, nowMs);
    parts.push(cd ? `降智隔离中（剩余 ${cd}）` : '降智隔离中');
  } else if (provider?.eligibility === 'cooldown' || provider?.eligibility === 'circuit_open') {
    const cd = formatCountdownUnix(provider.recoverAtUnix, nowMs);
    const label = provider.eligibility === 'cooldown' ? '冷却中' : '熔断开启';
    parts.push(cd ? `${label}（剩余 ${cd}）` : label);
  } else if (!provider?.providerEnabled) {
    parts.push('全局停用');
  } else if (!provider?.routeEnabled) {
    parts.push('路由未启用');
  } else {
    parts.push('路由启用');
  }
  return parts.join(' · ') || '未知';
}

export function getProviderCircuitText(provider, nowMs = Date.now()) {
  const state = String(provider?.circuitState || 'closed').toLowerCase();
  const fc = Number(provider?.circuitFailureCount) || 0;
  const ft = Number(provider?.circuitFailureThreshold) || 0;
  const ratio = ft > 0 ? `${fc}/${ft}` : String(fc);
  if (provider?.iq?.isQuarantined) {
    const cd = formatCountdownUnix(provider.iq.quarantineExpiresAtUnix, nowMs);
    return {
      compact: cd ? `隔离 ${cd}` : '隔离',
      full: cd ? `降智隔离中（剩余 ${cd} 后复测）` : '降智隔离中',
      tone: 'var(--s-iq-fail)',
    };
  }
  if (state === 'open') {
    const cd = formatCountdownUnix(provider?.recoverAtUnix, nowMs);
    return {
      compact: `熔 ${ratio}`,
      full: cd ? `开启（失败 ${ratio} · ${cd} 后半开）` : `开启（失败 ${ratio}）`,
      tone: 'var(--s-err)',
    };
  }
  if (state === 'half_open') {
    return {
      compact: `半开 ${ratio}`,
      full: `半开观察（失败 ${ratio}）`,
      tone: 'var(--s-warn)',
    };
  }
  return {
    compact: fc > 0 || ft > 0 ? `熔 ${ratio}` : null,
    full: `关闭（失败 ${ratio}）`,
    tone: 'var(--s-ok)',
  };
}

export function getProviderActiveRunLabel(iq) {
  const run = iq?.activeRun;
  if (!run) return null;
  const phase = IQ_PHASE_LABELS[String(run.phase || '').toLowerCase()] || '测';
  const total = Number(run.stepTotal) || 0;
  const idx = Number(run.stepIndex) || 0;
  if (total > 0 && idx > 0) return `${phase} ${idx}/${total}`;
  return `${phase}中`;
}

export function getProviderIqBadge(provider) {
  const iq = provider?.iq;
  if (!iq) return null;
  const runLabel = getProviderActiveRunLabel(iq);
  if (runLabel) {
    return { text: runLabel, cls: 'busy', tone: 'var(--s-warn)', isRun: true };
  }
  const latest = getLatestIqState(iq);
  const verdict = iq.isQuarantined ? 'fail' : (iq.latestVerdict || latest?.verdict || null);
  if (!verdict || verdict === 'no_data') return null;
  const meta = IQ_VERDICT_META[verdict] || IQ_VERDICT_META.no_data;
  const score = iq.latestScore != null && Number.isFinite(Number(iq.latestScore))
    ? Math.round(Number(iq.latestScore))
    : null;
  let text = meta.shortLabel || meta.label;
  if (verdict === 'pass') text = score != null ? `智${score}` : '智';
  else if (verdict === 'fail') text = score != null ? `降智${score}` : '降智';
  else if (verdict === 'degraded') text = score != null ? `疑似${score}` : '疑似降智';
  return { text, cls: meta.pillCls, tone: meta.tone, isRun: false };
}

export function getProviderSpendRatio(provider) {
  const windows = Array.isArray(provider?.spendWindows) ? provider.spendWindows : [];
  let maxRatio = null;
  let primary = null;
  for (const w of windows) {
    const usage = Number(w?.usageUsd);
    const limit = Number(w?.limitUsd);
    if (Number.isFinite(usage) && Number.isFinite(limit) && limit > 0) {
      const r = Math.min(1, Math.max(0, usage / limit));
      if (maxRatio == null || r > maxRatio) {
        maxRatio = r;
        primary = w;
      }
    }
  }
  return { ratio: maxRatio, window: primary };
}

export function parseOauthPercent(text) {
  if (!text || typeof text !== 'string') return null;
  const m = text.match(/(\d+(?:\.\d+)?)\s*%/);
  if (!m) return null;
  const pct = Number(m[1]);
  if (!Number.isFinite(pct)) return null;
  return Math.min(1, Math.max(0, pct / 100));
}

export function getProviderMeter(provider) {
  if (provider?.iq?.isQuarantined) {
    return { ratio: 1, color: 'var(--s-iq-fail)' };
  }
  const spend = getProviderSpendRatio(provider);
  if (spend.ratio != null) {
    let color = 'var(--s-ok)';
    if (spend.ratio >= 0.9) color = 'var(--s-err)';
    else if (spend.ratio >= 0.7) color = 'var(--s-warn)';
    return { ratio: spend.ratio, color };
  }
  if (provider?.oauthQuota) {
    const pct = parseOauthPercent(provider.oauthQuota.fiveHourText) ?? parseOauthPercent(provider.oauthQuota.weeklyText);
    if (pct != null) {
      return { ratio: pct, color: pct <= 0.15 ? 'var(--s-warn)' : 'var(--s-info)' };
    }
  }
  return null;
}

export function buildProviderSubParts(provider, fields, nowMs = Date.now()) {
  const left = [];
  const right = [];
  if (fields?.provBalance) {
    const spend = getProviderSpendRatio(provider);
    if (spend.window) {
      left.push(`${spendWindowLabel(spend.window.window)} ${formatUsdWindow(spend.window.usageUsd)}/${formatUsdWindow(spend.window.limitUsd)}`);
    }
    const au = provider?.accountUsage;
    if (au && (au.state === 'available' || au.state === 'ok') && au.amount != null) {
      const formatted = formatAccountBalance(au.amount, au.unit);
      if (formatted) {
        const text = `余 ${formatted}`;
        if (left.length === 0) left.push(text);
        else right.push(text);
      }
    }
  }
  if (fields?.provOauth && provider?.oauthQuota) {
    const q = provider.oauthQuota;
    const oauthPieces = [];
    if (q.fiveHourText) oauthPieces.push(`5h ${q.fiveHourText}`);
    if (q.weeklyText) oauthPieces.push(`周 ${q.weeklyText}`);
    const joined = oauthPieces.length > 0 ? oauthPieces.join(' · ') : (q.shortLabel || '');
    if (joined) {
      if (left.length === 0) left.push(joined);
      else right.push(joined);
    }
  }
  if (fields?.provCircuit) {
    const c = getProviderCircuitText(provider, nowMs);
    if (c.compact) right.push(c.compact);
  }
  return {
    left: left.join(' · '),
    right: right.join(' · '),
  };
}

export function buildSpendSegments(provider) {
  const windows = Array.isArray(provider?.spendWindows) ? provider.spendWindows : [];
  const segs = [];
  for (const w of windows) {
    const label = spendWindowLabel(w?.window);
    if (w?.limitUsd != null && Number(w.limitUsd) > 0) {
      segs.push(`${label} ${formatUsdWindow(w.usageUsd)}/${formatUsdWindow(w.limitUsd)}`);
    } else if (w?.usageUsd != null && Number(w.usageUsd) > 0) {
      segs.push(`${label} ${formatUsdWindow(w.usageUsd)}`);
    }
  }
  const au = provider?.accountUsage;
  if (au && (au.state === 'available' || au.state === 'ok') && au.amount != null) {
    const formatted = formatAccountBalance(au.amount, au.unit);
    if (formatted) segs.push(`余额 ${formatted}`);
  } else if (au && au.state === 'loading') {
    segs.push('余额 获取中');
  }
  return segs.length > 0 ? segs : ['未配置 USD 限额'];
}

export function buildOauthSegments(provider, nowMs = Date.now()) {
  const q = provider?.oauthQuota;
  if (!q) return null;
  const segs = [];
  if (q.fiveHourText) {
    const cd = formatCountdownUnix(q.fiveHourResetAtUnix, nowMs);
    segs.push(cd ? `5h ${q.fiveHourText}（${cd}后重置）` : `5h ${q.fiveHourText}`);
  }
  if (q.weeklyText) {
    const cd = formatCountdownUnix(q.weeklyResetAtUnix, nowMs);
    segs.push(cd ? `周 ${q.weeklyText}（${cd}后重置）` : `周 ${q.weeklyText}`);
  }
  if (segs.length === 0 && q.shortLabel) segs.push(q.shortLabel);
  return segs.length > 0 ? segs : null;
}

export function formatProbeSummary(probeState, nowMs = Date.now()) {
  if (!probeState) return '未探活';
  if (probeState.probePending) return '探活中…';
  const age = probeState.probeAtMs ? `（${relativeTime(probeState.probeAtMs, nowMs)}）` : '';
  if (probeState.probeOk === true) {
    const lat = probeState.probeLatencyMs != null ? `${probeState.probeLatencyMs}ms` : 'OK';
    const st = probeState.probeStatus != null ? ` · ${probeState.probeStatus} OK` : '';
    return `${lat}${st}${age}`;
  }
  if (probeState.probeOk === false || probeState.probeError) {
    const st = probeState.probeStatus != null ? `${probeState.probeStatus} ` : '';
    return `${st}${probeState.probeError || '探活失败'}${age}`;
  }
  return '未探活';
}

export function getIqRunCases(iq, runId = null) {
  const runs = Array.isArray(iq?.runs) ? iq.runs : [];
  if (runs.length === 0) return null;
  if (runId != null) {
    return runs.find((run) => Number(run?.runId) === Number(runId)) || null;
  }
  if (iq?.latestRunId != null) {
    const latest = runs.find((run) => Number(run?.runId) === Number(iq.latestRunId));
    if (latest) return latest;
  }
  return runs[0];
}

export function formatClockPoint(timestampMs) {
  if (!Number.isFinite(Number(timestampMs))) return '';
  try {
    return CLOCK_FMT.format(new Date(Number(timestampMs)));
  } catch {
    return '';
  }
}

// ── Bucket normalization & 36→12 aggregation ──

function aggregateAvailabilitySlice(slice) {
  if (!slice.length) return { startAtMs: 0, endAtMs: 0, successCount: 0, failureCount: 0, state: 'no_data' };
  let successCount = 0;
  let failureCount = 0;
  let worst = 'no_data';
  for (const b of slice) {
    successCount += Number(b?.successCount) || 0;
    failureCount += Number(b?.failureCount) || 0;
    const st = b?.state || 'no_data';
    if ((AVAILABILITY_SEVERITY[st] || 0) > (AVAILABILITY_SEVERITY[worst] || 0)) worst = st;
  }
  return {
    startAtMs: slice[0].startAtMs,
    endAtMs: slice[slice.length - 1].endAtMs,
    successCount,
    failureCount,
    state: worst,
  };
}

function aggregateIqSlice(slice) {
  if (!slice.length) return null;
  let picked = slice[0];
  let bestScore = -1;
  let allCarryForward = true;
  let anyData = false;
  for (const b of slice) {
    const verdict = b?.effectiveVerdict || 'no_data';
    if (verdict !== 'no_data') {
      anyData = true;
      if (!b.isCarryForward) allCarryForward = false;
    }
    const sev = (IQ_AGGREGATE_SEVERITY[verdict] || 0) * 2 + (b?.isCarryForward ? 0 : 1);
    if (sev >= bestScore) {
      bestScore = sev;
      picked = b;
    }
  }
  return {
    startAtMs: slice[0].startAtMs,
    endAtMs: slice[slice.length - 1].endAtMs,
    effectiveVerdict: picked?.effectiveVerdict || 'no_data',
    isCarryForward: anyData ? allCarryForward : false,
    latestScore: picked?.latestScore ?? null,
    latestRunId: picked?.latestRunId ?? null,
  };
}

export function getDisplayBuckets(provider, targetCount = 36) {
  const avail = provider?.availability;
  const iq = provider?.iq;
  const rawAv = Array.isArray(avail?.buckets) ? avail.buckets : [];
  if (rawAv.length === 0) return { buckets: [], hasIq: false, hours: avail?.hours || 12 };

  const rawIq = iq && Array.isArray(iq.buckets) && iq.buckets.length === rawAv.length
    ? iq.buckets
    : null;
  const hasIq = Boolean(rawIq);

  let outAv = rawAv;
  let outIq = rawIq;

  if (targetCount === 12 && rawAv.length > 12) {
    const groupSize = rawAv.length / 12;
    outAv = [];
    outIq = rawIq ? [] : null;
    for (let i = 0; i < 12; i += 1) {
      const start = Math.floor(i * groupSize);
      const end = Math.max(start + 1, Math.floor((i + 1) * groupSize));
      outAv.push(aggregateAvailabilitySlice(rawAv.slice(start, end)));
      if (outIq && rawIq) outIq.push(aggregateIqSlice(rawIq.slice(start, end)));
    }
  }

  const buckets = outAv.map((av, idx) => ({
    idx,
    av,
    iq: outIq ? outIq[idx] : null,
  }));
  return { buckets, hasIq, hours: avail?.hours || 12 };
}

export function syncDualStrip(stripEl, buckets, options = {}) {
  const { showDual = true, hasIq = false, denseThreshold = 20, activeIdx = -1, interactive = false, providerId = null } = options;
  const useDual = Boolean(showDual && hasIq);
  const count = buckets.length || 1;
  setStyleProp(stripEl, '--b-count', String(count));
  setClass(stripEl, `dual-strip${count >= denseThreshold ? ' dense-36' : ''}`);

  // Keyed/length-matched in-place update to avoid destroying DOM nodes during hover.
  while (stripEl.children.length > buckets.length) {
    stripEl.removeChild(stripEl.lastChild);
  }
  while (stripEl.children.length < buckets.length) {
    const cell = document.createElement('span');
    cell.appendChild(document.createElement('i'));
    cell.appendChild(document.createElement('i'));
    stripEl.appendChild(cell);
  }

  for (let i = 0; i < buckets.length; i += 1) {
    const b = buckets[i];
    const cell = stripEl.children[i];
    const cellCls = `dual-cell${useDual ? '' : ' single-only'}${activeIdx === i ? ' active-cell' : ''}`;
    setClass(cell, cellCls);
    if (interactive && providerId != null) {
      if (cell.getAttribute('data-b-pid') !== String(providerId)) cell.setAttribute('data-b-pid', String(providerId));
      if (cell.getAttribute('data-b-idx') !== String(i)) cell.setAttribute('data-b-idx', String(i));
    } else {
      cell.removeAttribute('data-b-pid');
      cell.removeAttribute('data-b-idx');
    }
    const avMeta = AVAILABILITY_META[b.av?.state] || AVAILABILITY_META.no_data;
    setClass(cell.children[0], avMeta.cls);
    const iqNode = cell.children[1];
    if (useDual && b.iq) {
      const iqMeta = IQ_VERDICT_META[b.iq.effectiveVerdict] || IQ_VERDICT_META.no_data;
      setClass(iqNode, b.iq.isCarryForward ? iqMeta.cfCls : iqMeta.cls);
      iqNode.hidden = false;
    } else {
      iqNode.hidden = true;
    }
  }
}

export function getPrimaryCapsuleProvider(snapshot) {
  const items = snapshot?.providers?.available ? snapshot.providers.value?.items : null;
  if (!Array.isArray(items) || items.length === 0) return null;
  return items.find((p) => p.preferred) || items.find((p) => p.eligibility === 'ready') || items[0];
}

export function getHasAbnormalProvider(snapshot) {
  const items = snapshot?.providers?.available ? snapshot.providers.value?.items : null;
  if (!Array.isArray(items)) return false;
  return items.some((p) => isProviderAbnormal(p));
}

export function getCapsuleRate(snapshot) {
  const recent = snapshot?.recentRequests?.available ? snapshot.recentRequests.value : null;
  if (!Array.isArray(recent)) return null;
  for (const r of recent) {
    const info = getRequestRateInfo(r);
    if (info.short) return info.short;
  }
  return null;
}

// ── Realistic preview fixture for settings.html live mini-preview ──

function makeSampleBuckets(av12, iq12, count = 36) {
  const now = Date.now();
  const hours = 12;
  const stepMs = (hours * 3600_000) / count;
  const end = now - (now % 60_000);
  const startBase = end - hours * 3600_000;
  const avBuckets = [];
  const iqBuckets = [];
  let totalOk = 0;
  let totalFail = 0;
  for (let i = 0; i < count; i += 1) {
    const srcIdx = Math.min(11, Math.floor((i * 12) / count));
    const av = av12[srcIdx];
    const iq = iq12[srcIdx];
    const ok = av === 'no_data' ? 0 : av === 'healthy' ? 14 : av === 'degraded' ? 8 : 2;
    const fail = av === 'no_data' ? 0 : av === 'healthy' ? 0 : av === 'degraded' ? 2 : 5;
    totalOk += ok;
    totalFail += fail;
    const s = Math.round(startBase + i * stepMs);
    const e = Math.round(startBase + (i + 1) * stepMs);
    avBuckets.push({ startAtMs: s, endAtMs: e, successCount: ok, failureCount: fail, state: av });
    iqBuckets.push({
      startAtMs: s,
      endAtMs: e,
      effectiveVerdict: iq.replace('-cf', ''),
      isCarryForward: iq.endsWith('-cf'),
      latestScore: iq.startsWith('pass') ? 95 : iq.startsWith('degraded') ? 66 : iq.startsWith('fail') ? 42 : null,
      latestRunId: iq === 'no_data' ? null : 101,
    });
  }
  return {
    availability: { hours, bucketMinutes: Math.round((hours * 60) / count), successCount: totalOk, failureCount: totalFail, buckets: avBuckets },
    iq: {
      hours,
      bucketMinutes: Math.round((hours * 60) / count),
      activeIntervalMinutes: 20,
      isQuarantined: false,
      quarantineExpiresAtUnix: null,
      latestVerdict: iqBuckets[iqBuckets.length - 1].effectiveVerdict,
      latestScore: iqBuckets[iqBuckets.length - 1].latestScore,
      latestModel: 'gpt-5.4-high',
      latestRunId: 101,
      latestFinishedAtMs: now - 180_000,
      activeRun: null,
      buckets: iqBuckets,
      runs: [
        {
          runId: 101,
          finishedAtMs: now - 180_000,
          testedModel: 'gpt-5.4-high',
          cases: [
            { caseName: '糖果分配逻辑测试', verdict: 'pass', score: 100, judgeMode: 'none', reason: '规则校验通过' },
            { caseName: '鹈鹕骑自行车', verdict: 'pass', score: 92, judgeMode: 'visual', reason: '主体与车轮动画完整' },
          ],
        },
      ],
    },
  };
}

export function buildPreviewSnapshot(scope = 'codex', bucketCount = 36) {
  const b1 = makeSampleBuckets(
    ['healthy', 'healthy', 'healthy', 'healthy', 'healthy', 'degraded', 'healthy', 'healthy', 'healthy', 'healthy', 'healthy', 'healthy'],
    ['pass-cf', 'pass-cf', 'pass', 'pass-cf', 'pass-cf', 'pass', 'pass-cf', 'pass-cf', 'pass', 'pass-cf', 'pass-cf', 'pass'],
    bucketCount,
  );
  const b2 = makeSampleBuckets(
    ['healthy', 'healthy', 'healthy', 'healthy', 'healthy', 'healthy', 'healthy', 'healthy', 'healthy', 'healthy', 'healthy', 'healthy'],
    ['pass-cf', 'pass', 'pass-cf', 'pass-cf', 'pass-cf', 'pass', 'pass-cf', 'pass-cf', 'pass-cf', 'pass', 'pass-cf', 'pass-cf'],
    bucketCount,
  );
  const b3 = makeSampleBuckets(
    ['healthy', 'healthy', 'degraded', 'healthy', 'healthy', 'unhealthy', 'degraded', 'healthy', 'healthy', 'degraded', 'unhealthy', 'no_data'],
    ['pass', 'pass-cf', 'pass-cf', 'degraded', 'degraded-cf', 'degraded-cf', 'pass', 'pass-cf', 'degraded', 'degraded-cf', 'truncated', 'degraded-cf'],
    bucketCount,
  );
  const now = Date.now();
  return {
    protocolVersion: 1,
    generatedAtMs: now,
    scope,
    gateway: { running: true, port: 37123 },
    preferredProvider: { available: true, value: { cliKey: scope === 'all' ? 'codex' : scope, providerName: '主力中转', circuitState: 'closed' } },
    activeInferenceCount: 2,
    today: { available: true, value: { totalTokens: 4_200_000, costUsd: 1.84 } },
    activeRequests: {
      available: true,
      value: [
        {
          key: 'prev-a1',
          state: 'active',
          cliKey: scope === 'all' ? 'codex' : scope,
          method: 'POST',
          path: '/v1/responses',
          model: 'gpt-5.4-high',
          providerName: '主力中转',
          status: null,
          createdAtMs: now - 3400,
          durationMs: 3400,
          ttfbMs: 410,
          attemptCount: 1,
          retryCount: 0,
          providerSwitchCount: 0,
          hasFailover: false,
          sessionReuse: true,
          folderName: 'aio-coding-hub',
          usage: { inputTokens: 32400, outputTokens: 230, totalTokens: 32630, cacheReadTokens: 118000, cacheCreationTokens: null },
          costUsd: null,
          route: [{ providerName: '主力中转', attempts: 1, skipped: false, ok: false, status: null, errorCode: null }],
        },
      ],
    },
    recentRequests: {
      available: true,
      value: [
        {
          key: 'prev-t1',
          state: 'terminal',
          cliKey: scope === 'all' ? 'codex' : scope,
          method: 'POST',
          path: '/v1/responses',
          model: 'gpt-5.4-high',
          providerName: '主力中转',
          status: 200,
          createdAtMs: now - 14000,
          durationMs: 2400,
          ttfbMs: 620,
          finalUpstreamAttemptDurationMs: 25600,
          finalUpstreamAttemptTimingVersion: 1,
          attemptCount: 1,
          retryCount: 0,
          providerSwitchCount: 0,
          hasFailover: false,
          sessionReuse: true,
          folderName: 'aio-coding-hub',
          usage: { inputTokens: 48200, outputTokens: 1900, totalTokens: 50100, cacheReadTokens: 182000, cacheCreationTokens: 4100 },
          costUsd: 0.031,
          contextCompaction: { mode: 'local', implementation: 'auto', trigger: 'threshold', reason: 'tokens', phase: 'pre', strategy: 'trim' },
          configuredModelRoute: { sourceModel: 'gpt-5.4', effectiveModel: 'gpt-5.4', reasoningEffort: 'xhigh', policySource: 'provider', modelApplied: false, reasoningEffortApplied: true },
          requestedReasoningEffort: 'high',
          route: [{ providerName: '主力中转', attempts: 1, skipped: false, ok: true, status: 200, errorCode: null }],
        },
        {
          key: 'prev-t2',
          state: 'terminal',
          cliKey: scope === 'all' ? 'codex' : scope,
          method: 'POST',
          path: '/v1/responses',
          model: 'gpt-5.4',
          providerName: '官方 Codex',
          status: 200,
          createdAtMs: now - 64000,
          durationMs: 4100,
          ttfbMs: 1800,
          finalUpstreamAttemptDurationMs: 16150,
          finalUpstreamAttemptTimingVersion: 1,
          attemptCount: 2,
          retryCount: 1,
          providerSwitchCount: 1,
          hasFailover: true,
          sessionReuse: false,
          folderName: 'web-client',
          usage: { inputTokens: 22100, outputTokens: 840, totalTokens: 22940, cacheReadTokens: 64000, cacheCreationTokens: null },
          costUsd: 0.018,
          route: [
            { providerName: '备用专线', attempts: 2, skipped: false, ok: false, status: 502, errorCode: 'BAD_GATEWAY' },
            { providerName: '官方 Codex', attempts: 1, skipped: false, ok: true, status: 200, errorCode: null },
          ],
        },
      ],
    },
    providers: {
      available: true,
      value: {
        truncated: false,
        items: [
          {
            providerId: 1, cliKey: 'codex', providerName: '主力中转', routeRank: 1,
            providerEnabled: true, routeEnabled: true, authKind: 'api_key', preferred: true,
            eligibility: 'ready', circuitState: 'closed', circuitFailureCount: 0, circuitFailureThreshold: 5,
            spendWindows: [{ window: 'daily', usageUsd: 18.2, limitUsd: 30 }],
            accountUsage: { state: 'available', amount: 42.5, unit: 'USD', lastFetchedAtUnix: Math.floor(now / 1000) - 300 },
            oauthQuota: null,
            ...b1,
          },
          {
            providerId: 2, cliKey: 'codex', providerName: '官方 Codex', routeRank: 2,
            providerEnabled: true, routeEnabled: true, authKind: 'oauth', preferred: false,
            eligibility: 'ready', circuitState: 'closed', circuitFailureCount: 0, circuitFailureThreshold: 5,
            spendWindows: [],
            accountUsage: null,
            oauthQuota: { shortLabel: 'OAuth', fiveHourText: '剩64%', weeklyText: '剩81%', fiveHourResetAtUnix: Math.floor(now / 1000) + 8040, weeklyResetAtUnix: Math.floor(now / 1000) + 345600, checkedAtUnix: Math.floor(now / 1000) - 120 },
            ...b2,
          },
          {
            providerId: 3, cliKey: 'codex', providerName: '备用中转·专线', routeRank: 3,
            providerEnabled: true, routeEnabled: true, authKind: 'api_key', preferred: false,
            eligibility: 'cooldown', circuitState: 'half_open', circuitFailureCount: 2, circuitFailureThreshold: 5,
            recoverAtUnix: Math.floor(now / 1000) + 38,
            spendWindows: [{ window: 'daily', usageUsd: 4.1, limitUsd: 20 }],
            accountUsage: null,
            oauthQuota: null,
            ...b3,
          },
        ],
      },
    },
  };
}
