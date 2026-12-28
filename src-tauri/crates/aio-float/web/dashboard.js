import {
  DEFAULT_CONFIG,
  SCOPE_ORDER,
  VIEW_MODE_ORDER,
  buildProviderSubParts,
  clearNode,
  effectiveSurface,
  el,
  formatCostShort,
  formatDuration,
  formatTokens,
  getCapsuleRate,
  getCompactionInfo,
  getDisplayBuckets,
  getHasAbnormalProvider,
  getPrimaryCapsuleProvider,
  getProviderIqBadge,
  getProviderMeter,
  getProviderStateBadge,
  getRequestCacheTokens,
  getRequestModelInfo,
  getRequestRateInfo,
  getRequestStatus,
  getRequestTimingMs,
  getRouteSummaryCompact,
  normalizeConfig,
  orderAndSliceProviders,
  setClass,
  setStyleProp,
  setText,
  surfaceClassName,
  syncDualStrip,
} from './renderer.js';

const { invoke } = window.__TAURI__.core;
const currentWindow = window.__TAURI__.window.getCurrentWindow();
const listen = window.__TAURI__.event?.listen;

const viewportEl = document.getElementById('viewport');
const capsuleEl = document.getElementById('capsule');
const hudStageEl = document.getElementById('hud-stage');
const hudGroupEl = document.getElementById('hud-group');
const provCardEl = document.getElementById('prov-card');
const reqCardEl = document.getElementById('req-card');
const emptyCardEl = document.getElementById('empty-card');
const statusBarEl = document.getElementById('status-bar');

const state = {
  snapshot: null,
  config: { ...DEFAULT_CONFIG },
  connected: false,
  hasToken: false,
  error: null,
  transientError: '',
  probeStates: {},
  generation: 0,
  macos: false,
};

let lastCapsuleMode = null;
let lastRequestCount = null;
let pendingFitRequestRows = false;
let pendingInstantSwitch = false;
let transientTimer = null;
let instantTimer = null;
let boundsRaf = 0;
let lastSentBounds = null;
let initializedKeys = false;
const seenRequestKeys = new Set();
const reducedMotionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
const rowAnimTimers = new Map();

// Keyed DOM caches so snapshot pushes update nodes in-place without losing hover state.
const provNodes = new Map();
const reqNodes = new Map();

let provHeadEl = null;
let provZoneEl = null;
let provListEl = null;
let provEmptyEl = null;

let reqHeadEl = null;
let reqZoneEl = null;
let reqListEl = null;
let reqEmptyEl = null;

// Active hover / popover state.
let hoverInfo = null; // { key, kind, pid?, bIdx?, reqKey?, anchorEl }
let renderedProvidersById = new Map();
let renderedRequestsByKey = new Map();
let renderedDisplayBucketsById = new Map();

function markInstant() {
  pendingInstantSwitch = true;
  viewportEl.setAttribute('data-instant', '');
  if (instantTimer) clearTimeout(instantTimer);
  instantTimer = setTimeout(() => {
    viewportEl.removeAttribute('data-instant');
    pendingInstantSwitch = false;
    instantTimer = null;
  }, 180);
}

function showTransientError(err) {
  state.transientError = String(err || '');
  updateStatusBar();
  if (transientTimer) clearTimeout(transientTimer);
  if (state.transientError) {
    transientTimer = setTimeout(() => {
      state.transientError = '';
      transientTimer = null;
      updateStatusBar();
    }, 5000);
  }
}

function callSafe(command, args) {
  return invoke(command, args).catch((err) => {
    showTransientError(err);
    return undefined;
  });
}

function hidePopover(immediate = false) {
  if (immediate) {
    clearActiveHoverVisuals();
    hoverInfo = null;
  }
  void invoke('float_popover_hide', { immediate }).catch(() => {});
}

function clearActiveHoverVisuals() {
  for (const entry of provNodes.values()) entry.root.classList.remove('is-hovered');
  for (const entry of reqNodes.values()) entry.root.classList.remove('is-hovered');
  hudGroupEl.querySelectorAll('.dual-cell.active-cell').forEach((cell) => {
    cell.classList.remove('active-cell');
  });
}

function buildHeaderNode() {
  const pulse = el('span', { class: 'pulse-dot is-idle' });
  const concNum = el('span', { class: 'num' });
  const cliTag = el('span', { class: 'hud-cli-tag' });
  const left = el('div', { class: 'hud-head-left' }, [pulse, concNum, cliTag]);

  const costSpan = el('span', { class: 'hud-head-cost' });
  const tokSpan = el('span', { class: 'hud-head-tok' });
  const right = el('div', { class: 'hud-head-right num' }, [costSpan, tokSpan]);

  const root = el('div', { class: 'hud-head', 'data-drag': 'true' }, [left, right]);
  return { root, pulse, concNum, cliTag, costSpan, tokSpan };
}

function ensureCardSkeletons() {
  if (!provHeadEl) {
    provHeadEl = buildHeaderNode();
    provListEl = el('div', { class: 'prov-list' });
    provEmptyEl = el('div', { class: 'zone-empty', hidden: true });
    provZoneEl = el('div', { class: 'zone-providers' }, [provListEl, provEmptyEl]);
    provCardEl.appendChild(provHeadEl.root);
    provCardEl.appendChild(provZoneEl);
    attachProviderEvents(provListEl);
    attachScrollDismiss(provZoneEl);
  }
  if (!reqHeadEl) {
    reqHeadEl = buildHeaderNode();
    reqListEl = el('div', { class: 'req-list' });
    reqEmptyEl = el('div', { class: 'zone-empty', hidden: true });
    reqZoneEl = el('div', { class: 'zone-requests' }, [reqListEl, reqEmptyEl]);
    reqCardEl.appendChild(reqHeadEl.root);
    reqCardEl.appendChild(reqZoneEl);
    attachRequestEvents(reqListEl);
    attachScrollDismiss(reqZoneEl);
  }
}

