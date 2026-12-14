/*
 * app-core.js — Burn-Rate Clock의 계산 엔진
 *
 * UI와 분리된 순수 함수만 모아 둔다. 단위 테스트(tests/unit.test.js)가
 * 이 파일만 불러다 쓰므로 DOM·localStorage·Date에 의존하지 않는다.
 *
 * 계산 기준
 *   1인 시간당 인건비 = 연봉 ÷ 연간 근무시간 × 가중치
 *   회의 비용(t초)     = Σ(1인 시간당 인건비) × t / 3600
 *   기본 연간 근무시간 2,080시간 = 주 40시간 × 52주
 *   가중치 1.0 = 순수 연봉, 1.3 = 4대보험·퇴직급여·간접비를 얹은 실제 인건비
 */

export const ANNUAL_HOURS_DEFAULT = 2080;
export const ANNUAL_HOURS_MIN = 1000;
export const ANNUAL_HOURS_MAX = 3000;

export const MULTIPLIER_PURE = 1.0;
export const MULTIPLIER_REAL = 1.3;

export const SALARY_MIN = 25_000_000;
export const SALARY_MAX = 200_000_000;
export const SALARY_STEP = 1_000_000;

export const COUNT_MAX = 40;
export const TARGET_MIN = 1;
export const TARGET_MAX = 480;

/** 직급별 기본값 — 상세 모드에서 그대로 쓰인다. */
export const ROLE_PRESETS = [
  { id: 'junior', label: '주니어', count: 2, salary: 40_000_000 },
  { id: 'senior', label: '시니어', count: 2, salary: 65_000_000 },
  { id: 'lead', label: '팀장', count: 1, salary: 85_000_000 },
  { id: 'exec', label: '임원', count: 0, salary: 130_000_000 },
];

/** 일상 품목 환산 기준 — guide.html의 표와 같은 값이어야 한다. */
export const ITEMS = [
  { id: 'americano', emoji: '☕', label: '아메리카노', price: 4_500 },
  { id: 'gimbap', emoji: '🍙', label: '김밥', price: 3_500 },
  { id: 'gukbap', emoji: '🍲', label: '국밥', price: 10_000 },
  { id: 'chicken', emoji: '🍗', label: '치킨', price: 22_000 },
  { id: 'movie', emoji: '🎬', label: '영화 관람', price: 15_000 },
  { id: 'book', emoji: '📚', label: '책', price: 18_000 },
];

export const DEFAULT_SETTINGS = {
  mode: 'simple',
  meetingName: '',
  count: 5,
  salary: 55_000_000,
  roles: ROLE_PRESETS.map((role) => ({ ...role })),
  annualHours: ANNUAL_HOURS_DEFAULT,
  multiplier: MULTIPLIER_REAL,
  targetMinutes: 30,
};

