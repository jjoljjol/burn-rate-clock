/*
 * app.js — Burn-Rate Clock의 화면과 상태
 *
 * 상태는 localStorage에만 저장한다. 서버로 보내는 값은 없다.
 * 시간은 벽시계(Date.now)로 세므로 백그라운드 탭에서도, 새로고침 뒤에도 이어진다.
 */

import {
  ANNUAL_HOURS_MAX,
  ANNUAL_HOURS_MIN,
  COUNT_MAX,
  ITEMS,
  SALARY_MAX,
  SALARY_MIN,
  TARGET_MAX,
  TARGET_MIN,
  buildModel,
  buildReceipt,
  clamp,
  costAt,
  formatClockTime,
  formatCount,
  formatDuration,
  formatDurationKo,
  formatSalaryManwon,
  formatWon,
  formatWonPrecise,
  itemLabel,
  itemsBreakdown,
  normalizeSettings,
  overrunSeconds,
  parseStored,
  progress,
  receiptText,
  savingsForMinutes,
  withWon,
} from './app-core.js';

const STORAGE_KEY = 'brc.v1';
const $ = (id) => document.getElementById(id);

/* ---------- 상태 ---------- */

function loadState() {
  let raw = null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch {
    raw = null;
  }
  return parseStored(raw);
}

let state = loadState();
let model = buildModel(state.settings);
let resetArmed = false;
let resetTimer = null;
let copyTimer = null;
let installEvent = null;

/* ---------- 요소 ---------- */

const el = {
  clock: $('clock'),
  cost: $('cost'),
  elapsed: $('elapsed'),
  targetLabel: $('target-label'),
  progress: $('progress'),
  progressFill: $('progress-fill'),
  overrun: $('overrun'),
  status: $('status'),
  meetingNameLabel: $('meeting-name-label'),
  rateSec: $('rate-sec'),
  rateMin: $('rate-min'),
  rateHour: $('rate-hour'),
  headcount: $('headcount'),
  hint: $('clock-hint'),
  btnStart: $('btn-start'),
  btnPause: $('btn-pause'),
  btnEnd: $('btn-end'),
  btnReset: $('btn-reset'),
  convertSummary: $('convert-summary'),
  convertFoot: $('convert-foot'),
  items: $('items'),
  savingsAmount: $('savings-amount'),
  savingsNote: $('savings-note'),
  savingsDay: $('savings-day'),
  savingsMonth: $('savings-month'),
  savingsYear: $('savings-year'),
  receipt: $('receipt'),
  receiptName: $('receipt-name'),
  receiptTime: $('receipt-time'),
  receiptDuration: $('receipt-duration'),
  receiptPeople: $('receipt-people'),
  receiptHourly: $('receipt-hourly'),
  receiptTarget: $('receipt-target'),
  receiptCost: $('receipt-cost'),
  receiptItems: $('receipt-items'),
  receiptNote: $('receipt-note'),
  btnCopy: $('btn-copy'),
  btnNew: $('btn-new'),
  copyStatus: $('copy-status'),
  historyList: $('history-list'),
  historyEmpty: $('history-empty'),
  btnClearHistory: $('btn-clear-history'),
  summary: $('summary-text'),
  btnInstall: $('btn-install'),
  modeButtons: [...document.querySelectorAll('[data-mode]')],
  multiplierButtons: [...document.querySelectorAll('[data-multiplier]')],
  simplePanel: $('simple-panel'),
  detailPanel: $('detail-panel'),
  countInput: $('count'),
  countMinus: $('count-minus'),
  countPlus: $('count-plus'),
  countChips: [...document.querySelectorAll('[data-count]')],
  salary: $('salary'),
  salaryOut: $('salary-out'),
  salaryChips: [...document.querySelectorAll('[data-salary]')],
  annualHours: $('annual-hours'),
  targetInput: $('target-minutes'),
  targetChips: [...document.querySelectorAll('[data-target]')],
  meetingName: $('meeting-name'),
  roles: $('roles'),
  btnAddRole: $('btn-add-role'),
};

/* ---------- 시간 ---------- */