function attachScrollDismiss(scrollEl) {
  let lock = false;
  scrollEl.addEventListener('scroll', () => {
    if (hoverInfo && !lock) {
      lock = true;
      hidePopover(true);
      requestAnimationFrame(() => { lock = false; });
    }
  }, { passive: true });
}

function updateHeaderNode(head, visible) {
  const cfg = state.config;
  const f = cfg.fields;
  const hasAny = visible && (f.headConcurrency || f.headCli || f.headCost || f.headTokens);
  head.root.hidden = !hasAny;
  if (!hasAny) return;

  const snap = state.snapshot;
  const activeCount = Number(snap?.activeInferenceCount) || 0;
  const isOffline = !state.connected || Boolean(state.error);

  head.pulse.hidden = !f.headConcurrency;
  head.concNum.hidden = !f.headConcurrency;
  if (f.headConcurrency) {
    let dotCls = 'pulse-dot';
    if (isOffline && !snap) dotCls += ' is-offline';
    else if (activeCount > 0) dotCls += ' is-active';
    else dotCls += ' is-idle';
    setClass(head.pulse, dotCls);
    setText(head.concNum, String(activeCount));
  }

  head.cliTag.hidden = !f.headCli;
  if (f.headCli) {
    const scope = snap?.scope || cfg.scope;
    const labelMap = { codex: 'Codex', claude: 'Claude', gemini: 'Gemini', grok: 'Grok', all: '全部' };
    setText(head.cliTag, labelMap[scope] || String(scope || 'Codex'));
  }

  head.costSpan.hidden = !f.headCost;
  if (f.headCost) {
    const cost = snap?.today?.available ? snap.today.value?.costUsd : null;
    setText(head.costSpan, cost != null ? formatCostShort(cost) : '—');
  }

  head.tokSpan.hidden = !f.headTokens;
  if (f.headTokens) {
    const toks = snap?.today?.available ? snap.today.value?.totalTokens : null;
    setText(head.tokSpan, toks != null ? formatTokens(toks) : '—');
  }
}

function applySurface(node, surfCls, alpha) {
  node.classList.remove('surf-dark', 'surf-light', 'surf-hud');
  node.classList.add('surface', surfCls);
  setStyleProp(node, '--hud-alpha', alpha.toFixed(2));
}

function renderCapsule(surfCls, alpha) {
  const cfg = state.config;
  const f = cfg.fields;
  const snap = state.snapshot;
  const activeCount = Number(snap?.activeInferenceCount) || 0;
  const primary = getPrimaryCapsuleProvider(snap);
  const scopeLabelMap = { codex: 'Codex', claude: 'Claude', gemini: 'Gemini', grok: 'Grok', all: '全部' };
  const cliText = scopeLabelMap[snap?.scope || cfg.scope] || 'Codex';

  capsuleEl.dataset.baseClass = 'surface capsule';
  applySurface(capsuleEl, surfCls, alpha);
  setStyleProp(capsuleEl, '--hud-fs', `${cfg.fontSize}px`);

  clearNode(capsuleEl);

  if (!snap && !state.connected) {
    capsuleEl.appendChild(el('span', { class: 'pulse-dot is-offline' }));
    capsuleEl.appendChild(el('span', { class: 'cap-label', text: '未连接 AIO' }));
    return;
  }

  const dotCls = state.error && activeCount === 0
    ? 'pulse-dot is-offline'
    : activeCount > 0
      ? 'pulse-dot is-active'
      : 'pulse-dot is-idle';
  capsuleEl.appendChild(el('span', { class: 'cap-conc' }, [
    el('span', { class: dotCls }),
    el('span', { class: 'num', text: String(activeCount) }),
  ]));
  capsuleEl.appendChild(el('span', { class: 'cap-sep' }));

  const nameParts = [];
  if (f.capCli) nameParts.push(cliText);
  if (primary?.providerName) nameParts.push(primary.providerName);
  else if (!f.capCli) nameParts.push(cliText);
  capsuleEl.appendChild(el('span', { class: 'cap-label', text: nameParts.join(' · ') }));

  if (f.capStrip && primary) {
    // Capsule ALWAYS displays fixed 12 clean buckets regardless of expanded bucketCount setting.
    const { buckets, hasIq } = getDisplayBuckets(primary, 12);
    if (buckets.length > 0) {
      const stripEl = el('span');
      syncDualStrip(stripEl, buckets, {
        showDual: f.provDual,
        hasIq,
        denseThreshold: 99,
        interactive: false,
      });
      capsuleEl.appendChild(stripEl);
    }
  }

  if (f.capSpeed) {
    const rate = getCapsuleRate(snap);
    if (rate) capsuleEl.appendChild(el('span', { class: 'cap-speed num', text: rate }));
  }

  if (f.capCost) {
    const cost = snap?.today?.available ? snap.today.value?.costUsd : null;
    if (cost != null) {
      capsuleEl.appendChild(el('span', { class: 'cap-cost num', text: formatCostShort(cost) }));
    }
  }

  if (getHasAbnormalProvider(snap)) {
    capsuleEl.appendChild(el('span', { class: 'cap-iq-dot', title: '存在异常或隔离供应商' }));
  }
}

function createProviderNode(pid) {
  const rank = el('span', { class: 'prov-rank num' });
  const star = el('span', { class: 'prov-star', text: '★' });
  const name = el('span', { class: 'prov-name' });
  const iqBadge = el('span', { class: 'iq-pill num' });
  const idWrap = el('div', { class: 'prov-id', 'data-pinfo': pid }, [rank, star, name, iqBadge]);

  const strip = el('span', { class: 'dual-strip' });
  const stateSpan = el('span', { class: 'prov-state num', 'data-pinfo': pid });
  const top = el('div', { class: 'prov-top' }, [idWrap, strip, stateSpan]);

  const subLeft = el('span');
  const subRight = el('span');
  const sub = el('div', { class: 'prov-sub num', 'data-pinfo': pid }, [subLeft, subRight]);

  const meterFill = el('span');
  const meter = el('div', { class: 'meter' }, [meterFill]);

  const root = el('div', { class: 'prov-tile', 'data-pid': pid }, [top, sub, meter]);
  return { root, top, rank, star, name, iqBadge, strip, stateSpan, sub, subLeft, subRight, meter, meterFill };
}

