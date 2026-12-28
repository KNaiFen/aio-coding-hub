import {
  DEFAULT_CONFIG,
  HOTKEY_ACTIONS,
  buildPreviewSnapshot,
  buildProviderSubParts,
  clearNode,
  effectiveSurface,
  el,
  formatCostShort,
  formatDuration,
  formatShortcutDisplay,
  formatTokens,
  getCapsuleRate,
  getCompactionInfo,
  getDisplayBuckets,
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
  keyboardEventToShortcut,
  normalizeConfig,
  orderAndSliceProviders,
  scopeLabel,
  surfaceClassName,
  syncDualStrip,
} from './renderer.js';

const { invoke } = window.__TAURI__.core;
const listen = window.__TAURI__.event?.listen;

const byId = (id) => document.getElementById(id);
const tabs = [...document.querySelectorAll('[role=tab]')];

let config = normalizeConfig(DEFAULT_CONFIG);
let hotkeysStatus = {};
let isMac = false;
let recordingAction = null;
let debounceTimer = null;
let pendingPatch = {};

function selectTab(tab, focus = false) {
  for (const item of tabs) {
    const selected = item === tab;
    item.setAttribute('aria-selected', String(selected));
    item.tabIndex = selected ? 0 : -1;
    byId(item.getAttribute('aria-controls')).hidden = !selected;
  }
  if (focus) tab.focus();
  if (tab.id === 'customize-tab') renderPreview();
}

for (const [index, tab] of tabs.entries()) {
  tab.addEventListener('click', () => selectTab(tab));
  tab.addEventListener('keydown', (event) => {
    const next = event.key === 'Home' ? 0
      : event.key === 'End' ? tabs.length - 1
        : event.key === 'ArrowRight' ? (index + 1) % tabs.length
          : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : -1;
    if (next >= 0) {
      event.preventDefault();
      selectTab(tabs[next], true);
    }
  });
}

function setFeedback(id, message = '', state = '') {
  const target = byId(id);
  target.textContent = message;
  target.className = id === 'customize-error'
    ? `feedback inline-feedback${state ? ` ${state}` : ''}`
    : `feedback${state ? ` ${state}` : ''}`;
}

function setRangeProgress(input, min, max, value) {
  const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
  input.style.setProperty('--progress', `${Math.max(0, Math.min(100, pct)).toFixed(1)}%`);
}

function syncControls() {
  document.querySelectorAll('[data-seg]').forEach((group) => {
    const key = group.dataset.seg;
    const currentVal = String(config[key]);
    group.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.val === currentVal));
    });
  });

  const opacityPct = Math.round(config.opacity * 100);
  byId('opacity').value = String(opacityPct);
  byId('opacity-value').value = `${opacityPct}%`;
  setRangeProgress(byId('opacity'), 0, 100, opacityPct);

  byId('fontSize').value = String(config.fontSize);
  byId('font-down').disabled = config.fontSize <= 8;
  byId('font-up').disabled = config.fontSize >= 32;

  const sidePct = Math.round(config.sideRatio * 100);
  byId('sideRatio').value = String(sidePct);
  byId('sideRatio-value').value = `${sidePct}%`;
  setRangeProgress(byId('sideRatio'), 30, 70, sidePct);
  const canSplit = config.viewMode === 'stack' || config.viewMode === 'side';
  byId('swap-order').disabled = !canSplit;
  byId('sideRatio').disabled = config.viewMode !== 'side';
  byId('side-ratio-row').hidden = config.viewMode !== 'side';

  byId('providerCount').value = String(config.providerCount);
  byId('providerCount-value').value = `${config.providerCount} 个`;
  setRangeProgress(byId('providerCount'), 1, 20, config.providerCount);

  byId('stripRatioPct').value = String(config.stripRatioPct);
  byId('stripRatioPct-value').value = `${config.stripRatioPct}%`;
  setRangeProgress(byId('stripRatioPct'), 30, 62, config.stripRatioPct);

  byId('requestCount').value = String(config.requestCount);
  byId('requestCount-value').value = `${config.requestCount} 条`;
  setRangeProgress(byId('requestCount'), 1, 50, config.requestCount);

  byId('capsule').checked = config.capsule;
  byId('pinAbnormal').checked = config.pinAbnormal;
  byId('alwaysOnTop').checked = config.alwaysOnTop;
  byId('locked').checked = config.locked;
  byId('clickThrough').checked = config.clickThrough;

  document.querySelectorAll('[data-field]').forEach((chip) => {
    const key = chip.dataset.field;
    chip.setAttribute('aria-pressed', String(Boolean(config.fields[key])));
  });

  syncHotkeysUi();
  renderPreview();
}