export function clamp(value, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

export function roundTo(n, step) {
  if (!step) return n;
  return Math.round(n / step) * step;
}

/** 저장된 값·입력값을 안전한 설정 객체로 정리한다. */
export function normalizeSettings(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const mode = source.mode === 'detail' ? 'detail' : 'simple';
  const multiplier = source.multiplier === undefined || source.multiplier === null || source.multiplier === ''
    ? DEFAULT_SETTINGS.multiplier
    : (Number(source.multiplier) >= MULTIPLIER_REAL - 0.001 ? MULTIPLIER_REAL : MULTIPLIER_PURE);
  const annualHours = clamp(source.annualHours ?? DEFAULT_SETTINGS.annualHours, ANNUAL_HOURS_MIN, ANNUAL_HOURS_MAX);

  return {
    mode,
    meetingName: typeof source.meetingName === 'string' ? source.meetingName.slice(0, 40) : '',
    count: Math.round(clamp(source.count ?? DEFAULT_SETTINGS.count, 0, COUNT_MAX)),
    salary: roundTo(clamp(source.salary ?? DEFAULT_SETTINGS.salary, SALARY_MIN, SALARY_MAX), SALARY_STEP),
    roles: normalizeRoles(source.roles),
    annualHours: Math.round(annualHours),
    multiplier,
    targetMinutes: Math.round(clamp(source.targetMinutes ?? DEFAULT_SETTINGS.targetMinutes, TARGET_MIN, TARGET_MAX)),
  };
}

export function normalizeRoles(raw) {
  const list = Array.isArray(raw) && raw.length ? raw : ROLE_PRESETS;
  return list.slice(0, 12).map((role, index) => ({
    id: typeof role?.id === 'string' && role.id ? role.id.slice(0, 24) : `role-${index}`,
    label: (typeof role?.label === 'string' && role.label.trim() ? role.label.trim() : `직급 ${index + 1}`).slice(0, 12),
    count: Math.round(clamp(role?.count ?? 0, 0, COUNT_MAX)),
    salary: roundTo(clamp(role?.salary ?? 50_000_000, SALARY_MIN, SALARY_MAX), SALARY_STEP),
  }));
}

/** 연봉 → 1인 시간당 인건비. */
export function hourlyRate(annualSalary, annualHours = ANNUAL_HOURS_DEFAULT, multiplier = MULTIPLIER_REAL) {
  const hours = clamp(annualHours, 1, 10_000);
  const m = Number.isFinite(Number(multiplier)) ? Number(multiplier) : MULTIPLIER_REAL;
  return (Number(annualSalary) || 0) * m / hours;
}

/**
 * 설정 → 회의 비용 모델.
 * people: [{label, count, salary, hourly, subtotal}] (인원 0인 직급은 subtotal 0)
 */
export function buildModel(settings) {
  const s = normalizeSettings(settings);
  const people = [];

  if (s.mode === 'simple') {
    const hourly = hourlyRate(s.salary, s.annualHours, s.multiplier);
    const count = s.count;
    if (count > 0) {
      people.push({
        label: '참석자',
        count,
        salary: s.salary,
        hourly,
        subtotal: hourly * count,
      });
    }
  } else {
    for (const role of s.roles) {
      if (role.count <= 0) continue;
      const hourly = hourlyRate(role.salary, s.annualHours, s.multiplier);
      people.push({
        label: role.label,
        count: role.count,
        salary: role.salary,
        hourly,
        subtotal: hourly * role.count,
      });
    }
  }

  const headcount = people.reduce((sum, p) => sum + p.count, 0);
  const totalHourly = people.reduce((sum, p) => sum + p.subtotal, 0);

  return {
    settings: s,
    people,
    headcount,
    totalHourly,
    ...burnRates(totalHourly),
    targetSeconds: s.targetMinutes * 60,
  };
}

/** 시간당 비용 → 초·분·시간당 소모액. */
export function burnRates(totalHourly) {
  const hourly = Number.isFinite(Number(totalHourly)) ? Number(totalHourly) : 0;
  return {
    perHour: hourly,
    perMinute: hourly / 60,
    perSecond: hourly / 3600,
  };
}

/** 흐른 초 동안 나간 돈. */
export function costAt(seconds, totalHourly) {
  const t = Number.isFinite(Number(seconds)) ? Math.max(0, Number(seconds)) : 0;
  const hourly = Number.isFinite(Number(totalHourly)) ? Number(totalHourly) : 0;
  return hourly * t / 3600;
}

/** 목표 대비 진행률 0~1 (초과해도 1에서 멈춘다). */
export function progress(seconds, targetSeconds) {
  const target = Math.max(Number(targetSeconds) || 0, 1);
  return clamp((Number(seconds) || 0) / target, 0, 1);
}

/** 초과분(초). 목표 전이면 음수. */
export function overrunSeconds(seconds, targetSeconds) {
  return (Number(seconds) || 0) - Math.max(Number(targetSeconds) || 0, 0);
}

/** 금액 → 천 단위 콤마 정수 문자열. */
export function formatWon(value) {
  const n = Math.max(0, Math.floor(Number(value) || 0));
  return n.toLocaleString('ko-KR');
}

/** 금액 → "₩12,345" */
export function withWon(value) {
  return `₩${formatWon(value)}`;
}

/** 작은 금액은 소수 한 자리까지(초당 단가 등). */
export function formatWonPrecise(value) {
  const n = Number(value) || 0;
  if (n >= 100) return formatWon(n);
  if (n >= 10) return `${(Math.floor(n * 10) / 10).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}`;
  return n.toLocaleString('ko-KR', { maximumFractionDigits: 1, minimumFractionDigits: 1 });
}

/** 초 → "MM:SS" (1시간 이상이면 "H:MM:SS") */
export function formatDuration(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, '0');
  if (h > 0) return `${h}:${pad(m)}:${pad(s)}`;
  return `${pad(m)}:${pad(s)}`;
}