function elapsedMs() {
  const s = state.session;
  if (s.status === 'running' && s.startedAt) {
    return s.accumulatedMs + Math.max(0, Date.now() - s.startedAt);
  }
  return Math.max(0, s.accumulatedMs);
}

const elapsedSeconds = () => elapsedMs() / 1000;

function hasProgress() {
  return elapsedMs() > 300 || state.session.status === 'running';
}

/* ---------- 저장 ---------- */

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      settings: state.settings,
      session: state.session,
      receipt: state.receipt,
      history: state.history,
    }));
  } catch {
    /* 저장 공간이 막혀 있어도 앱은 계속 동작한다. */
  }
}

/* ---------- 렌더 ---------- */

const cache = new Map();
function setText(node, value) {
  if (!node) return;
  if (cache.get(node) === value) return;
  cache.set(node, value);
  node.textContent = value;
}

function setAttr(node, name, value) {
  if (!node) return;
  const key = `${name}:${node.id || node.className}`;
  if (cache.get(key) === value) return;
  cache.set(key, value);
  node.setAttribute(name, value);
}

function viewState(over) {
  const s = state.session;
  if (s.status === 'ended') return 'ended';
  if (over) return 'over';
  if (s.status === 'running') return 'running';
  if (s.status === 'paused') return 'paused';
  return 'idle';
}

function render() {
  const secs = elapsedSeconds();
  const cost = costAt(secs, model.totalHourly);
  const targetSecs = model.targetSeconds;
  const sessionStatus = state.session.status;
  const over = secs > targetSecs && targetSecs > 0;
  const warning = over && sessionStatus !== 'ended';
  const view = viewState(warning);

  // 시계 카드
  setAttr(el.clock, 'data-state', view);
  setText(el.cost, formatWon(cost));
  setText(el.elapsed, formatDuration(secs));
  setText(el.meetingNameLabel, state.settings.meetingName.trim() || '이름 없는 회의');

  if (over) {
    setText(el.targetLabel, `${state.settings.targetMinutes}분 · ${formatDuration(secs - targetSecs)} 초과`);
  } else if (sessionStatus === 'idle' || sessionStatus === 'ended') {
    setText(el.targetLabel, `목표 ${state.settings.targetMinutes}분`);
  } else {
    setText(el.targetLabel, `목표 ${state.settings.targetMinutes}분 · ${formatDuration(targetSecs - secs)} 남음`);
  }

  const pct = progress(secs, targetSecs) * 100;
  el.progressFill.style.width = `${pct.toFixed(1)}%`;
  setAttr(el.progress, 'aria-valuenow', String(Math.round(pct)));

  if (warning) {
    el.overrun.hidden = false;
    const extra = overrunSeconds(secs, targetSecs);
    setText(el.overrun, `목표 ${state.settings.targetMinutes}분을 ${formatDurationKo(extra)} 넘겼습니다 · 그 사이 ${withWon(costAt(extra, model.totalHourly))} 더 나갔습니다.`);
  } else {
    el.overrun.hidden = true;
    setText(el.overrun, '');
  }

  // 상태 배지
  const statusMap = {
    idle: ['대기', 'idle'],
    running: ['진행 중', 'running'],
    paused: ['일시정지', 'paused'],
    over: ['목표 초과', 'over'],
    ended: ['종료', 'ended'],
  };
  const [statusText, statusKey] = statusMap[view];
  setText(el.status, statusText);
  setAttr(el.status, 'data-status', statusKey);

  // 단가
  setText(el.rateSec, `₩${formatWonPrecise(model.perSecond)}`);
  setText(el.rateMin, withWon(Math.round(model.perMinute)));
  setText(el.rateHour, withWon(Math.round(model.totalHourly)));
  setText(el.headcount, `${model.headcount}명`);

  // 환산 — item.label은 품목 이름, 화면에 찍는 개수는 countText
  const breakdown = itemsBreakdown(cost);
  for (const item of breakdown) {
    const node = el.items.querySelector(`[data-count-for="${item.id}"]`);
    if (node) setText(node, item.countText);
  }
  setText(el.convertSummary, cost >= 1 ? withWon(cost) : '아직 0원');
  const best = [...breakdown].sort((a, b) => b.count - a.count)[0];
  if (cost < 1) {
    setText(el.convertFoot, '아직 시작 전입니다. 시작을 누르면 개수가 함께 올라갑니다.');
  } else if (best && best.count >= 1) {
    setText(el.convertFoot, `지금까지의 회의비는 ${best.label} ${best.countText}개 값입니다.`);
  } else {
    setText(el.convertFoot, '아직 가장 싼 품목 한 개 값에도 못 미칩니다.');
  }

  // 15분 절약
  const saved15 = savingsForMinutes(model.totalHourly, 15);
  setText(el.savingsAmount, withWon(saved15));
  if (model.totalHourly <= 0) {
    setText(el.savingsNote, '참석자와 연봉을 먼저 정하면 절약액이 계산됩니다.');
  } else {
    setText(el.savingsNote, `${model.headcount}명이 15분 일찍 끝내면 이만큼이 남습니다. 회의를 줄이는 것이 가장 빠른 원가 절감입니다.`);
  }
  setText(el.savingsDay, withWon(saved15 * 3));
  setText(el.savingsMonth, withWon(saved15 * 3 * 20));
  setText(el.savingsYear, withWon(saved15 * 3 * 20 * 12));

  // 버튼
  renderControls(view, sessionStatus);

  // 요약
  if (model.headcount === 0) {
    setText(el.summary, '참석 인원이 0명입니다. 인원이나 직급별 인원을 넣어 주세요.');
  } else {
    setText(el.summary, `${model.headcount}명 · 시간당 ${withWon(Math.round(model.totalHourly))} · 분당 ${withWon(Math.round(model.perMinute))}`);
  }

  // 영수증·기록
  renderReceipt();
  renderHistory();
}

