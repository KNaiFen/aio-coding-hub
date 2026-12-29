import {
  AVAILABILITY_META,
  IQ_FINGERPRINT_DECISION_LABELS,
  IQ_JUDGE_MODE_LABELS,
  IQ_VERDICT_META,
  LIVE_PHASE_STEPS,
  buildOauthSegments,
  buildRequestTimingWaterfall,
  buildSpendSegments,
  clearNode,
  cliLabel,
  el,
  formatClockPoint,
  formatClockRange,
  formatCountdownUnix,
  formatCost,
  formatDuration,
  formatProbeSummary,
  formatTokens,
  getCompactionInfo,
  getHopOutcome,
  getIqRunCases,
  getProviderActiveRunLabel,
  getProviderCircuitText,
  getProviderIqBadge,
  getProviderRouteDescription,
  getRequestModelInfo,
  getRequestRateInfo,
  getRequestStatus,
  relativeTime,
  surfaceClassName,
} from './renderer.js';

const { invoke } = window.__TAURI__.core;
const listen = window.__TAURI__.event?.listen;

const stackEl = document.getElementById('popover-stack');
const wingEl = document.getElementById('outer-wing');
const inspectorEl = document.getElementById('inspector');

let isShown = false;
let currentSeq = 0;
let currentGeneration = 0;
let currentSide = 'left';
let currentSurface = 'dark';
let currentOpacity = 0.76;
let currentPayload = null;
let currentProbeStates = {};
let contentWrap = null;
let resizeRaf = 0;
let lastSentResize = null;
let contentResizeObserver = null;

function applyTheme(surface, opacity) {
  const surfCls = surfaceClassName(surface);
  const popAlpha = Math.min(0.95, Math.max(0.72, Number(opacity ?? 0.76) + 0.14)).toFixed(2);
  for (const node of [wingEl, inspectorEl]) {
    node.classList.remove('surf-dark', 'surf-light', 'surf-hud');
    node.classList.add('surface', surfCls);
    node.style.setProperty('--hud-alpha', popAlpha);
  }
  if (document.body.getAttribute('data-side') !== currentSide) {
    document.body.setAttribute('data-side', currentSide);
  }
}

function measurePopoverHeight() {
  const stackStyle = getComputedStyle(stackEl);
  const stackPadY = (parseFloat(stackStyle.paddingTop) || 0) + (parseFloat(stackStyle.paddingBottom) || 0);
  const stackGap = !wingEl.hidden ? (parseFloat(stackStyle.rowGap) || 6) : 0;
  // Use untransformed offsetHeight/scrollHeight so pop-enter scale(0.97) cannot under-report height.
  const wingH = !wingEl.hidden ? wingEl.offsetHeight + stackGap : 0;
  const insStyle = getComputedStyle(inspectorEl);
  const insPadY = (parseFloat(insStyle.paddingTop) || 0) + (parseFloat(insStyle.paddingBottom) || 0);
  const insBorders = (parseFloat(insStyle.borderTopWidth) || 0) + (parseFloat(insStyle.borderBottomWidth) || 0);
  const innerContentH = contentWrap ? contentWrap.offsetHeight + insPadY : 0;
  const insNaturalH = Math.max(inspectorEl.scrollHeight, innerContentH) + insBorders;
  // Add 2px safety margin so fractional Windows DPI scaling never clips the bottom row.
  return Math.max(1, Math.ceil(stackPadY + wingH + insNaturalH + 2));
}

function scheduleResize() {
  if (resizeRaf) cancelAnimationFrame(resizeRaf);
  const seq = currentSeq;
  resizeRaf = requestAnimationFrame(() => {
    resizeRaf = 0;
    if (!isShown || stackEl.hidden) return;
    const height = measurePopoverHeight();
    if (lastSentResize && lastSentResize.seq === seq && lastSentResize.height === height) return;
    lastSentResize = { seq, height };
    void invoke('float_popover_resize', { height, seq }).catch(() => {});
  });
}

function renderSegs(segs) {
  return el('span', { class: 'ins-v ins-v-wrap num' }, segs.map((s) => el('span', { class: 'ins-seg', text: s })));
}

function insRow(k, vNode, extraClass = '') {
  const val = typeof vNode === 'string' || typeof vNode === 'number'
    ? el('span', { class: `ins-v${extraClass ? ` ${extraClass}` : ''}`, text: String(vNode) })
    : vNode;
  return el('div', { class: 'ins-row' }, [
    el('span', { class: 'ins-k', text: k }),
    val,
  ]);
}