/** 초 → "12분 34초" (영수증·문장용) */
export function formatDurationKo(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const parts = [];
  if (h) parts.push(`${h}시간`);
  if (m) parts.push(`${m}분`);
  if (s || !parts.length) parts.push(`${s}초`);
  return parts.join(' ');
}

/** 분 → "5,500만원" (슬라이더·설정 표시용) */
export function formatSalaryManwon(salary) {
  const manwon = Math.round((Number(salary) || 0) / 10_000);
  return `${manwon.toLocaleString('ko-KR')}만원`;
}

export function formatClockTime(date) {
  const d = date instanceof Date ? date : new Date(date);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 개수 표시: 10개 미만은 소수 한 자리로 실시간 감을 준다. */
export function formatCount(count) {
  const n = Number(count) || 0;
  if (n >= 100) return formatWon(n);
  if (n >= 10) return String(Math.floor(n));
  return (Math.floor(n * 10) / 10).toFixed(1);
}

/** 금액 → 품목별 개수. label은 품목 이름 그대로 두고, 화면용 문자열은 countText에 담는다. */
export function itemsBreakdown(cost, items = ITEMS) {
  const amount = Math.max(0, Number(cost) || 0);
  return items.map((item) => {
    const count = item.price > 0 ? amount / item.price : 0;
    return { ...item, count, countText: formatCount(count) };
  });
}

/**
 * 품목 표시 이름.
 * 이전 버전은 label에 이름 대신 개수 문자열("47")을 넣어 저장했다.
 * 그런 영수증도 id로 이름을 되살린다.
 */
export function itemLabel(item, items = ITEMS) {
  const catalog = Array.isArray(items) ? items : ITEMS;
  const known = catalog.find((candidate) => candidate && candidate.id === item?.id);
  if (known) return known.label;
  const label = typeof item?.label === 'string' ? item.label.trim() : '';
  return /^\d+(?:[.,]\d+)?$/.test(label) ? '' : label;
}

/** N분 줄이면 아끼는 돈. */
export function savingsForMinutes(totalHourly, minutes) {
  return (Number(totalHourly) || 0) * Math.max(0, Number(minutes) || 0) / 60;
}

/**
 * 회의 한 건의 요약(영수증)을 만든다.
 * input: {name, startedAt, endedAt, elapsedSeconds, model, targetSeconds}
 */
export function buildReceipt({ name, startedAt, endedAt, elapsedSeconds, totalHourly, headcount, people, targetSeconds, items = ITEMS }) {
  // 아주 짧은 회의도 0원으로 뭉개지지 않게 초를 소수로 유지하고,
  // 화면에 쓰는 시간 문자열에서만 내림한다.
  const seconds = Math.max(0, Number(elapsedSeconds) || 0);
  const cost = costAt(seconds, totalHourly);
  const over = seconds - Math.max(0, targetSeconds || 0);
  return {
    name: (name || '').trim() || '이름 없는 회의',
    targetSeconds: Math.max(0, Number(targetSeconds) || 0),
    startedAt: Number(startedAt) || null,
    endedAt: Number(endedAt) || Date.now(),
    seconds,
    duration: formatDurationKo(seconds),
    headcount: Number(headcount) || 0,
    people: (people || []).map((p) => ({ label: p.label, count: p.count })),
    totalHourly: Number(totalHourly) || 0,
    cost,
    overSeconds: over,
    overrun: over > 0,
    overrunCost: over > 0 ? costAt(over, totalHourly) : 0,
    items: itemsBreakdown(cost, items).map((item) => ({ id: item.id, label: item.label, emoji: item.emoji, count: item.count })),
  };
}

/** 영수증 → 슬랙·팀즈에 붙일 평문. */
export function receiptText(receipt, items = ITEMS) {
  const lines = [];
  const start = receipt.startedAt ? formatClockTime(new Date(receipt.startedAt)) : null;
  const end = receipt.endedAt ? new Date(receipt.endedAt) : new Date();
  const endTime = `${String(end.getHours()).padStart(2, '0')}:${String(end.getMinutes()).padStart(2, '0')}`;

  lines.push(`🧾 회의 영수증 — ${receipt.name}`);
  lines.push(start ? `${start} ~ ${endTime} · ${receipt.duration}` : `${formatClockTime(end)} 종료 · ${receipt.duration}`);
  lines.push(`참석 ${receipt.headcount}명 · 시간당 ₩${formatWon(receipt.totalHourly)}`);
  lines.push(`총 비용 ₩${formatWon(receipt.cost)}`);
  if (receipt.overrun) {
    lines.push(`목표 초과 +${formatDurationKo(receipt.overSeconds)} → ₩${formatWon(receipt.overrunCost)} 더 소모`);
  }
  const highlights = [...receipt.items]
    .filter((item) => item.count >= 1)
    .sort((a, b) => b.count - a.count)
    .slice(0, 3)
    .map((item) => ({ label: itemLabel(item, items), count: item.count }))
    .filter((row) => row.label)
    .map((row) => `${row.label} ×${formatCount(row.count)}`);
  if (highlights.length) lines.push(`환산: ${highlights.join(' · ')}`);
  lines.push('— Burn-Rate Clock · jjoljjol.github.io/burn-rate-clock');
  return lines.join('\n');
}

/** 저장된 JSON → 상태. 깨진 값은 기본값으로 되돌린다. */
export function parseStored(raw, now = Date.now()) {
  const empty = {
    settings: normalizeSettings(DEFAULT_SETTINGS),
    session: { status: 'idle', startedAt: null, accumulatedMs: 0, endedAt: null },
    receipt: null,
    history: [],
  };
  if (!raw) return empty;
  let data;
  try {
    data = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    return empty;
  }
  if (!data || typeof data !== 'object') return empty;

  const settings = normalizeSettings(data.settings);
  const rawSession = data.session && typeof data.session === 'object' ? data.session : {};
  const status = ['running', 'paused', 'ended'].includes(rawSession.status) ? rawSession.status : 'idle';
  let accumulatedMs = Math.max(0, Number(rawSession.accumulatedMs) || 0);
  let startedAt = Number.isFinite(Number(rawSession.startedAt)) ? Number(rawSession.startedAt) : null;

  // 실행 중에 저장된 경우, 새로고침으로 멈춘 것처럼 보이지 않게 벽시계로 메운다.
  if (status === 'running' && startedAt) {
    const gap = now - startedAt;
    if (gap > 0) {
      accumulatedMs += gap;
      startedAt = now;
    } else if (gap < 0) {
      // 저장된 시작 시각이 미래(기기 시계 변경·손상된 값)면 시간이 멈춘 채로 남는다.
      // 누적 시간은 그대로 두고 지금을 출발점으로 다시 잡는다.
      startedAt = now;
    }
  }
  if (status === 'idle' || status === 'ended') {
    startedAt = null;
  } else if (!startedAt) {
    startedAt = now;
  }

  const history = Array.isArray(data.history)
    ? data.history.filter((h) => h && typeof h === 'object' && Number.isFinite(Number(h.cost))).slice(0, 8)
    : [];

  return {
    settings,
    session: { status, startedAt, accumulatedMs, endedAt: Number(rawSession.endedAt) || null },
    receipt: data.receipt && typeof data.receipt === 'object' ? data.receipt : null,
    history,
  };
}