function renderControls(view, sessionStatus) {
  const modelReady = model.headcount > 0;
  const running = sessionStatus === 'running';
  const paused = sessionStatus === 'paused';
  const ended = sessionStatus === 'ended';

  // 지금 누를 수 있는 버튼만 남긴다. 진행 중에는 큰 시작 버튼이 자리를 비운다.
  el.btnStart.hidden = running;
  el.btnPause.hidden = !running;
  el.btnEnd.hidden = !(running || paused);

  if (sessionStatus === 'idle') {
    setText(el.btnStart, '회의 시작');
    el.btnStart.disabled = !modelReady;
  } else if (sessionStatus === 'paused') {
    setText(el.btnStart, '계속하기');
    el.btnStart.disabled = !modelReady;
  } else if (sessionStatus === 'ended') {
    setText(el.btnStart, '새 회의 시작');
    el.btnStart.disabled = !modelReady;
  } else {
    setText(el.btnStart, '진행 중');
    el.btnStart.disabled = true;
  }

  setText(el.btnPause, '일시정지');
  el.btnPause.disabled = !running;
  el.btnEnd.disabled = !(running || paused) || !modelReady;
  el.btnReset.disabled = !(running || paused || ended || elapsedMs() > 0);

  if (!modelReady) {
    setText(el.hint, '참석 인원이 0명이라 계산할 금액이 없습니다. 오른쪽 설정에서 인원을 넣어 주세요.');
  } else if (sessionStatus === 'running') {
    setText(el.hint, '설정을 바꾸면 진행 중인 금액도 새 기준으로 다시 계산됩니다. 새로고침해도 이어집니다.');
  } else if (view === 'over') {
    setText(el.hint, '목표 시간을 넘겼습니다. 지금 끝내면 이 금액에서 멈춥니다.');
  } else if (sessionStatus === 'ended') {
    setText(el.hint, '영수증을 복사해 공유하고, 새 회의를 시작할 수 있습니다.');
  } else {
    setText(el.hint, '참석 인원과 연봉을 고른 뒤 시작을 누르면, 0.1초마다 금액이 올라갑니다.');
  }
}