function syncHotkeysUi() {
  for (const { key } of HOTKEY_ACTIONS) {
    const btn = document.querySelector(`[data-hotkey-rec="${key}"]`);
    const clearBtn = document.querySelector(`[data-hotkey-clear="${key}"]`);
    const statusEl = document.querySelector(`[data-hotkey-status="${key}"]`);
    const combo = config.hotkeys?.[key] || null;
    const isRec = recordingAction === key;
    if (btn) {
      const display = isRec ? '请按下组合键…' : formatShortcutDisplay(combo, isMac);
      btn.classList.toggle('is-recording', isRec);
      btn.classList.toggle('is-bound', Boolean(combo) && !isRec);
      btn.textContent = display;
      btn.title = isRec ? '请按下组合键，Esc 取消' : display;
    }
    if (clearBtn) {
      clearBtn.hidden = !combo || isRec;
    }
    if (statusEl) {
      const st = hotkeysStatus?.[key];
      statusEl.className = 'hotkey-status';
      if (isRec) {
        statusEl.textContent = '录入中';
        statusEl.classList.add('is-recording');
      } else if (!combo) {
        statusEl.textContent = '';
      } else if (st?.error) {
        statusEl.textContent = st.error;
        statusEl.classList.add('is-error');
      } else if (st?.registered) {
        statusEl.textContent = '已生效';
        statusEl.classList.add('is-ok');
      } else {
        statusEl.textContent = '';
      }
    }
  }
}

function stopRecording(resume = true) {
  if (!recordingAction) return;
  recordingAction = null;
  syncHotkeysUi();
  if (resume) {
    void invoke('float_hotkeys_suspend', { suspended: false })
      .then((status) => {
        if (status && typeof status === 'object') {
          hotkeysStatus = status;
          syncHotkeysUi();
        }
      })
      .catch(() => {});
  }
}

function startRecording(action) {
  if (recordingAction === action) {
    stopRecording(true);
    return;
  }
  const alreadyRecording = Boolean(recordingAction);
  recordingAction = action;
  setFeedback('customize-error', '');
  syncHotkeysUi();
  if (!alreadyRecording) {
    void invoke('float_hotkeys_suspend', { suspended: true }).catch(() => {});
  }
}

function buildPreviewHead(snap) {
  const f = config.fields;
  if (!(f.headConcurrency || f.headCli || f.headCost || f.headTokens)) return null;
  const left = el('div', { class: 'pv-head-l' }, [
    f.headConcurrency ? el('span', { class: 'pv-dot' }) : null,
    f.headConcurrency ? el('span', { class: 'num', text: String(snap.activeInferenceCount) }) : null,
    f.headCli ? el('span', { style: { color: 'var(--s-muted)' }, text: scopeLabel(config.scope) }) : null,
  ]);
  const right = el('div', { class: 'pv-head-r num' }, [
    f.headCost ? el('span', { text: formatCostShort(snap.today.value.costUsd) }) : null,
    f.headTokens ? el('span', { style: { color: 'var(--s-muted)', fontSize: '0.9em' }, text: formatTokens(snap.today.value.totalTokens) }) : null,
  ]);
  return el('div', { class: 'pv-head' }, [left, right]);
}