function updateProviderList() {
  const cfg = state.config;
  const f = cfg.fields;
  const snap = state.snapshot;
  const nowMs = Number(snap?.generatedAtMs) || Date.now();
  const provSection = snap?.providers;

  renderedProvidersById.clear();
  renderedDisplayBucketsById.clear();

  let emptyMsg = '';
  let items = [];
  if (provSection === null || provSection === undefined) {
    emptyMsg = '当前主应用不支持供应商视图';
  } else if (!provSection.available) {
    emptyMsg = '供应商数据暂不可用';
  } else {
    items = orderAndSliceProviders(provSection.value?.items || [], cfg);
    if (items.length === 0) emptyMsg = '暂无供应商';
  }

  provEmptyEl.hidden = !emptyMsg;
  setText(provEmptyEl, emptyMsg);
  provListEl.hidden = Boolean(emptyMsg);

  const activeIds = new Set();
  const orderedNodes = [];

  for (const p of items) {
    const pid = String(p.providerId);
    activeIds.add(pid);
    renderedProvidersById.set(pid, p);

    let entry = provNodes.get(pid);
    if (!entry) {
      entry = createProviderNode(pid);
      provNodes.set(pid, entry);
    }

    setClass(entry.top, `prov-top${f.provStrip ? '' : ' no-strip'}`);
    entry.rank.hidden = !f.provRank;
    if (f.provRank) {
      setText(entry.rank, Number.isFinite(Number(p.routeRank)) ? `#${p.routeRank}` : '');
    }

    entry.star.hidden = !p.preferred;
    setText(entry.name, p.providerName || `Provider ${pid}`);

    const iqInfo = f.provIqBadge ? getProviderIqBadge(p) : null;
    entry.iqBadge.hidden = !iqInfo;
    if (iqInfo) {
      setClass(entry.iqBadge, `iq-pill ${iqInfo.cls} num`);
      setText(entry.iqBadge, iqInfo.text);
    }

    const disp = getDisplayBuckets(p, cfg.bucketCount);
    renderedDisplayBucketsById.set(pid, disp);
    const showStrip = Boolean(f.provStrip && disp.buckets.length > 0);
    entry.strip.hidden = !showStrip;
    if (showStrip) {
      const activeIdx = hoverInfo?.kind === 'bucket' && hoverInfo.pid === pid ? hoverInfo.bIdx : -1;
      syncDualStrip(entry.strip, disp.buckets, {
        showDual: f.provDual,
        hasIq: disp.hasIq,
        denseThreshold: 20,
        activeIdx,
        interactive: true,
        providerId: pid,
      });
    }

    const badge = getProviderStateBadge(p, nowMs);
    setText(entry.stateSpan, badge.text);
    setStyleProp(entry.stateSpan, 'color', badge.tone);

    const subParts = buildProviderSubParts(p, f, nowMs);
    const hasSub = Boolean(subParts.left || subParts.right);
    entry.sub.hidden = !hasSub;
    if (hasSub) {
      setText(entry.subLeft, subParts.left);
      setText(entry.subRight, subParts.right);
    }

    const meterInfo = f.provMeter ? getProviderMeter(p) : null;
    entry.meter.hidden = !meterInfo;
    if (meterInfo) {
      setStyleProp(entry.meterFill, '--meter-scale', meterInfo.ratio.toFixed(4));
      setStyleProp(entry.meterFill, 'backgroundColor', meterInfo.color);
    }

    entry.root.classList.toggle('is-hovered', Boolean(hoverInfo && (hoverInfo.kind === 'provider' || hoverInfo.kind === 'bucket') && hoverInfo.pid === pid));
    orderedNodes.push(entry.root);
  }

  for (const [pid, entry] of provNodes.entries()) {
    if (!activeIds.has(pid)) {
      entry.root.remove();
      provNodes.delete(pid);
    }
  }

  // Reorder nodes in place only when position actually differs.
  for (let i = 0; i < orderedNodes.length; i += 1) {
    if (provListEl.children[i] !== orderedNodes[i]) {
      provListEl.insertBefore(orderedNodes[i], provListEl.children[i] || null);
    }
  }
}

function clearRowAnimation(key, node) {
  const timer = rowAnimTimers.get(key);
  if (timer) {
    clearTimeout(timer);
    rowAnimTimers.delete(key);
  }
  if (!node) return;
  node.style.transition = '';
  node.style.transform = '';
  node.style.opacity = '';
  node.style.transformOrigin = '';
  node.style.willChange = '';
  node.classList.remove('req-enter-reduced');
}

function createRequestNode(reqKey) {
  const rail = el('span', { class: 'req-rail', 'aria-hidden': 'true' });
  const model = el('span', { class: 'req-model num' });
  const rightTop = el('span', { class: 'req-right-top num' });
  const top = el('div', { class: 'req-top' }, [model, rightTop]);

  const metaLeft = el('span', { class: 'req-meta-left' });
  const metaRight = el('span', { class: 'req-meta-right' });
  const meta = el('div', { class: 'req-meta num' }, [metaLeft, metaRight]);

  const toks = el('div', { class: 'req-toks num' });

  const root = el('div', { class: 'req-row', 'data-req-key': reqKey }, [rail, top, meta, toks]);
  root.addEventListener('animationend', (event) => {
    if (event.target === root) root.classList.remove('req-enter-reduced');
  });
  return { root, model, rightTop, metaLeft, metaRight, toks };
}