function renderReceipt() {
  const receipt = state.receipt;
  if (!receipt) {
    el.receipt.hidden = true;
    return;
  }
  el.receipt.hidden = false;
  setText(el.receiptName, receipt.name);
  const ended = new Date(receipt.endedAt || Date.now());
  const started = receipt.startedAt ? new Date(receipt.startedAt) : null;
  const endHm = `${String(ended.getHours()).padStart(2, '0')}:${String(ended.getMinutes()).padStart(2, '0')}`;
  setText(el.receiptTime, started ? `${formatClockTime(started)} ~ ${endHm}` : `${formatClockTime(ended)} 종료`);
  setText(el.receiptDuration, receipt.duration);
  const people = (receipt.people || []).map((p) => `${p.label} ${p.count}`).join(' · ');
  setText(el.receiptPeople, people ? `${receipt.headcount}명 (${people})` : `${receipt.headcount}명`);
  setText(el.receiptHourly, withWon(Math.round(receipt.totalHourly)));
  const receiptTargetMinutes = Math.round((receipt.targetSeconds || state.settings.targetMinutes * 60) / 60);
  setText(el.receiptTarget, `${receiptTargetMinutes}분`);
  setText(el.receiptCost, withWon(receipt.cost));
  el.receiptCost.classList.toggle('over', Boolean(receipt.overrun));

  // 예전에 저장된 영수증은 label에 개수가 들어 있으므로 id로 품목 이름을 되살린다.
  const items = [...(receipt.items || [])]
    .filter((item) => item.count >= 0.05)
    .sort((a, b) => b.count - a.count)
    .slice(0, 3)
    .map((item) => ({ label: itemLabel(item, ITEMS), count: item.count }))
    .filter((row) => row.label)
    .map((row) => `${row.label} ×${formatCount(row.count)}`);
  setText(el.receiptItems, items.length ? `오늘 쓴 돈을 바꾸면 — ${items.join(' · ')}` : '환산할 만큼 쌓이지 않았습니다.');

  if (receipt.overrun) {
    setText(el.receiptNote, `목표보다 ${formatDurationKo(receipt.overSeconds)} 길었고, 그 초과분에 ${withWon(receipt.overrunCost)}이 더 들어갔습니다.`);
  } else if (receipt.seconds === 0) {
    setText(el.receiptNote, '0초 회의. 이 정도면 아무것도 타지 않았습니다.');
  } else {
    const left = Math.max(0, (receipt.targetSeconds || 0) - receipt.seconds);
    setText(el.receiptNote, `목표 ${receiptTargetMinutes}분 안에서 끝났습니다. 남은 ${formatDurationKo(left)}은 팀의 시간입니다.`);
  }
}