function renderPreview() {
  const host = byId('preview-host');
  const stage = byId('preview-stage');
  clearNode(host);

  const surf = effectiveSurface(config);
  const surfCls = surfaceClassName(surf);
  stage.classList.toggle('light-wall', surf === 'light');

  const snap = buildPreviewSnapshot(config.scope, config.bucketCount);
  const f = config.fields;
  const styleVars = {
    '--hud-alpha': config.opacity.toFixed(2),
    '--hud-fs': `${Math.min(14, Math.max(10, config.fontSize))}px`,
    '--strip-w': `${config.stripRatioPct}%`,
    '--side-first': `${config.sideRatio.toFixed(2)}fr`,
    '--side-second': `${(1 - config.sideRatio).toFixed(2)}fr`,
  };

  if (config.capsule) {
    const primary = getPrimaryCapsuleProvider(snap);
    const cap = el('div', { class: `pv-surface ${surfCls} pv-capsule`, style: styleVars });
    cap.appendChild(el('span', { class: 'pv-dot' }));
    cap.appendChild(el('span', { class: 'num', text: String(snap.activeInferenceCount) }));
    cap.appendChild(el('span', { style: { width: '1px', height: '10px', background: 'var(--s-line)' } }));
    const lbl = [];
    if (f.capCli) lbl.push(scopeLabel(config.scope));
    if (primary) lbl.push(primary.providerName);
    cap.appendChild(el('span', { style: { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }, text: lbl.join(' · ') }));
    if (f.capStrip && primary) {
      const strip = el('span');
      const disp = getDisplayBuckets(primary, 12);
      syncDualStrip(strip, disp.buckets, { showDual: f.provDual, hasIq: disp.hasIq, denseThreshold: 99 });
      cap.appendChild(strip);
    }
    if (f.capSpeed) {
      const r = getCapsuleRate(snap);
      if (r) cap.appendChild(el('span', { class: 'num', style: { color: 'var(--s-ok)', flexShrink: '0' }, text: r }));
    }
    if (f.capCost) {
      cap.appendChild(el('span', { class: 'num', style: { color: 'var(--s-muted)', flexShrink: '0' }, text: formatCostShort(snap.today.value.costUsd) }));
    }
    host.appendChild(cap);
    return;
  }

  const showProv = config.viewMode !== 'requests';
  const showReq = config.viewMode !== 'providers';
  const group = el('div', { class: `pv-group${config.viewMode === 'side' ? ' layout-side' : ''}`, style: styleVars });

  const provItems = orderAndSliceProviders(snap.providers.value.items, { ...config, providerCount: Math.min(config.providerCount, 3) });
  const provCard = el('div', { class: `pv-surface ${surfCls} pv-card` });
  if (showProv && (!showReq || !config.reversed)) {
    const head = buildPreviewHead(snap);
    if (head) provCard.appendChild(head);
  }
  const provList = el('div', { class: 'pv-list' });
  for (const p of provItems) {
    const row = el('div', { class: 'pv-prov-row' });
    const top = el('div', { class: `pv-prov-top${f.provStrip ? '' : ' no-strip'}` });
    const iq = f.provIqBadge ? getProviderIqBadge(p) : null;
    top.appendChild(el('div', { class: 'pv-prov-id' }, [
      f.provRank ? el('span', { class: 'num', style: { color: 'var(--s-faint)', fontSize: '0.82em' }, text: `#${p.routeRank}` }) : null,
      p.preferred ? el('span', { style: { color: 'var(--s-ok)', fontSize: '0.8em' }, text: '★' }) : null,
      el('span', { class: 'pv-prov-name', text: p.providerName }),
      iq ? el('span', { class: `pv-iq ${iq.cls} num`, text: iq.text }) : null,
    ]));
    if (f.provStrip) {
      const strip = el('span');
      const disp = getDisplayBuckets(p, config.bucketCount);
      syncDualStrip(strip, disp.buckets, { showDual: f.provDual, hasIq: disp.hasIq, denseThreshold: 20 });
      top.appendChild(strip);
    }
    const badge = getProviderStateBadge(p);
    top.appendChild(el('span', { class: 'num', style: { fontSize: '0.8em', color: badge.tone, whiteSpace: 'nowrap' }, text: badge.text }));
    row.appendChild(top);

    const sub = buildProviderSubParts(p, f);
    if (sub.left || sub.right) {
      row.appendChild(el('div', { class: 'pv-prov-sub num' }, [
        el('span', { text: sub.left }),
        el('span', { text: sub.right }),
      ]));
    }
    const meter = f.provMeter ? getProviderMeter(p) : null;
    if (meter) {
      row.appendChild(el('div', { class: 'pv-meter' }, [
        el('span', { style: { transform: `scaleX(${meter.ratio.toFixed(3)})`, backgroundColor: meter.color } }),
      ]));
    }
    provList.appendChild(row);
  }
  provCard.appendChild(provList);

  const reqAll = [...snap.activeRequests.value, ...snap.recentRequests.value].slice(0, Math.min(config.requestCount, 2));
  const reqCard = el('div', { class: `pv-surface ${surfCls} pv-card` });
  if (showReq && (!showProv || config.reversed)) {
    const head = buildPreviewHead(snap);
    if (head) reqCard.appendChild(head);
  }
  const reqList = el('div', { class: 'pv-list' });
  for (const r of reqAll) {
    const st = getRequestStatus(r);
    const mi = getRequestModelInfo(r);
    const comp = f.reqCompaction ? getCompactionInfo(r) : null;
    const rt = f.reqRoute ? getRouteSummaryCompact(r) : '';
    const timing = getRequestTimingMs(r);
    const rate = getRequestRateInfo(r);
    const spd = st.isActive
      ? (timing != null ? formatDuration(timing) : '—')
      : `${timing != null ? formatDuration(timing) : '—'}${rate.short ? ` · ${rate.short}` : ''}`;

    const leftMeta = [r.providerName];
    if (f.reqFolder && r.folderName) leftMeta.push(r.folderName);
    if (comp) leftMeta.push(comp.label);
    if (rt && (rt !== '直连' || !st.isActive)) leftMeta.push(rt);

    const rightTop = st.isActive
      ? (f.reqSpeed ? spd : '进行中')
      : (f.reqCost && r.costUsd != null ? formatCostShort(r.costUsd) : st.short);

    const rRow = el('div', { class: 'pv-req-row', style: { '--st': st.tone } }, [
      el('div', { class: 'pv-req-top num' }, [
        el('span', { class: 'pv-req-model', text: f.reqRewrite ? mi.display : mi.plain }),
        el('span', { style: { flexShrink: '0', fontSize: '0.88em', color: st.isActive ? 'var(--s-ok)' : '' }, text: rightTop }),
      ]),
      el('div', { class: 'pv-req-meta num' }, [
        el('span', { class: 'pv-req-meta-l', text: leftMeta.join(' · ') }),
        el('span', { style: { flexShrink: '0' }, text: st.isActive ? (f.reqRoute ? rt : '') : (f.reqSpeed ? spd : st.short) }),
      ]),
    ]);
    if (f.reqTokens && r.usage) {
      const c = getRequestCacheTokens(r.usage);
      rRow.appendChild(el('div', { class: 'pv-req-toks num', text: `I ${formatTokens(r.usage.inputTokens)} · O ${formatTokens(r.usage.outputTokens)} · C ${c != null ? formatTokens(c) : '—'}` }));
    }
    reqList.appendChild(rRow);
  }
  reqCard.appendChild(reqList);

  const first = config.reversed ? reqCard : provCard;
  const second = config.reversed ? provCard : reqCard;
  if ((config.reversed && showReq) || (!config.reversed && showProv)) group.appendChild(first);
  if ((config.reversed && showProv) || (!config.reversed && showReq)) group.appendChild(second);

  host.appendChild(group);
}