function renderWing(provider) {
  if (!provider) {
    wingEl.hidden = true;
    clearNode(wingEl);
    return;
  }
  const pid = String(provider.providerId);
  const ps = currentProbeStates[pid] || {};
  const activeRunLabel = getProviderActiveRunLabel(provider.iq);

  let probeLabel = '探活';
  let probeCls = 'h-act num';
  let probeDisabled = false;
  let probeTitle = '发起单次可用性探活';

  if (ps.probePending) {
    probeLabel = '探活中…';
    probeCls += ' busy';
    probeDisabled = true;
  } else if (ps.probeOk === true) {
    probeLabel = ps.probeLatencyMs != null ? `${ps.probeLatencyMs}ms` : '正常';
    probeCls += ' ok';
    probeTitle = formatProbeSummary(ps);
  } else if (ps.probeOk === false || ps.probeError) {
    probeLabel = ps.probeStatus != null ? `${ps.probeStatus}` : '失败';
    probeCls += ' err';
    probeTitle = formatProbeSummary(ps);
  }

  let iqLabel = '测降智';
  let iqCls = 'h-act iq-btn num';
  let iqDisabled = false;
  let iqTitle = '发起单次降智检测';

  if (activeRunLabel) {
    iqLabel = activeRunLabel;
    iqCls = 'h-act busy num';
    iqDisabled = true;
    iqTitle = '正在执行降智检测';
  } else if (ps.iqPending) {
    iqLabel = '排队中';
    iqCls = 'h-act busy num';
    iqDisabled = true;
    iqTitle = '降智检测已提交';
  } else if (ps.iqError) {
    iqLabel = '测降智';
    iqCls = 'h-act err num';
    iqTitle = String(ps.iqError);
  } else if (ps.iqMessage) {
    iqLabel = ps.iqMessage.length <= 8 ? ps.iqMessage : '已触发';
    iqCls = 'h-act ok num';
    iqTitle = String(ps.iqMessage);
  }

  const probeBtn = el('button', {
    class: probeCls,
    type: 'button',
    'data-act': 'probe',
    disabled: probeDisabled,
    title: probeTitle,
    text: probeLabel,
  });
  probeBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    currentProbeStates[pid] = { ...currentProbeStates[pid], probePending: true, probeError: null };
    renderCurrent(false);
    void invoke('float_probe_provider', {
      providerId: provider.providerId,
      generation: currentGeneration,
    }).catch((err) => {
      currentProbeStates[pid] = { ...currentProbeStates[pid], probePending: false, probeOk: false, probeError: String(err) };
      renderCurrent(false);
    });
  });

  const iqBtn = el('button', {
    class: iqCls,
    type: 'button',
    'data-act': 'iq',
    disabled: iqDisabled,
    title: iqTitle,
    text: iqLabel,
  });
  iqBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    currentProbeStates[pid] = { ...currentProbeStates[pid], iqPending: true, iqError: null, iqMessage: null };
    renderCurrent(false);
    void invoke('float_test_iq_provider', {
      providerId: provider.providerId,
      generation: currentGeneration,
    }).catch((err) => {
      currentProbeStates[pid] = { ...currentProbeStates[pid], iqPending: false, iqError: String(err) };
      renderCurrent(false);
    });
  });

  clearNode(wingEl);
  wingEl.appendChild(probeBtn);
  wingEl.appendChild(el('span', { class: 'h-sep' }));
  wingEl.appendChild(iqBtn);
  wingEl.hidden = false;
}