function renderHistory() {
  const history = state.history || [];
  el.historyEmpty.hidden = history.length > 0;
  el.btnClearHistory.hidden = history.length === 0;
  if (!history.length) {
    el.historyList.textContent = '';
    return;
  }
  const html = history.map((item) => {
    const d = new Date(item.endedAt || Date.now());
    const date = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    return `<li class="history-item">
      <span class="history-name">${escapeHtml(item.name || '이름 없는 회의')}</span>
      <span class="history-cost">${withWon(item.cost)}</span>
      <span class="history-meta">${date} · ${escapeHtml(item.duration || formatDuration(item.seconds || 0))} · ${item.headcount || 0}명</span>
    </li>`;
  }).join('');
  el.historyList.innerHTML = html;
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

/* ---------- 회의 제어 ---------- */

function startMeeting() {
  state.receipt = null;
  state.session = { status: 'running', startedAt: Date.now(), accumulatedMs: 0, endedAt: null };
  save();
  render();
}

function resumeMeeting() {
  if (state.session.status !== 'paused') return;
  state.session.status = 'running';
  state.session.startedAt = Date.now();
  save();
  render();
}

function pauseMeeting() {
  if (state.session.status !== 'running') return;
  state.session.accumulatedMs = elapsedMs();
  state.session.startedAt = null;
  state.session.status = 'paused';
  save();
  render();
}

function endMeeting() {
  if (!(state.session.status === 'running' || state.session.status === 'paused')) return;
  const secs = elapsedSeconds();
  const endedAt = Date.now();
  const startedAtMs = state.session.startedAt
    ? state.session.startedAt - state.session.accumulatedMs
    : endedAt - state.session.accumulatedMs;

  const receipt = buildReceipt({
    name: state.settings.meetingName,
    startedAt: startedAtMs,
    endedAt,
    elapsedSeconds: secs,
    totalHourly: model.totalHourly,
    headcount: model.headcount,
    people: model.people,
    targetSeconds: model.targetSeconds,
    items: ITEMS,
  });

  state.session = { status: 'ended', startedAt: null, accumulatedMs: secs * 1000, endedAt };
  state.receipt = receipt;
  state.history = [receipt, ...(state.history || [])].slice(0, 8);
  save();
  render();

  if (typeof el.receipt.scrollIntoView === 'function') {
    el.receipt.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  setText(el.copyStatus, '');
}

function resetMeeting() {
  state.session = { status: 'idle', startedAt: null, accumulatedMs: 0, endedAt: null };
  state.receipt = null;
  clearResetArm();
  save();
  render();
}

function disarmReset() {
  resetArmed = false;
  el.btnReset.classList.remove('danger');
  setText(el.btnReset, '초기화');
  if (resetTimer) {
    clearTimeout(resetTimer);
    resetTimer = null;
  }
}

function clearResetArm() {
  disarmReset();
}

function armReset() {
  resetArmed = true;
  el.btnReset.classList.add('danger');
  setText(el.btnReset, '한 번 더 누르면 초기화');
  resetTimer = setTimeout(disarmReset, 4000);
}

el.btnStart.addEventListener('click', () => {
  if (model.headcount <= 0) return;
  if (state.session.status === 'paused') {
    resumeMeeting();
  } else if (state.session.status === 'ended') {
    startMeeting();
  } else if (state.session.status === 'idle') {
    startMeeting();
  }
});

el.btnPause.addEventListener('click', () => {
  if (state.session.status === 'running') pauseMeeting();
});

el.btnEnd.addEventListener('click', () => {
  endMeeting();
});

el.btnReset.addEventListener('click', () => {
  if (el.btnReset.disabled) return;
  if (hasProgress() && !resetArmed) {
    armReset();
    return;
  }
  resetMeeting();
});

el.btnNew.addEventListener('click', () => {
  startMeeting();
});

/* ---------- 복사 ---------- */

async function copyReceipt() {
  if (!state.receipt) return;
  const text = receiptText(state.receipt, ITEMS);
  let ok = false;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      ok = true;
    }
  } catch {
    ok = false;
  }
  if (!ok) {
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.top = '-1000px';
      document.body.appendChild(area);
      area.select();
      ok = document.execCommand('copy');
      document.body.removeChild(area);
    } catch {
      ok = false;
    }
  }
  setText(el.copyStatus, ok ? '복사했습니다. 슬랙·팀즈에 붙여 넣으세요.' : '복사가 막혔습니다. 브라우저 주소창 권한을 확인해 주세요.');
  if (copyTimer) clearTimeout(copyTimer);
  copyTimer = setTimeout(() => setText(el.copyStatus, ''), 3500);
}

el.btnCopy.addEventListener('click', copyReceipt);

/* ---------- 기록 지우기 ---------- */

el.btnClearHistory.addEventListener('click', () => {
  state.history = [];
  save();
  render();
});

/* ---------- 설정 ---------- */

function applySettings(patch, { rebuildRoles = false } = {}) {
  state.settings = normalizeSettings({ ...state.settings, ...patch });
  model = buildModel(state.settings);
  if (rebuildRoles) renderRoles();
  syncControls();
  render();
  save();
}

function syncControls() {
  const s = state.settings;
  const active = document.activeElement;

  for (const btn of el.modeButtons) {
    btn.setAttribute('aria-pressed', String(btn.dataset.mode === s.mode));
  }
  el.simplePanel.hidden = s.mode !== 'simple';
  el.detailPanel.hidden = s.mode !== 'detail';

  if (active !== el.countInput) el.countInput.value = String(s.count);
  if (active !== el.salary) el.salary.value = String(s.salary);
  el.salaryOut.textContent = formatSalaryManwon(s.salary);
  el.salary.style.setProperty('--fill', `${((s.salary - SALARY_MIN) / (SALARY_MAX - SALARY_MIN)) * 100}%`);

  if (active !== el.annualHours) el.annualHours.value = String(s.annualHours);
  if (active !== el.targetInput) el.targetInput.value = String(s.targetMinutes);
  if (active !== el.meetingName) el.meetingName.value = s.meetingName;

  for (const btn of el.multiplierButtons) {
    btn.setAttribute('aria-pressed', String(Number(btn.dataset.multiplier) === s.multiplier));
  }

  markChips(el.countChips, (btn) => Number(btn.dataset.count) === s.count);
  markChips(el.salaryChips, (btn) => Number(btn.dataset.salary) === s.salary);
  markChips(el.targetChips, (btn) => Number(btn.dataset.target) === s.targetMinutes);
}