function updateRequestList() {
  const cfg = state.config;
  const f = cfg.fields;
  const snap = state.snapshot;

  renderedRequestsByKey.clear();

  const activeSec = snap?.activeRequests;
  const recentSec = snap?.recentRequests;
  const hasAvail = Boolean(activeSec?.available || recentSec?.available);

  const combined = [];
  const dedupe = new Set();
  for (const src of [activeSec, recentSec]) {
    if (!src?.available || !Array.isArray(src.value)) continue;
    for (const r of src.value) {
      if (!r || !r.key || dedupe.has(r.key)) continue;
      dedupe.add(r.key);
      combined.push(r);
    }
  }

  // Render all snapshot requests (up to 50 terminal + active) so the requests card scrolls seamlessly.
  const items = combined;

  let emptyMsg = '';
  if (!hasAvail && snap) emptyMsg = '请求记录暂不可用';
  else if (items.length === 0) emptyMsg = '暂无请求';

  const reduceMotion = Boolean(reducedMotionQuery?.matches);
  const canAnimate = initializedKeys && !pendingInstantSwitch && !document.hidden;
  const zoneRectBefore = reqZoneEl.getBoundingClientRect();
  const scrolledDown = reqZoneEl.scrollTop > 4;

  // Capture reading anchor when scrolled down, or pre-update row tops for FLIP push-down.
  let scrollAnchor = null;
  const prevTops = new Map();
  if (scrolledDown && reqListEl.children.length > 0) {
    for (const child of reqListEl.children) {
      const rect = child.getBoundingClientRect();
      if (rect.bottom > zoneRectBefore.top + 1) {
        scrollAnchor = {
          key: child.getAttribute('data-req-key'),
          offset: rect.top - zoneRectBefore.top,
        };
        break;
      }
    }
  } else if (canAnimate && !reduceMotion && reqListEl.children.length > 0) {
    const sampleMax = Math.min(reqListEl.children.length, 24);
    for (let i = 0; i < sampleMax; i += 1) {
      const child = reqListEl.children[i];
      const key = child.getAttribute('data-req-key');
      if (key) prevTops.set(key, child.getBoundingClientRect().top);
    }
  }

  reqEmptyEl.hidden = !emptyMsg;
  setText(reqEmptyEl, emptyMsg);
  reqListEl.hidden = Boolean(emptyMsg);

  const activeKeys = new Set();
  const orderedNodes = [];
  const newlyArrived = [];

  for (const r of items) {
    const key = String(r.key);
    activeKeys.add(key);
    renderedRequestsByKey.set(key, r);

    const isNewArrival = initializedKeys && !seenRequestKeys.has(key);
    seenRequestKeys.add(key);

    let entry = reqNodes.get(key);
    if (!entry) {
      entry = createRequestNode(key);
      reqNodes.set(key, entry);
      if (isNewArrival) newlyArrived.push({ key, node: entry.root });
    }

    const st = getRequestStatus(r);
    setStyleProp(entry.root, '--st', st.tone);
    entry.root.classList.toggle('is-active', st.isActive);
    entry.root.classList.toggle('is-hovered', hoverInfo?.kind === 'request' && hoverInfo.reqKey === key);

    const modelInfo = getRequestModelInfo(r);
    setText(entry.model, f.reqRewrite ? modelInfo.display : modelInfo.plain);

    const timingMs = getRequestTimingMs(r);
    const timingStr = timingMs != null ? formatDuration(timingMs) : '—';
    const rateInfo = getRequestRateInfo(r);
    const speedStr = st.isActive
      ? timingStr
      : (rateInfo.short ? `${timingStr} · ${rateInfo.short}` : timingStr);

    if (st.isActive) {
      setText(entry.rightTop, f.reqSpeed ? speedStr : '进行中');
      setStyleProp(entry.rightTop, 'color', 'var(--s-ok)');
    } else if (f.reqCost && r.costUsd != null) {
      setText(entry.rightTop, formatCostShort(r.costUsd));
      setStyleProp(entry.rightTop, 'color', '');
    } else {
      setText(entry.rightTop, st.short);
      setStyleProp(entry.rightTop, 'color', st.tone);
    }

    const leftParts = [r.providerName || '未上游'];
    if (f.reqFolder && r.folderName) leftParts.push(r.folderName);
    const comp = f.reqCompaction ? getCompactionInfo(r) : null;
    if (comp) leftParts.push(comp.label);
    const routeCompact = f.reqRoute ? getRouteSummaryCompact(r) : '';
    if (routeCompact && (routeCompact !== '直连' || !st.isActive)) leftParts.push(routeCompact);
    setText(entry.metaLeft, leftParts.join(' · '));

    const rightMeta = st.isActive
      ? (f.reqRoute ? (routeCompact || '直连') : '')
      : (f.reqSpeed ? speedStr : st.short);
    setText(entry.metaRight, rightMeta);

    entry.toks.hidden = !f.reqTokens;
    if (f.reqTokens) {
      const u = r.usage;
      const cache = getRequestCacheTokens(u);
      const tokText = u
        ? `I ${u.inputTokens != null ? formatTokens(u.inputTokens) : '—'} · O ${u.outputTokens != null ? formatTokens(u.outputTokens) : '—'} · C ${cache != null ? formatTokens(cache) : '—'}`
        : (st.isOk ? '无 Token 数据' : `未计费 · ${st.short}`);
      setText(entry.toks, tokText);
    }

    orderedNodes.push(entry.root);
  }

  for (const [key, entry] of reqNodes.entries()) {
    if (!activeKeys.has(key)) {
      clearRowAnimation(key, entry.root);
      entry.root.remove();
      reqNodes.delete(key);
    }
  }

  for (let i = 0; i < orderedNodes.length; i += 1) {
    if (reqListEl.children[i] !== orderedNodes[i]) {
      reqListEl.insertBefore(orderedNodes[i], reqListEl.children[i] || null);
    }
  }

  // Keep user's scrolled reading position rock-steady when new requests arrive above.
  if (scrolledDown && scrollAnchor?.key) {
    const anchorEntry = reqNodes.get(scrollAnchor.key);
    if (anchorEntry) {
      const zoneRectAfter = reqZoneEl.getBoundingClientRect();
      const nextOffset = anchorEntry.root.getBoundingClientRect().top - zoneRectAfter.top;
      const delta = nextOffset - scrollAnchor.offset;
      if (Math.abs(delta) >= 1) {
        reqZoneEl.scrollTop += delta;
      }
    }
  } else if (canAnimate && newlyArrived.length > 0) {
    if (reduceMotion) {
      for (const { node } of newlyArrived) {
        node.classList.remove('req-enter-reduced');
        void node.offsetWidth;
        node.classList.add('req-enter-reduced');
      }
    } else {
      // Beat 1: existing rows glide smoothly downward (last visible row moves out of clip bounds).
      // Beat 2: newly arrived row emerges into the opened top slot after an 80ms stagger.
      const shifted = [];
      const newKeySet = new Set(newlyArrived.map((item) => item.key));
      const checkMax = Math.min(orderedNodes.length, 24);
      for (let i = 0; i < checkMax; i += 1) {
        const node = orderedNodes[i];
        const key = node.getAttribute('data-req-key');
        if (!key || newKeySet.has(key)) continue;
        const oldTop = prevTops.get(key);
        if (oldTop == null) continue;
        clearRowAnimation(key, node);
        const dy = node.getBoundingClientRect().top - oldTop;
        if (Math.abs(dy) > 0.5) {
          shifted.push({ key, node, dy });
        }
      }

      if (shifted.length > 0 || newlyArrived.length > 0) {
        for (const { node, dy } of shifted) {
          node.style.transition = 'none';
          node.style.transform = `translateY(${(-dy).toFixed(1)}px)`;
          node.style.willChange = 'transform';
        }
        for (const { key, node } of newlyArrived) {
          clearRowAnimation(key, node);
          node.style.transition = 'none';
          node.style.opacity = '0';
          node.style.transform = 'translateY(-6px) scale(0.975)';
          node.style.transformOrigin = 'center top';
          node.style.willChange = 'transform, opacity';
        }
        void reqListEl.offsetHeight;

        const ease = 'cubic-bezier(0.23, 1, 0.32, 1)';
        for (const { key, node } of shifted) {
          node.style.transition = `transform 210ms ${ease}`;
          node.style.transform = 'translateY(0)';
          rowAnimTimers.set(key, setTimeout(() => clearRowAnimation(key, node), 260));
        }
        const enterDelay = shifted.length > 0 ? 80 : 0;
        for (const { key, node } of newlyArrived) {
          node.style.transition = `opacity 180ms ${ease} ${enterDelay}ms, transform 190ms ${ease} ${enterDelay}ms`;
          node.style.opacity = '1';
          node.style.transform = 'none';
          rowAnimTimers.set(key, setTimeout(() => clearRowAnimation(key, node), enterDelay + 240));
        }
      }
    }
  }

  if (snap) initializedKeys = true;
}