function buildFingerprintBlock(fp) {
  const matchMeta = fp.matchedExpected === true
    ? { label: '匹配预期', tone: 'var(--s-ok)' }
    : fp.matchedExpected === false
      ? { label: '与预期不符', tone: 'var(--s-iq-fail)' }
      : { label: '仅观测', tone: 'var(--s-info)' };
  const confText = fp.confidence != null && Number.isFinite(Number(fp.confidence))
    ? `${(Number(fp.confidence) * 100).toFixed(1)}%`
    : '—';
  const decisionLabel = IQ_FINGERPRINT_DECISION_LABELS[fp.decision] || fp.decision || '';
  const predicted = [fp.predictedModel, fp.predictedFamily].filter(Boolean).join(' · ') || '无匹配';
  const box = el('div', { class: 'iq-fp-box num' }, [
    el('div', { class: 'iq-fp-top' }, [
      el('span', { style: { color: matchMeta.tone }, text: `${matchMeta.label} · ${predicted}` }),
      el('span', { text: `${confText} (${fp.validSamples}/${fp.totalSamples})` }),
    ]),
  ]);
  if (decisionLabel || fp.expectedTarget) {
    const subParts = [];
    if (fp.expectedTarget) subParts.push(`预期 ${fp.expectedTarget}`);
    if (decisionLabel) subParts.push(decisionLabel);
    box.appendChild(el('div', { style: { color: 'var(--s-faint)' }, text: subParts.join(' · ') }));
  }
  const topK = Array.isArray(fp.topK) ? fp.topK.slice(0, 3) : [];
  if (topK.length > 0) {
    const useProb = topK.some((c) => c.probability != null && Number.isFinite(Number(c.probability)));
    for (let i = 0; i < topK.length; i += 1) {
      const c = topK[i];
      const valText = useProb && c.probability != null
        ? `${(Number(c.probability) * 100).toFixed(1)}%`
        : (Number.isFinite(Number(c.score)) ? Number(c.score).toFixed(2) : '—');
      const ratio = useProb && c.probability != null
        ? Math.max(0.04, Math.min(1, Number(c.probability)))
        : (i === 0 ? 1 : Math.max(0.18, 1 - i * 0.28));
      box.appendChild(el('div', { class: 'iq-fp-cand' }, [
        el('span', { class: 'iq-fp-cand-name', text: `${i + 1}. ${c.modelName || c.modelId}` }),
        el('span', { text: valText }),
        el('div', { class: 'iq-fp-bar' }, [
          el('span', { style: { transform: `scaleX(${ratio.toFixed(3)})`, opacity: i === 0 ? '1' : '0.45' } }),
        ]),
      ]));
    }
  }
  return box;
}

function buildIqCaseList(cases, testedModel) {
  if (!Array.isArray(cases) || cases.length === 0) return null;
  const list = el('div', { class: 'iq-case-list' });
  const normReq = testedModel ? String(testedModel).trim() : '';
  for (const item of cases) {
    const meta = IQ_VERDICT_META[item.verdict] || IQ_VERDICT_META.no_data;
    const scoreText = item.score != null && Number.isFinite(Number(item.score))
      ? `${Math.round(Number(item.score))}分`
      : '';
    const row = el('div', { class: 'iq-case-item' }, [
      el('div', { class: 'iq-case-hd' }, [
        el('span', { class: 'iq-case-name', text: item.caseName || '未命名题目' }),
        el('span', { class: 'iq-case-verdict num', style: { color: meta.tone } }, [
          el('span', { text: meta.label }),
          scoreText ? el('span', { text: scoreText }) : null,
        ]),
      ]),
    ]);
    const metaParts = [];
    const jm = IQ_JUDGE_MODE_LABELS[item.judgeMode];
    if (jm) metaParts.push(jm);
    if (item.finishReason && ['length', 'max_tokens', 'max_output_tokens'].includes(String(item.finishReason).toLowerCase())) {
      metaParts.push(`截断(${item.finishReason})`);
    }
    const respModel = item.responseModel ? String(item.responseModel).trim() : '';
    const modelMismatch = Boolean(respModel && normReq && respModel !== normReq);
    if (modelMismatch) {
      metaParts.push(`实际响应模型: ${respModel}`);
    }
    if (metaParts.length > 0) {
      row.appendChild(el('div', {
        class: 'iq-case-meta num',
        style: modelMismatch ? { color: 'var(--s-warn)' } : null,
        text: metaParts.join(' · '),
      }));
    }
    if (item.fingerprint) {
      row.appendChild(buildFingerprintBlock(item.fingerprint));
    }
    if (item.reason) {
      row.appendChild(el('div', { class: 'iq-case-reason', text: item.reason }));
    }
    list.appendChild(row);
  }
  return list;
}