function mergePatch(patch) {
  const next = { ...config, ...patch };
  if (patch.fields) {
    next.fields = { ...config.fields, ...patch.fields };
    pendingPatch = { ...pendingPatch, ...patch, fields: { ...(pendingPatch.fields || {}), ...patch.fields } };
  } else if (patch.hotkeys) {
    next.hotkeys = { ...config.hotkeys, ...patch.hotkeys };
    pendingPatch = { ...pendingPatch, ...patch, hotkeys: { ...(pendingPatch.hotkeys || {}), ...patch.hotkeys } };
  } else {
    pendingPatch = { ...pendingPatch, ...patch };
  }
  config = normalizeConfig(next);
}

async function flushPatch() {
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  const patch = pendingPatch;
  pendingPatch = {};
  if (Object.keys(patch).length === 0) return;
  try {
    const updated = await invoke('float_update_config', { patch });
    if (updated && Object.keys(pendingPatch).length === 0) {
      config = normalizeConfig(updated);
      syncControls();
    }
    setFeedback('customize-error', '');
  } catch (err) {
    setFeedback('customize-error', String(err));
    const res = await invoke('float_settings').catch(() => null);
    if (res?.config && Object.keys(pendingPatch).length === 0) {
      config = normalizeConfig(res.config);
      if (res.hotkeysStatus) hotkeysStatus = res.hotkeysStatus;
      syncControls();
    }
  }
}