function updateStatusBar() {
  const err = state.transientError || state.error || '';
  if (!state.snapshot || !err) {
    statusBarEl.hidden = true;
    setText(statusBarEl, '');
    return;
  }
  const surf = effectiveSurface(state.config);
  const surfCls = surfaceClassName(surf);
  statusBarEl.dataset.baseClass = 'surface status-bar';
  applySurface(statusBarEl, surfCls, Math.max(0.65, state.config.opacity));
  const isBusy = /OBS_BUSY|繁忙|忙碌/i.test(err);
  statusBarEl.classList.toggle('is-error', !isBusy);
  setText(statusBarEl, err);
  statusBarEl.hidden = false;
}

function renderEmptyCard(surfCls, alpha) {
  emptyCardEl.dataset.baseClass = 'surface hud-card empty-card';
  applySurface(emptyCardEl, surfCls, alpha);
  setStyleProp(emptyCardEl, '--hud-fs', `${state.config.fontSize}px`);
  clearNode(emptyCardEl);
  const title = !state.hasToken
    ? '未连接 AIO'
    : state.error
      ? '连接异常'
      : '正在等待快照';
  const desc = !state.hasToken
    ? '右键打开设置完成连接'
    : (state.error || '右键可打开设置');
  emptyCardEl.appendChild(el('div', { class: 'empty-title', text: title }));
  emptyCardEl.appendChild(el('div', { class: 'empty-desc', text: desc }));
}

function syncActivePopover() {
  if (!hoverInfo) return;
  if (state.config.capsule) {
    hidePopover(true);
    return;
  }
  const nowMs = Number(state.snapshot?.generatedAtMs) || Date.now();
  if (hoverInfo.kind === 'provider') {
    const p = renderedProvidersById.get(hoverInfo.pid);
    if (!p) { hidePopover(true); return; }
    const entry = provNodes.get(hoverInfo.pid);
    if (!entry) { hidePopover(true); return; }
    sendPopoverShow(entry.root, {
      kind: 'provider',
      provider: p,
      bucketCount: state.config.bucketCount,
      nowMs,
    });
  } else if (hoverInfo.kind === 'bucket') {
    const p = renderedProvidersById.get(hoverInfo.pid);
    const disp = renderedDisplayBucketsById.get(hoverInfo.pid);
    const entry = provNodes.get(hoverInfo.pid);
    const b = disp?.buckets?.[hoverInfo.bIdx];
    if (!p || !b || !entry) { hidePopover(true); return; }
    sendPopoverShow(entry.root, {
      kind: 'bucket',
      provider: p,
      bucketIndex: hoverInfo.bIdx,
      availabilityBucket: b.av,
      iqBucket: b.iq,
      bucketCount: disp.buckets.length,
      hours: disp.hours,
      nowMs,
    });
  } else if (hoverInfo.kind === 'request') {
    const r = renderedRequestsByKey.get(hoverInfo.reqKey);
    const entry = reqNodes.get(hoverInfo.reqKey);
    if (!r || !entry) { hidePopover(true); return; }
    sendPopoverShow(entry.root, {
      kind: 'request',
      request: r,
      nowMs,
    });
  }
}

function sendPopoverShow(anchorEl, payload) {
  const rect = anchorEl.getBoundingClientRect();
  void invoke('float_popover_show', {
    anchorTop: Math.round(rect.top),
    anchorHeight: Math.round(rect.height),
    width: 288,
    generation: state.generation,
    payload,
  }).catch(() => {});
}