function buildProviderView(payload) {
  const p = payload.provider;
  const nowMs = Number(payload.nowMs) || Date.now();
  const ps = currentProbeStates[String(p.providerId)] || null;
  const authLabel = p.authKind === 'oauth' ? 'OAuth' : 'API Key';
  const circuit = getProviderCircuitText(p, nowMs);
  const spendSegs = buildSpendSegments(p);
  const oauthSegs = buildOauthSegments(p, nowMs);

  const root = el('div');
  root.appendChild(el('div', { class: 'ins-hd' }, [
    el('span', { class: 'ins-title', text: p.providerName || `Provider ${p.providerId}` }),
    el('span', { class: 'ins-sub num', text: `${cliLabel(p.cliKey)} · ${authLabel}` }),
  ]));

  const sec1 = el('div', { class: 'ins-sec' }, [
    insRow('路由状态', getProviderRouteDescription(p, nowMs)),
    insRow('熔断器', el('span', { class: 'ins-v num', style: { color: circuit.tone }, text: circuit.full })),
    insRow('消费限额', renderSegs(spendSegs)),
    oauthSegs ? insRow('OAuth 配额', renderSegs(oauthSegs)) : null,
  ]);
  root.appendChild(sec1);

  const sec2 = el('div', { class: 'ins-sec' }, [
    insRow('最近探活', formatProbeSummary(ps, nowMs), 'num'),
  ]);
  if (p.iq) {
    const activeLabel = getProviderActiveRunLabel(p.iq);
    const latestRun = getIqRunCases(p.iq, p.iq.latestRunId);
    const iqBadge = getProviderIqBadge({ ...p, iq: { ...p.iq, activeRun: null } });
    const testedModel = latestRun?.testedModel || p.iq.latestModel || '';
    const finishedAt = latestRun?.finishedAtMs ?? p.iq.latestFinishedAtMs;
    const headRight = [
      iqBadge ? iqBadge.text : '暂无样本',
      testedModel || null,
      finishedAt != null ? relativeTime(finishedAt, nowMs) : null,
    ].filter(Boolean).join(' · ');
    sec2.appendChild(insRow('智商测试', el('span', {
      class: 'ins-v num',
      style: iqBadge ? { color: iqBadge.tone } : { color: 'var(--s-muted)' },
      text: headRight,
    })));
    if (activeLabel) {
      const runText = p.iq.activeRun?.testedModel
        ? `${activeLabel} · ${p.iq.activeRun.testedModel}`
        : activeLabel;
      sec2.appendChild(insRow('当前测试', el('span', { class: 'ins-v num', style: { color: 'var(--s-warn)' }, text: runText })));
    }
    const caseList = buildIqCaseList(latestRun?.cases, testedModel);
    if (caseList) sec2.appendChild(caseList);
  }
  if (ps?.iqError) {
    sec2.appendChild(el('div', { class: 'ins-note', style: { color: 'var(--s-err)' }, text: `降智请求失败：${ps.iqError}` }));
  } else if (ps?.iqMessage) {
    sec2.appendChild(el('div', { class: 'ins-note', style: { color: 'var(--s-ok)' }, text: ps.iqMessage }));
  }
  root.appendChild(sec2);
  return root;
}