function markChips(buttons, matches) {
  for (const btn of buttons) {
    btn.classList.toggle('is-active', matches(btn));
    btn.setAttribute('aria-pressed', String(matches(btn)));
  }
}

el.modeButtons.forEach((btn) => {
  btn.addEventListener('click', () => applySettings({ mode: btn.dataset.mode }, { rebuildRoles: btn.dataset.mode === 'detail' }));
});

el.meetingName.addEventListener('input', () => {
  state.settings.meetingName = el.meetingName.value.slice(0, 40);
  render();
  save();
});

el.countInput.addEventListener('input', () => {
  const value = el.countInput.value === '' ? 0 : Number(el.countInput.value);
  applySettings({ count: Math.round(clamp(value, 0, COUNT_MAX)) });
});

el.countMinus.addEventListener('click', () => {
  applySettings({ count: clamp(state.settings.count - 1, 0, COUNT_MAX) });
});
el.countPlus.addEventListener('click', () => {
  applySettings({ count: clamp(state.settings.count + 1, 0, COUNT_MAX) });
});

el.countChips.forEach((btn) => btn.addEventListener('click', () => {
  applySettings({ count: Number(btn.dataset.count) });
}));

el.salary.addEventListener('input', () => {
  applySettings({ salary: Number(el.salary.value) });
});
el.salaryChips.forEach((btn) => btn.addEventListener('click', () => {
  applySettings({ salary: Number(btn.dataset.salary) });
}));

el.annualHours.addEventListener('input', () => {
  const value = el.annualHours.value === '' ? state.settings.annualHours : Number(el.annualHours.value);
  applySettings({ annualHours: clamp(value, ANNUAL_HOURS_MIN, ANNUAL_HOURS_MAX) });
});
el.annualHours.addEventListener('change', () => {
  el.annualHours.value = String(state.settings.annualHours);
});

el.targetInput.addEventListener('input', () => {
  const value = el.targetInput.value === '' ? state.settings.targetMinutes : Number(el.targetInput.value);
  applySettings({ targetMinutes: clamp(value, TARGET_MIN, TARGET_MAX) });
});
el.targetInput.addEventListener('change', () => {
  el.targetInput.value = String(state.settings.targetMinutes);
});
el.targetChips.forEach((btn) => btn.addEventListener('click', () => {
  applySettings({ targetMinutes: Number(btn.dataset.target) });
}));

el.multiplierButtons.forEach((btn) => {
  btn.addEventListener('click', () => applySettings({ multiplier: Number(btn.dataset.multiplier) }));
});

/* ---------- 상세 모드 직급 ---------- */