function measureCardNaturalHeight(cardEl, headEl, zoneEl) {
  if (!cardEl || cardEl.hidden) return 0;
  const cardStyle = getComputedStyle(cardEl);
  const borderY = (parseFloat(cardStyle.borderTopWidth) || 0) + (parseFloat(cardStyle.borderBottomWidth) || 0);
  const headH = headEl && !headEl.root.hidden ? headEl.root.offsetHeight : 0;
  const zoneH = zoneEl ? zoneEl.scrollHeight : 0;
  return Math.ceil(borderY + headH + zoneH);
}

function measureRequestRowsHeight(rowCount) {
  if (!reqCardEl || reqCardEl.hidden) return 0;
  const cardStyle = getComputedStyle(reqCardEl);
  const borderY = (parseFloat(cardStyle.borderTopWidth) || 0) + (parseFloat(cardStyle.borderBottomWidth) || 0);
  const headH = reqHeadEl && !reqHeadEl.root.hidden ? reqHeadEl.root.offsetHeight : 0;
  const zoneStyle = getComputedStyle(reqZoneEl);
  const padY = (parseFloat(zoneStyle.paddingTop) || 0) + (parseFloat(zoneStyle.paddingBottom) || 0);
  const rows = reqListEl?.children || [];
  if (rows.length === 0) return Math.ceil(borderY + headH + (reqZoneEl?.scrollHeight || 40));
  const take = Math.min(rowCount, rows.length);
  let sum = 0;
  for (let i = 0; i < take; i += 1) {
    sum += rows[i].offsetHeight;
  }
  return Math.ceil(borderY + headH + padY + sum);
}

function scheduleBoundsSync(fitRows = false) {
  if (fitRows) pendingFitRequestRows = true;
  if (boundsRaf) return;
  boundsRaf = requestAnimationFrame(() => {
    boundsRaf = 0;
    const cfg = state.config;
    const wantFit = pendingFitRequestRows;
    pendingFitRequestRows = false;
    if (cfg.capsule) return;

    const vpPadY = 4; // 2px top + 2px bottom
    const statusH = !statusBarEl.hidden ? statusBarEl.offsetHeight + 8 : 0;
    const maxW = cfg.viewMode === 'side' ? 960 : 560;
    let maxH = 160;
    let fitH = null;

    if (!state.snapshot) {
      maxH = Math.max(120, Math.ceil(emptyCardEl.offsetHeight + vpPadY));
    } else {
      const showProv = cfg.viewMode !== 'requests';
      const showReq = cfg.viewMode !== 'providers';
      const provH = showProv ? measureCardNaturalHeight(provCardEl, provHeadEl, provZoneEl) : 0;
      const reqH = showReq ? measureCardNaturalHeight(reqCardEl, reqHeadEl, reqZoneEl) : 0;
      setStyleProp(reqCardEl, '--req-min-h', showReq ? `${Math.min(96, reqH)}px` : '0px');
      if (cfg.viewMode === 'side') {
        maxH = Math.max(provH, reqH) + statusH + vpPadY;
        if (wantFit && showReq) {
          const targetReqH = measureRequestRowsHeight(cfg.requestCount);
          fitH = Math.max(provH, targetReqH) + statusH + vpPadY;
        }
      } else {
        const gap = showProv && showReq ? 10 : 0;
        maxH = provH + reqH + gap + statusH + vpPadY;
        if (wantFit && showReq) {
          const targetReqH = measureRequestRowsHeight(cfg.requestCount);
          fitH = provH + targetReqH + gap + statusH + vpPadY;
        }
      }
    }

    const roundedW = Math.ceil(maxW);
    const roundedH = Math.max(120, Math.ceil(maxH));
    const roundedFit = fitH != null ? Math.max(120, Math.ceil(fitH)) : null;

    if (
      roundedFit == null &&
      lastSentBounds &&
      lastSentBounds.w === roundedW &&
      Math.abs(lastSentBounds.h - roundedH) < 2
    ) {
      return;
    }
    lastSentBounds = { w: roundedW, h: roundedH };
    void invoke('float_set_content_bounds', {
      maxWidth: roundedW,
      maxHeight: roundedH,
      fitHeight: roundedFit,
    }).catch(() => {});
  });
}