function buildBucketView(payload) {
  const p = payload.provider;
  const av = payload.availabilityBucket || {};
  const iqB = payload.iqBucket || null;
  const hours = Number(payload.hours) || 12;
  const bucketCount = Number(payload.bucketCount) || 36;
  const nowMs = Number(payload.nowMs) || Date.now();

  const avMeta = AVAILABILITY_META[av.state] || AVAILABILITY_META.no_data;
  const okN = Number(av.successCount) || 0;
  const failN = Number(av.failureCount) || 0;
  const total = okN + failN;
  const rate = total > 0 ? `${((okN / total) * 100).toFixed(1)}%` : '—';

  const root = el('div');
  root.appendChild(el('div', { class: 'ins-hd' }, [
    el('span', { class: 'ins-title', text: p.providerName || `Provider ${p.providerId}` }),
    el('span', { class: 'ins-sub num', text: formatClockRange(av.startAtMs, av.endAtMs) }),
  ]));

  root.appendChild(el('div', { class: 'ins-sec' }, [
    el('div', { class: 'ins-row-split' }, [
      el('span', { style: { color: avMeta.tone }, text: `可用性 · ${avMeta.label}` }),
      el('span', { class: 'num', style: { color: 'var(--s-muted)' }, text: `成功率 ${rate}` }),
    ]),
    el('div', { class: 'ins-row-split num', style: { color: 'var(--s-muted)' } }, [
      el('span', null, [
        '请求成功 ',
        el('span', { style: { color: 'var(--s-ok)' }, text: String(okN) }),
        ' · 失败 ',
        el('span', { style: { color: 'var(--s-err)' }, text: String(failN) }),
      ]),
      el('span', { text: `${bucketCount}格 / ${hours}h` }),
    ]),
  ]));

  if (iqB) {
    const verdict = iqB.effectiveVerdict || 'no_data';
    const meta = IQ_VERDICT_META[verdict] || IQ_VERDICT_META.no_data;
    const modeLabel = verdict !== 'no_data' ? (iqB.isCarryForward ? '（延续）' : '（实测）') : '';
    const scoreText = iqB.latestScore != null && Number.isFinite(Number(iqB.latestScore))
      ? `${Math.round(Number(iqB.latestScore))} 分`
      : '—';
    const bucketRun = verdict !== 'no_data' && iqB.latestRunId != null
      ? getIqRunCases(p.iq, iqB.latestRunId)
      : null;
    const testedModel = verdict !== 'no_data' ? (bucketRun?.testedModel || p.iq?.latestModel || '') : '';
    const iqSec = el('div', { class: 'ins-sec' }, [
      el('div', { class: 'ins-row-split' }, [
        el('span', { style: { color: meta.tone }, text: `智商 · ${meta.label}${modeLabel}` }),
        el('span', { class: 'num', style: { color: meta.tone }, text: scoreText }),
      ]),
    ]);
    const subBits = [];
    if (testedModel) subBits.push(testedModel);
    if (bucketRun?.finishedAtMs != null) {
      const clock = formatClockPoint(bucketRun.finishedAtMs);
      if (clock) subBits.push(`${clock} 实测`);
    }
    if (p.iq?.isQuarantined && (verdict === 'fail' || iqB.isCarryForward)) {
      const cd = formatCountdownUnix(p.iq.quarantineExpiresAtUnix, nowMs);
      subBits.push(cd ? `隔离剩余 ${cd}` : '隔离中');
    }
    if (subBits.length > 0) {
      iqSec.appendChild(el('div', { class: 'ins-note num', style: { color: 'var(--s-faint)' }, text: subBits.join(' · ') }));
    }
    const caseList = buildIqCaseList(bucketRun?.cases, testedModel);
    if (caseList) iqSec.appendChild(caseList);
    root.appendChild(iqSec);
  }
  return root;
}

function buildRequestWaterfallNode(r, isActive) {
  if (isActive && r.livePhase) {
    const idx = LIVE_PHASE_STEPS.findIndex((step) => step.id === r.livePhase);
    if (idx >= 0) {
      return el('div', { class: 'live-phase-strip' }, LIVE_PHASE_STEPS.map((step, i) => {
        const cls = `live-phase-step${i < idx ? ' is-done' : ''}${i === idx ? ' is-current' : ''}`;
        const barStyle = i <= idx
          ? { background: step.color, opacity: i === idx ? '1' : '0.45' }
          : null;
        return el('span', { class: cls }, [
          el('i', { style: barStyle }),
          el('span', { text: step.label }),
        ]);
      }));
    }
  }

  const wf = buildRequestTimingWaterfall(r);
  if (!wf.segments.length || !wf.totalMs || wf.totalMs <= 0) return null;

  const bar = el('div', { class: 'wf-bar', 'aria-label': '请求各阶段耗时分布' }, wf.segments.map((seg) => el('span', {
    class: 'wf-seg',
    title: `${seg.label} ${formatDuration(seg.durationMs)}`,
    style: {
      left: `${((100 * seg.startMs) / wf.totalMs).toFixed(2)}%`,
      width: `${((100 * seg.durationMs) / wf.totalMs).toFixed(2)}%`,
      background: seg.color,
    },
  })));

  const legend = el('div', { class: 'wf-legend num' }, wf.segments.map((seg) => el('div', { class: 'wf-item' }, [
    el('span', { class: 'wf-label' }, [
      el('span', { class: 'wf-dot', style: { background: seg.color } }),
      el('span', { text: seg.label }),
    ]),
    el('span', { class: 'wf-val', text: formatDuration(seg.durationMs) }),
  ])));

  return el('div', { class: 'wf-wrap' }, [bar, legend]);
}