function commitPatch(patch, debounced = false) {
  mergePatch(patch);
  syncControls();
  if (!debounced) {
    void flushPatch();
    return;
  }
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => { void flushPatch(); }, 120);
}

// ── Bind Customize Controls ──

document.querySelectorAll('[data-seg]').forEach((group) => {
  const key = group.dataset.seg;
  group.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = key === 'bucketCount' ? Number(btn.dataset.val) : btn.dataset.val;
      commitPatch({ [key]: val });
    });
  });
});

byId('swap-order').addEventListener('click', () => {
  commitPatch({ reversed: !config.reversed });
});

byId('opacity').addEventListener('input', (e) => {
  commitPatch({ opacity: Number(e.target.value) / 100 }, true);
});
byId('sideRatio').addEventListener('input', (e) => {
  commitPatch({ sideRatio: Number(e.target.value) / 100 }, true);
});
byId('providerCount').addEventListener('input', (e) => {
  commitPatch({ providerCount: Number(e.target.value) }, true);
});
byId('stripRatioPct').addEventListener('input', (e) => {
  commitPatch({ stripRatioPct: Number(e.target.value) }, true);
});
byId('requestCount').addEventListener('input', (e) => {
  commitPatch({ requestCount: Number(e.target.value) }, true);
});

for (const [id, delta] of [['font-down', -1], ['font-up', 1]]) {
  byId(id).addEventListener('click', () => {
    const next = Math.min(32, Math.max(8, config.fontSize + delta));
    commitPatch({ fontSize: next });
  });
}

byId('fontSize').addEventListener('change', (e) => {
  const next = Math.min(32, Math.max(8, Math.round(Number(e.target.value) || 12)));
  commitPatch({ fontSize: next });
});

for (const key of ['capsule', 'pinAbnormal', 'alwaysOnTop', 'locked', 'clickThrough']) {
  byId(key).addEventListener('change', (e) => {
    commitPatch({ [key]: e.target.checked });
  });
}

document.querySelectorAll('[data-field]').forEach((chip) => {
  const key = chip.dataset.field;
  chip.addEventListener('click', () => {
    commitPatch({ fields: { [key]: !config.fields[key] } });
  });
});

// ── Bind Global Hotkey Recorders ──

document.querySelectorAll('[data-hotkey-rec]').forEach((btn) => {
  const action = btn.dataset.hotkeyRec;
  btn.addEventListener('click', () => startRecording(action));
});

document.querySelectorAll('[data-hotkey-clear]').forEach((btn) => {
  const action = btn.dataset.hotkeyClear;
  btn.addEventListener('click', () => {
    if (recordingAction) stopRecording(true);
    commitPatch({ hotkeys: { [action]: null } });
  });
});