function render() {
  const cfg = state.config;
  const surf = effectiveSurface(cfg);
  const surfCls = surfaceClassName(surf);
  const alpha = cfg.opacity;

  document.body.classList.toggle('locked', cfg.locked);
  viewportEl.classList.toggle('is-capsule', cfg.capsule);

  const modeChanged = lastCapsuleMode !== null && lastCapsuleMode !== cfg.capsule;
  lastCapsuleMode = cfg.capsule;

  const reqCountChanged = lastRequestCount !== null && lastRequestCount !== cfg.requestCount;
  lastRequestCount = cfg.requestCount;

  if (cfg.capsule) {
    capsuleEl.hidden = false;
    hudStageEl.hidden = true;
    emptyCardEl.hidden = true;
    statusBarEl.hidden = true;
    lastSentBounds = null;
    renderCapsule(surfCls, alpha);
    if (modeChanged) {
      hidePopover(true);
      if (!pendingInstantSwitch) {
        capsuleEl.classList.remove('mode-enter');
        void capsuleEl.offsetWidth;
        capsuleEl.classList.add('mode-enter');
      }
    }
    return;
  }

  capsuleEl.hidden = true;
  if (!state.snapshot) {
    hudStageEl.hidden = true;
    emptyCardEl.hidden = false;
    statusBarEl.hidden = true;
    renderEmptyCard(surfCls, alpha);
    hidePopover(true);
    scheduleBoundsSync(false);
    return;
  }

  emptyCardEl.hidden = true;
  hudStageEl.hidden = false;
  ensureCardSkeletons();

  const viewMode = cfg.viewMode;
  const showProv = viewMode !== 'requests';
  const showReq = viewMode !== 'providers';
  const isSide = viewMode === 'side';

  setStyleProp(hudGroupEl, '--hud-fs', `${cfg.fontSize}px`);
  setStyleProp(hudGroupEl, '--strip-w', `${cfg.stripRatioPct}%`);
  setStyleProp(hudGroupEl, '--side-first', `${cfg.sideRatio.toFixed(2)}fr`);
  setStyleProp(hudGroupEl, '--side-second', `${(1 - cfg.sideRatio).toFixed(2)}fr`);
  hudGroupEl.classList.toggle('layout-side', isSide);
  hudGroupEl.classList.toggle('is-dual-stack', !isSide && showProv && showReq);

  provCardEl.hidden = !showProv;
  reqCardEl.hidden = !showReq;

  provCardEl.dataset.baseClass = 'surface hud-card';
  reqCardEl.dataset.baseClass = 'surface hud-card clip';
  applySurface(provCardEl, surfCls, alpha);
  applySurface(reqCardEl, surfCls, alpha);

  // Place cards in requested order (supports reversed in stack & side).
  const firstCard = cfg.reversed ? reqCardEl : provCardEl;
  const secondCard = cfg.reversed ? provCardEl : reqCardEl;
  if (hudGroupEl.children[0] !== firstCard) hudGroupEl.insertBefore(firstCard, hudGroupEl.children[0]);
  if (hudGroupEl.children[1] !== secondCard) hudGroupEl.insertBefore(secondCard, hudGroupEl.children[1] || null);

  // Header shows on the first visible card (avoids duplicated top bar).
  const provIsFirstVisible = showProv && (!showReq || !cfg.reversed);
  const reqIsFirstVisible = showReq && (!showProv || cfg.reversed);
  updateHeaderNode(provHeadEl, provIsFirstVisible);
  updateHeaderNode(reqHeadEl, reqIsFirstVisible);

  if (showProv) updateProviderList();
  if (showReq) updateRequestList();
  updateStatusBar();
  scheduleBoundsSync(reqCountChanged);

  if (modeChanged && !pendingInstantSwitch) {
    hudGroupEl.classList.remove('mode-enter');
    void hudGroupEl.offsetWidth;
    hudGroupEl.classList.add('mode-enter');
  }

  // Keep open popover synced with fresh snapshot updates or close if target vanished.
  if (hoverInfo) {
    if ((hoverInfo.kind === 'provider' || hoverInfo.kind === 'bucket') && !showProv) {
      hidePopover(true);
    } else if (hoverInfo.kind === 'request' && !showReq) {
      hidePopover(true);
    } else {
      syncActivePopover();
    }
  }
}

// ── Event delegation for provider & request hover popovers ──

function attachProviderEvents(listEl) {
  listEl.addEventListener('pointerover', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const cell = target.closest('.dual-cell[data-b-pid]');
    if (cell) {
      const pid = cell.getAttribute('data-b-pid');
      const bIdx = Number(cell.getAttribute('data-b-idx'));
      const key = `b:${pid}:${bIdx}`;
      if (hoverInfo?.key === key) return;
      clearActiveHoverVisuals();
      cell.classList.add('active-cell');
      const entry = provNodes.get(pid);
      if (entry) entry.root.classList.add('is-hovered');
      const p = renderedProvidersById.get(pid);
      const disp = renderedDisplayBucketsById.get(pid);
      const b = disp?.buckets?.[bIdx];
      if (!p || !b || !entry) return;
      hoverInfo = { key, kind: 'bucket', pid, bIdx, anchorEl: entry.root };
      sendPopoverShow(entry.root, {
        kind: 'bucket',
        provider: p,
        bucketIndex: bIdx,
        availabilityBucket: b.av,
        iqBucket: b.iq,
        bucketCount: disp.buckets.length,
        hours: disp.hours,
        nowMs: Number(state.snapshot?.generatedAtMs) || Date.now(),
      });
      return;
    }
    const tile = target.closest('.prov-tile[data-pid]');
    if (tile) {
      const pid = tile.getAttribute('data-pid');
      const key = `p:${pid}`;
      if (hoverInfo?.key === key) return;
      clearActiveHoverVisuals();
      tile.classList.add('is-hovered');
      const p = renderedProvidersById.get(pid);
      if (!p) return;
      hoverInfo = { key, kind: 'provider', pid, anchorEl: tile };
      sendPopoverShow(tile, {
        kind: 'provider',
        provider: p,
        bucketCount: state.config.bucketCount,
        nowMs: Number(state.snapshot?.generatedAtMs) || Date.now(),
      });
    }
  });
}

function attachRequestEvents(listEl) {
  listEl.addEventListener('pointerover', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const row = target.closest('.req-row[data-req-key]');
    if (!row) return;
    const reqKey = row.getAttribute('data-req-key');
    const key = `r:${reqKey}`;
    if (hoverInfo?.key === key) return;
    clearActiveHoverVisuals();
    row.classList.add('is-hovered');
    const r = renderedRequestsByKey.get(reqKey);
    if (!r) return;
    hoverInfo = { key, kind: 'request', reqKey, anchorEl: row };
    sendPopoverShow(row, {
      kind: 'request',
      request: r,
      nowMs: Number(state.snapshot?.generatedAtMs) || Date.now(),
    });
  });
}

provCardEl.addEventListener('pointerleave', () => {
  if (hoverInfo && (hoverInfo.kind === 'provider' || hoverInfo.kind === 'bucket')) {
    clearActiveHoverVisuals();
    hoverInfo = null;
    void invoke('float_popover_hide', { immediate: false }).catch(() => {});
  }
});

reqCardEl.addEventListener('pointerleave', () => {
  if (hoverInfo && hoverInfo.kind === 'request') {
    clearActiveHoverVisuals();
    hoverInfo = null;
    void invoke('float_popover_hide', { immediate: false }).catch(() => {});
  }
});

// ── Drag, Double-Click Toggle, Resize & Context Menu ──

function isDragZone(target) {
  if (!(target instanceof Element)) return false;
  if (target.closest('[data-edge], button, input, select, a')) return false;
  return Boolean(target.closest('#viewport'));
}

window.addEventListener('mousedown', (event) => {
  if (event.button !== 0 || state.config.locked) return;
  if (event.detail >= 2) return;
  if (!isDragZone(event.target)) return;
  hidePopover(true);
  void currentWindow.startDragging().catch(showTransientError);
});