function buildRequestView(payload) {
  const r = payload.request;
  const nowMs = Number(payload.nowMs) || Date.now();
  const st = getRequestStatus(r);
  const modelInfo = getRequestModelInfo(r);
  const comp = getCompactionInfo(r);
  const rateInfo = getRequestRateInfo(r);
  const timeText = st.isActive ? '进行中' : relativeTime(r.createdAtMs, nowMs);

  const root = el('div');
  root.appendChild(el('div', { class: 'ins-hd' }, [
    el('span', { class: 'ins-title num', style: { color: st.tone }, text: st.detail }),
    el('span', { class: 'ins-sub num', text: timeText }),
  ]));

  const sec1 = el('div', { class: 'ins-sec' }, [
    insRow('模型', modelInfo.display, 'num'),
    modelInfo.policyLabel ? insRow('路由规则', modelInfo.policyLabel) : null,
    insRow('目录 / 会话', `${r.folderName || '无目录'} · ${r.sessionReuse ? '会话复用' : '新会话'}`, 'num'),
    comp ? insRow('上下文压缩', el('span', { class: 'ins-v', style: { color: 'var(--s-info)' }, text: comp.detail })) : null,
    r.errorCode ? insRow('错误码', el('span', { class: 'ins-v num', style: { color: 'var(--s-err)' }, text: String(r.errorCode) })) : null,
  ]);
  root.appendChild(sec1);

  const durText = r.durationMs != null ? formatDuration(r.durationMs) : '—';
  const ttfbText = r.ttfbMs != null ? formatDuration(r.ttfbMs) : '—';
  const costText = r.costUsd != null ? formatCost(r.costUsd) : (st.isActive ? '计费中' : '—');
  const u = r.usage || null;
  const inText = u?.inputTokens != null ? formatTokens(u.inputTokens) : '—';
  const outText = u?.outputTokens != null ? formatTokens(u.outputTokens) : '—';
  const cacheRText = u?.cacheReadTokens != null ? formatTokens(u.cacheReadTokens) : '—';
  const cacheWText = u?.cacheCreationTokens != null ? formatTokens(u.cacheCreationTokens) : '—';

  const waterfallNode = buildRequestWaterfallNode(r, st.isActive);
  const sec2 = el('div', { class: 'ins-sec' }, [
    waterfallNode,
    el('div', { class: 'ins-grid-2 num' }, [
      insRow('总耗时', durText),
      insRow('首字', ttfbText),
      insRow('速率', el('span', { class: 'ins-v', style: rateInfo.rate != null ? { color: 'var(--s-ok)' } : null, text: rateInfo.spaced })),
      insRow('费用', costText),
    ]),
    el('div', { class: 'ins-row num', style: { marginTop: '4px', fontSize: '10.5px' } }, [
      el('span', { class: 'ins-k', text: 'Token' }),
      el('span', { class: 'ins-v', text: `入 ${inText} · 出 ${outText}` }),
    ]),
    el('div', { class: 'ins-row num', style: { marginTop: '2px', fontSize: '10.5px' } }, [
      el('span', { class: 'ins-k', text: '缓存' }),
      el('span', { class: 'ins-v', text: `读 ${cacheRText} · 写 ${cacheWText}` }),
    ]),
  ]);
  root.appendChild(sec2);

  const hops = Array.isArray(r.route) ? r.route : [];
  if (hops.length > 0) {
    const sec3 = el('div', { class: 'ins-sec' }, [
      el('div', { class: 'ins-k', style: { fontSize: '10px', marginBottom: '2px' }, text: '路由链路' }),
      ...hops.map((hop, idx) => {
        const out = getHopOutcome(hop, st.isActive);
        return el('div', { class: 'ins-hop num' }, [
          el('span', { text: `${idx + 1}. ${hop.providerName || '未知'}` }),
          el('span', { style: { color: out.tone }, text: out.text }),
        ]);
      }),
    ]);
    root.appendChild(sec3);
  }
  return root;
}