window.addEventListener('keydown', (event) => {
  if (!recordingAction) return;
  event.preventDefault();
  event.stopPropagation();
  if (event.repeat || event.isComposing) return;

  const action = recordingAction;
  if (event.key === 'Escape') {
    stopRecording(true);
    return;
  }
  if (
    (event.key === 'Backspace' || event.key === 'Delete') &&
    !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey
  ) {
    stopRecording(false);
    void invoke('float_update_config', { patch: { hotkeys: { [action]: null } } })
      .then((updated) => {
        if (updated) config = normalizeConfig(updated);
        setFeedback('customize-error', '');
        return invoke('float_hotkeys_suspend', { suspended: false });
      })
      .then((status) => {
        if (status && typeof status === 'object') hotkeysStatus = status;
        syncControls();
      })
      .catch((err) => {
        setFeedback('customize-error', String(err));
        void invoke('float_hotkeys_suspend', { suspended: false }).catch(() => {});
        syncControls();
      });
    return;
  }

  const parsed = keyboardEventToShortcut(event);
  if (parsed.ignore) return;
  if (!parsed.ok) {
    setFeedback('customize-error', parsed.reason);
    return;
  }

  const conflict = HOTKEY_ACTIONS.find(
    ({ key }) => key !== action && config.hotkeys?.[key] === parsed.combo,
  );
  if (conflict) {
    setFeedback('customize-error', `快捷键 ${formatShortcutDisplay(parsed.combo, isMac)} 与「${conflict.label}」冲突`);
    return;
  }

  stopRecording(false);
  void invoke('float_update_config', { patch: { hotkeys: { [action]: parsed.combo } } })
    .then((updated) => {
      if (updated) config = normalizeConfig(updated);
      setFeedback('customize-error', '');
      return invoke('float_hotkeys_suspend', { suspended: false });
    })
    .then((status) => {
      if (status && typeof status === 'object') hotkeysStatus = status;
      syncControls();
    })
    .catch((err) => {
      setFeedback('customize-error', String(err));
      void invoke('float_hotkeys_suspend', { suspended: false }).catch(() => {});
      syncControls();
    });
}, true);

window.addEventListener('blur', () => {
  if (recordingAction) stopRecording(true);
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && recordingAction) stopRecording(true);
});

// ── Bind Connection Form ──

byId('token-visibility').addEventListener('click', () => {
  const input = byId('token');
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  const btn = byId('token-visibility');
  const label = show ? '隐藏令牌' : '显示令牌';
  btn.setAttribute('aria-label', label);
  btn.setAttribute('aria-pressed', String(show));
  btn.title = label;
  btn.firstElementChild.className = `icon ${show ? 'eye-off' : 'eye'}`;
});

byId('connection').addEventListener('input', () => setFeedback('connection-error'));
byId('connection').addEventListener('submit', async (event) => {
  event.preventDefault();
  byId('connection-fields').disabled = true;
  byId('connect-label').textContent = '正在连接';
  setFeedback('connection-error', '正在验证连接…', 'pending');
  try {
    await invoke('float_connect', {
      ip: byId('ip').value.trim(),
      port: Number(byId('port').value),
      token: byId('token').value.trim(),
    });
    byId('token').value = '';
    byId('token').placeholder = '已安全保存';
    byId('connection-state').textContent = '已配置';
    byId('connection-state').classList.add('configured');
    setFeedback('connection-error', '已连接', 'success');
  } catch (error) {
    setFeedback('connection-error', String(error));
  } finally {
    byId('connection-fields').disabled = false;
    byId('connect-label').textContent = '测试并保存连接';
  }
});

// ── Initial Load & Live External Sync ──

async function load() {
  try {
    const res = await invoke('float_settings');
    config = normalizeConfig(res.config);
    hotkeysStatus = res.hotkeysStatus || {};
    isMac = Boolean(res.macos);
    byId('ip').value = config.ip;
    byId('port').value = String(config.port);
    byId('token').placeholder = res.hasToken ? '已安全保存' : '输入访问令牌';
    byId('connection-state').textContent = res.hasToken ? '已配置' : '未配置';
    byId('connection-state').classList.toggle('configured', Boolean(res.hasToken));
    setFeedback('connection-error', res.error || '');
    syncControls();
    if (!res.hasToken || res.error) selectTab(byId('connection-tab'));
    else selectTab(byId('customize-tab'));
  } catch (error) {
    setFeedback('connection-error', String(error));
    selectTab(byId('connection-tab'));
  } finally {
    byId('customize-fields').disabled = false;
    byId('connection-fields').disabled = false;
  }
}

if (listen) {
  await listen('float-config', ({ payload }) => {
    if (!payload || Object.keys(pendingPatch).length > 0) return;
    config = normalizeConfig(payload);
    syncControls();
  });
  await listen('float-hotkeys', ({ payload }) => {
    if (!payload || typeof payload !== 'object') return;
    hotkeysStatus = payload;
    syncHotkeysUi();
  });
}

await document.fonts.load('12px Cascadia').catch(() => {});
await load();