viewportEl.addEventListener('dblclick', (event) => {
  const target = event.target;
  if (!(target instanceof Element)) return;
  if (target.closest('#capsule') || target.closest('.hud-head')) {
    event.preventDefault();
    hidePopover(true);
    void callSafe('float_toggle_capsule');
  }
});

document.querySelectorAll('[data-edge]').forEach((edge) => {
  edge.addEventListener('mousedown', (event) => {
    if (event.button !== 0 || state.config.locked) return;
    event.preventDefault();
    hidePopover(true);
    void currentWindow.startResizeDragging(edge.dataset.edge).catch(showTransientError);
  });
});

window.addEventListener('contextmenu', (event) => {
  event.preventDefault();
  hidePopover(true);
  void callSafe('float_menu');
});

let scrollHideLock = false;
window.addEventListener('scroll', () => {
  if (hoverInfo && !scrollHideLock) {
    scrollHideLock = true;
    hidePopover(true);
    requestAnimationFrame(() => { scrollHideLock = false; });
  }
}, { passive: true });

// ── Keyboard Shortcuts (focused only, instant zero-delay feedback) ──

function patchConfig(patch) {
  return callSafe('float_update_config', { patch }).then((updated) => {
    if (updated) {
      state.config = normalizeConfig(updated);
      render();
    }
  });
}

window.addEventListener('keydown', (event) => {
  if (event.isComposing || !document.hasFocus()) return;
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

  const hasMod = event.ctrlKey || event.metaKey;
  if (hasMod && ['+', '=', '-', '0'].includes(event.key)) {
    event.preventDefault();
    const nextSize = event.key === '0'
      ? 12
      : Math.min(32, Math.max(8, state.config.fontSize + (event.key === '-' ? -1 : 1)));
    markInstant();
    void patchConfig({ fontSize: nextSize });
    return;
  }

  if (event.ctrlKey || event.metaKey || event.altKey) return;

  if (event.key === 'Tab') {
    event.preventDefault();
    if (event.repeat) return;
    markInstant();
    hidePopover(true);
    const idx = SCOPE_ORDER.indexOf(state.config.scope);
    const delta = event.shiftKey ? -1 : 1;
    const nextScope = SCOPE_ORDER[(idx + delta + SCOPE_ORDER.length) % SCOPE_ORDER.length];
    void callSafe('float_set_scope', { scope: nextScope }).then((updated) => {
      if (updated) {
        state.config = normalizeConfig(updated);
        render();
      }
    });
    return;
  }

  if (event.shiftKey) return;
  const lower = event.key.toLowerCase();
  if (lower === 'l') {
    event.preventDefault();
    if (event.repeat) return;
    markInstant();
    void callSafe('float_toggle_lock').then((updated) => {
      if (updated) {
        state.config = normalizeConfig(updated);
        render();
      }
    });
  } else if (lower === 'm') {
    event.preventDefault();
    if (event.repeat) return;
    markInstant();
    hidePopover(true);
    const idx = VIEW_MODE_ORDER.indexOf(state.config.viewMode);
    const nextMode = VIEW_MODE_ORDER[(idx + 1) % VIEW_MODE_ORDER.length];
    void patchConfig({ viewMode: nextMode });
  } else if (lower === 's') {
    event.preventDefault();
    if (event.repeat) return;
    markInstant();
    hidePopover(true);
    void patchConfig({ reversed: !state.config.reversed });
  } else if (lower === 'c') {
    event.preventDefault();
    if (event.repeat) return;
    markInstant();
    hidePopover(true);
    void callSafe('float_toggle_capsule').then((updated) => {
      if (updated) {
        state.config = normalizeConfig(updated);
        render();
      }
    });
  }
});

let wheelDelta = 0;
window.addEventListener('wheel', (event) => {
  if (!(event.ctrlKey || event.metaKey)) return;
  event.preventDefault();
  wheelDelta += event.deltaY;
  if (Math.abs(wheelDelta) < 30) return;
  const down = wheelDelta > 0;
  wheelDelta = 0;
  markInstant();
  const nextSize = Math.min(32, Math.max(8, state.config.fontSize + (down ? -1 : 1)));
  void patchConfig({ fontSize: nextSize });
}, { passive: false });

document.addEventListener('visibilitychange', () => {
  document.body.classList.toggle('paused', document.hidden);
  if (document.hidden) hidePopover(true);
});

// ── Event-driven State Hydration (zero setInterval loops) ──

function applyFloatState(payload) {
  if (!payload || typeof payload !== 'object') return;
  if (payload.snapshot !== undefined) state.snapshot = payload.snapshot;
  if (payload.config) state.config = normalizeConfig(payload.config);
  if (typeof payload.connected === 'boolean') state.connected = payload.connected;
  if (typeof payload.hasToken === 'boolean') state.hasToken = payload.hasToken;
  if (payload.error !== undefined) state.error = payload.error;
  if (payload.probeStates && typeof payload.probeStates === 'object') state.probeStates = payload.probeStates;
  if (payload.generation != null) state.generation = payload.generation;
  if (typeof payload.macos === 'boolean') state.macos = payload.macos;
  render();
}

if (listen) {
  await listen('float-state', ({ payload }) => applyFloatState(payload));
  await listen('float-config', ({ payload }) => {
    if (payload) {
      state.config = normalizeConfig(payload);
      render();
    }
  });
  await listen('float-error', ({ payload }) => showTransientError(payload));
}

await document.fonts.load('12px Cascadia').catch(() => {});
document.body.classList.toggle('paused', document.hidden);

if (typeof ResizeObserver === 'function') {
  let prevWidth = viewportEl.clientWidth;
  const ro = new ResizeObserver(() => {
    if (viewportEl.clientWidth !== prevWidth) {
      prevWidth = viewportEl.clientWidth;
      scheduleBoundsSync(false);
    }
  });
  ro.observe(viewportEl);
}

const initial = await callSafe('float_state');
if (initial) applyFloatState(initial);
else render();