function renderCurrent(animateSwap = false) {
  if (!currentPayload || !currentPayload.kind) {
    stackEl.hidden = true;
    isShown = false;
    return;
  }

  applyTheme(currentSurface, currentOpacity);

  const isProviderOrBucket = currentPayload.kind === 'provider' || currentPayload.kind === 'bucket';
  renderWing(isProviderOrBucket ? currentPayload.provider : null);

  let bodyNode = null;
  if (currentPayload.kind === 'provider' && currentPayload.provider) {
    bodyNode = buildProviderView(currentPayload);
  } else if (currentPayload.kind === 'bucket' && currentPayload.provider) {
    bodyNode = buildBucketView(currentPayload);
  } else if (currentPayload.kind === 'request' && currentPayload.request) {
    bodyNode = buildRequestView(currentPayload);
  }

  if (!bodyNode) {
    stackEl.hidden = true;
    isShown = false;
    return;
  }

  if (!contentWrap) {
    contentWrap = el('div', { class: 'inspector-content' });
    inspectorEl.appendChild(contentWrap);
    if (typeof ResizeObserver === 'function' && !contentResizeObserver) {
      contentResizeObserver = new ResizeObserver(() => {
        if (isShown && !stackEl.hidden) scheduleResize();
      });
      contentResizeObserver.observe(contentWrap);
      contentResizeObserver.observe(wingEl);
    }
  }
  clearNode(contentWrap);
  contentWrap.appendChild(bodyNode);
  if (!isShown || animateSwap) {
    inspectorEl.scrollTop = 0;
  }

  if (!isShown) {
    // First appearance: origin-aware entrance animation.
    isShown = true;
    stackEl.hidden = false;
    stackEl.classList.remove('pop-enter');
    void stackEl.offsetWidth;
    stackEl.classList.add('pop-enter');
  } else if (animateSwap) {
    // Instant 0ms data swap with quiet opacity transition.
    contentWrap.classList.add('is-swapping');
    requestAnimationFrame(() => {
      requestAnimationFrame(() => contentWrap?.classList.remove('is-swapping'));
    });
  }

  scheduleResize();
}

stackEl.addEventListener('pointerenter', () => {
  void invoke('float_popover_pin', { pinned: true }).catch(() => {});
});

stackEl.addEventListener('pointerleave', () => {
  void invoke('float_popover_pin', { pinned: false }).catch(() => {});
});

if (listen) {
  await listen('float-popover-update', ({ payload }) => {
    if (!payload || typeof payload !== 'object') return;
    const prevKey = currentPayload
      ? `${currentPayload.kind}:${currentPayload.provider?.providerId ?? ''}:${currentPayload.bucketIndex ?? ''}:${currentPayload.request?.key ?? ''}`
      : '';
    currentSeq = Number(payload.seq) || currentSeq + 1;
    if (payload.generation != null) currentGeneration = payload.generation;
    if (payload.side === 'left' || payload.side === 'right') currentSide = payload.side;
    if (payload.surface) currentSurface = payload.surface;
    if (payload.opacity != null) currentOpacity = Number(payload.opacity);
    if (payload.probeStates && typeof payload.probeStates === 'object') {
      currentProbeStates = { ...payload.probeStates };
    }
    currentPayload = payload.payload || null;
    const nextKey = currentPayload
      ? `${currentPayload.kind}:${currentPayload.provider?.providerId ?? ''}:${currentPayload.bucketIndex ?? ''}:${currentPayload.request?.key ?? ''}`
      : '';
    renderCurrent(isShown && prevKey !== nextKey);
  });

  await listen('float-popover-clear', () => {
    isShown = false;
    currentPayload = null;
    lastSentResize = null;
    stackEl.hidden = true;
    stackEl.classList.remove('pop-enter');
    inspectorEl.scrollTop = 0;
    clearNode(wingEl);
    if (contentWrap) clearNode(contentWrap);
  });

  await listen('float-state', ({ payload }) => {
    if (!payload || typeof payload !== 'object') return;
    if (payload.probeStates && typeof payload.probeStates === 'object') {
      currentProbeStates = { ...payload.probeStates };
    }
    if (payload.generation != null) currentGeneration = payload.generation;
    if (isShown && currentPayload && (currentPayload.kind === 'provider' || currentPayload.kind === 'bucket')) {
      // Refresh provider IQ activeRun & probeState in place without disturbing layout animations.
      const items = payload.snapshot?.providers?.available ? payload.snapshot.providers.value?.items : null;
      if (Array.isArray(items)) {
        const updated = items.find((item) => String(item.providerId) === String(currentPayload.provider?.providerId));
        if (updated) currentPayload = { ...currentPayload, provider: updated };
      }
      renderCurrent(false);
    }
  });
}

await document.fonts.load('12px Cascadia').catch(() => {});
if (isShown && !stackEl.hidden) scheduleResize();