function roleId() {
  return `role-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function renderRoles() {
  const roles = state.settings.roles;
  el.roles.innerHTML = roles.map((role) => `
    <div class="role-row" data-id="${escapeHtml(role.id)}">
      <input class="role-label" type="text" value="${escapeHtml(role.label)}" maxlength="12" aria-label="직급 이름" />
      <input class="role-count" type="number" min="0" max="${COUNT_MAX}" step="1" value="${role.count}" inputmode="numeric" aria-label="${escapeHtml(role.label)} 인원" />
      <input class="role-salary" type="number" min="${SALARY_MIN / 10000}" max="${SALARY_MAX / 10000}" step="100" value="${Math.round(role.salary / 10000)}" inputmode="numeric" aria-label="${escapeHtml(role.label)} 연봉(만원)" />
      <button class="role-del" type="button" aria-label="${escapeHtml(role.label)} 삭제">×</button>
    </div>`).join('');
}

function findRoleRow(target) {
  const row = target.closest('.role-row');
  if (!row) return null;
  return { row, id: row.dataset.id };
}

el.roles.addEventListener('input', (event) => {
  const found = findRoleRow(event.target);
  if (!found) return;
  const role = state.settings.roles.find((r) => r.id === found.id);
  if (!role) return;

  if (event.target.classList.contains('role-label')) {
    role.label = event.target.value.slice(0, 12);
  } else if (event.target.classList.contains('role-count')) {
    role.count = Math.round(clamp(event.target.value === '' ? 0 : Number(event.target.value), 0, COUNT_MAX));
  } else if (event.target.classList.contains('role-salary')) {
    const raw = event.target.value === '' ? null : Number(event.target.value) * 10000;
    if (raw === null) return;
    role.salary = clamp(raw, SALARY_MIN, SALARY_MAX);
  }
  model = buildModel(state.settings);
  render();
  save();
});

el.roles.addEventListener('change', (event) => {
  const found = findRoleRow(event.target);
  if (!found) return;
  if (event.target.classList.contains('role-count') || event.target.classList.contains('role-salary')) {
    applySettings({ roles: state.settings.roles });
  }
});

el.roles.addEventListener('click', (event) => {
  const found = findRoleRow(event.target);
  if (!found || !event.target.classList.contains('role-del')) return;
  if (state.settings.roles.length <= 1) {
    // 마지막 한 줄은 지우지 않고 인원만 0으로 만든다.
    state.settings.roles[0].count = 0;
    applySettings({ roles: state.settings.roles }, { rebuildRoles: true });
    return;
  }
  const roles = state.settings.roles.filter((r) => r.id !== found.id);
  applySettings({ roles }, { rebuildRoles: true });
});

el.btnAddRole.addEventListener('click', () => {
  const roles = [...state.settings.roles, {
    id: roleId(),
    label: '새 직급',
    count: 1,
    salary: 50_000_000,
  }];
  applySettings({ roles }, { rebuildRoles: true });
  const last = el.roles.lastElementChild;
  if (last) {
    const input = last.querySelector('.role-label');
    if (input) {
      input.focus();
      input.select();
    }
  }
});

/* ---------- 환산 카드 뼈대 ---------- */

function renderItems() {
  el.items.innerHTML = ITEMS.map((item) => `
    <li class="item">
      <span class="item-top"><span aria-hidden="true">${item.emoji}</span><span>${escapeHtml(item.label)}</span></span>
      <span class="item-count"><span data-count-for="${item.id}">0.0</span><small>개</small></span>
      <span class="item-price">${withWon(item.price)}</span>
    </li>`).join('');
}

/* ---------- PWA 설치 ---------- */

// important: beforeinstallprompt에서 preventDefault를 부르지 않는다.
// 그래야 크롬의 자동 설치 배너가 정상으로 뜨고, 사용자는 브라우저가 제안하는
// 시점에 설치할 수 있다. 아래 버튼은 이벤트가 잡혔을 때만 나타나는 보조 수단이다.
window.addEventListener('beforeinstallprompt', (event) => {
  installEvent = event;
  if (el.btnInstall) el.btnInstall.hidden = false;
});

el.btnInstall.addEventListener('click', async () => {
  if (!installEvent) {
    el.btnInstall.hidden = true;
    return;
  }
  try {
    await installEvent.prompt();
    await installEvent.userChoice;
  } catch {
    /* 사용자가 설치를 닫은 경우 */
  }
  installEvent = null;
  el.btnInstall.hidden = true;
});

window.addEventListener('appinstalled', () => {
  installEvent = null;
  if (el.btnInstall) el.btnInstall.hidden = true;
});

/* ---------- 시작 ---------- */

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') save();
});
window.addEventListener('pagehide', save);

renderItems();
renderRoles();
syncControls();
render();

// 0.1초마다 금액을 다시 그린다. 화면 밖 탭에서는 브라우저가 알아서 늦춘다.
setInterval(render, 100);

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  });
}

// 기본 설정을 처음 한 번 저장해, 새로고침 뒤에도 같은 화면이 나오게 한다.
document.documentElement.dataset.ready = 'true';

if (!window.sessionStorage.getItem('brc.booted')) {
  try {
    window.sessionStorage.setItem('brc.booted', '1');
  } catch { /* 무시 */ }
  save();
}
