/*
 * unit.test.js — app-core.js 단위 테스트 (브라우저에서 실행)
 * 실행: python3 scripts/test_unit.py
 */
import {
  ANNUAL_HOURS_MAX,
  ANNUAL_HOURS_MIN,
  DEFAULT_SETTINGS,
  ITEMS,
  buildModel,
  buildReceipt,
  burnRates,
  clamp,
  costAt,
  formatCount,
  formatDuration,
  formatDurationKo,
  formatSalaryManwon,
  formatWon,
  formatWonPrecise,
  hourlyRate,
  itemLabel,
  itemsBreakdown,
  normalizeRoles,
  normalizeSettings,
  overrunSeconds,
  parseStored,
  progress,
  receiptText,
  savingsForMinutes,
  withWon,
} from '../app-core.js';

const results = { passed: 0, failed: 0, failures: [], cases: [] };

function test(name, fn) {
  try {
    fn();
    results.passed += 1;
    results.cases.push({ name, ok: true });
  } catch (err) {
    results.failed += 1;
    results.failures.push({ name, message: String(err && err.message ? err.message : err) });
    results.cases.push({ name, ok: false });
  }
}

function eq(actual, expected, label = '') {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label} expected ${e}, got ${a}`);
}

function near(actual, expected, tolerance = 0.01, label = '') {
  if (Math.abs(Number(actual) - Number(expected)) > tolerance) {
    throw new Error(`${label} expected ≈${expected}, got ${actual}`);
  }
}

function ok(value, label = '') {
  if (!value) throw new Error(`${label} expected truthy, got ${value}`);
}

/* ---------- 1. 시간당 인건비 ---------- */

test('hourlyRate: 5,500만원 · 2,080시간 · 1.3배 = 34,375원', () => {
  near(hourlyRate(55_000_000, 2080, 1.3), 34_375, 0.001);
});

test('hourlyRate: 1.0배는 순수 연봉 ÷ 시간', () => {
  near(hourlyRate(55_000_000, 2080, 1.0), 26_442.3077, 0.001);
});

test('hourlyRate: 연간 근무시간이 1,920이면 단가가 올라간다', () => {
  const a = hourlyRate(55_000_000, 2080, 1.3);
  const b = hourlyRate(55_000_000, 1920, 1.3);
  ok(b > a, '1920시간 단가 > 2080시간 단가');
  near(b, 37_239.583, 0.01);
});

test('hourlyRate: 0시간·0연봉에도 NaN이 나오지 않는다', () => {
  ok(Number.isFinite(hourlyRate(55_000_000, 0, 1.3)), '0시간 방어');
  eq(hourlyRate(0, 2080, 1.3), 0);
  ok(Number.isFinite(hourlyRate(NaN, 2080, 1.3)));
});

/* ---------- 2. 팀 비용 모델 ---------- */

test('buildModel 간편: 5명 · 5,500만원 · 1.3배', () => {
  const m = buildModel({ mode: 'simple', count: 5, salary: 55_000_000, annualHours: 2080, multiplier: 1.3 });
  eq(m.headcount, 5);
  near(m.totalHourly, 171_875, 0.001);
  near(m.perMinute, 2_864.583, 0.01);
  near(m.perSecond, 47.743, 0.01);
  eq(m.people.length, 1);
  eq(m.people[0].count, 5);
});

test('buildModel 간편: 0명이면 비용이 0이고 나눗셈 오류가 없다', () => {
  const m = buildModel({ mode: 'simple', count: 0, salary: 55_000_000 });
  eq(m.headcount, 0);
  eq(m.totalHourly, 0);
  eq(m.perSecond, 0);
  eq(m.people.length, 0);
});

test('buildModel 상세: 직급 4종 8명 = 시간당 359,375원', () => {
  const m = buildModel({
    mode: 'detail',
    annualHours: 2080,
    multiplier: 1.3,
    roles: [
      { id: 'exec', label: '임원', count: 1, salary: 130_000_000 },
      { id: 'lead', label: '팀장', count: 2, salary: 85_000_000 },
      { id: 'senior', label: '시니어', count: 3, salary: 65_000_000 },
      { id: 'junior', label: '주니어', count: 2, salary: 40_000_000 },
    ],
  });
  eq(m.headcount, 8);
  near(m.totalHourly, 359_375, 0.001);
  near(m.perMinute, 5_989.583, 0.01);
  eq(m.people.length, 4);
});

test('buildModel 상세: 인원 0인 직급은 목록에서 빠진다', () => {
  const m = buildModel({
    mode: 'detail',
    roles: [
      { id: 'a', label: 'A', count: 0, salary: 80_000_000 },
      { id: 'b', label: 'B', count: 1, salary: 50_000_000 },
    ],
  });
  eq(m.headcount, 1);
  eq(m.people.length, 1);
  eq(m.people[0].label, 'B');
});

test('buildModel: 가중치를 1.0으로 바꾸면 정확히 1/1.3이 된다', () => {
  const real = buildModel({ mode: 'simple', count: 3, salary: 60_000_000, multiplier: 1.3 });
  const pure = buildModel({ mode: 'simple', count: 3, salary: 60_000_000, multiplier: 1.0 });
  near(pure.totalHourly / real.totalHourly, 1 / 1.3, 0.0001);
});

/* ---------- 3. 누적 금액 ---------- */

test('costAt: 30분 · 시간당 171,875원 = 85,937.5원', () => {
  near(costAt(1800, 171_875), 85_937.5, 0.001);
});

test('costAt: 0초·음수는 0원', () => {
  eq(costAt(0, 171_875), 0);
  eq(costAt(-30, 171_875), 0);
});

test('costAt: 0.1초 단위로도 값이 나온다', () => {
  near(costAt(0.1, 171_875), 4.774, 0.001);
});

test('costAt: 시간당 비용이 0이면 항상 0원', () => {
  eq(costAt(9999, 0), 0);
});

test('burnRates: 초·분·시간 단가가 같은 비율', () => {
  const r = burnRates(360_000);
  eq(r.perHour, 360_000);
  eq(r.perMinute, 6_000);
  eq(r.perSecond, 100);
});

/* ---------- 4. 목표 시간 ---------- */

test('progress: 15분/30분 = 0.5', () => {
  near(progress(900, 1800), 0.5, 1e-9);
});

test('progress: 초과해도 1을 넘지 않는다', () => {
  eq(progress(3000, 1800), 1);
});

test('progress: 목표가 0이어도 0으로 나누지 않는다', () => {
  eq(progress(10, 0), 1);
  eq(progress(0, 0), 0);
});

test('overrunSeconds: 넘긴 만큼만 양수', () => {
  eq(overrunSeconds(1900, 1800), 100);
  eq(overrunSeconds(1200, 1800), -600);
});

test('초과 금액 = 초과 초 × 단가', () => {
  near(costAt(overrunSeconds(1900, 1800), 171_875), 4_774.3, 0.1);
});

/* ---------- 5. 표시 형식 ---------- */

test('formatWon: 천 단위 콤마, 소수 버림', () => {
  eq(formatWon(1_234_567), '1,234,567');
  eq(formatWon(85_937.9), '85,937');
  eq(formatWon(0), '0');
});

test('formatWon: 음수·NaN은 0으로', () => {
  eq(formatWon(-100), '0');
  eq(formatWon('abc'), '0');
});

test('withWon: ₩ 접두', () => {
  eq(withWon(4_500), '₩4,500');
});

test('formatWonPrecise: 작은 단가는 소수 한 자리', () => {
  eq(formatWonPrecise(47.74), '47.7');
  eq(formatWonPrecise(2.5), '2.5');
  eq(formatWonPrecise(150.9), '150');
});

test('formatDuration: MM:SS / H:MM:SS', () => {
  eq(formatDuration(0), '00:00');
  eq(formatDuration(65), '01:05');
  eq(formatDuration(3599), '59:59');
  eq(formatDuration(3600), '1:00:00');
  eq(formatDuration(3661), '1:01:01');
});

test('formatDurationKo: 한국어 문장형', () => {
  eq(formatDurationKo(0), '0초');
  eq(formatDurationKo(65), '1분 5초');
  eq(formatDurationKo(3600), '1시간');
  eq(formatDurationKo(3725), '1시간 2분 5초');
});

test('formatSalaryManwon: 만원 단위', () => {
  eq(formatSalaryManwon(55_000_000), '5,500만원');
  eq(formatSalaryManwon(130_000_000), '13,000만원');
  eq(formatSalaryManwon(0), '0만원');
});

test('formatCount: 10 미만은 소수 한 자리, 이상은 정수', () => {
  eq(formatCount(0.5), '0.5');
  eq(formatCount(9.99), '9.9');
  eq(formatCount(10.2), '10');
  eq(formatCount(150.7), '150');
});

/* ---------- 6. 품목 환산 ---------- */

test('itemsBreakdown: 9,000원 = 아메리카노 2.0 · 김밥 2.6 · 국밥 0.9', () => {
  const list = itemsBreakdown(9_000);
  eq(list.length, ITEMS.length);
  eq(list.find((i) => i.id === 'americano').count, 2);
  eq(list.find((i) => i.id === 'americano').countText, '2.0');
  eq(list.find((i) => i.id === 'gimbap').countText, '2.5');
  eq(list.find((i) => i.id === 'gukbap').countText, '0.9');
});

test('itemsBreakdown: 품목 이름(label)을 개수로 덮어쓰지 않는다', () => {
  // 회귀: 예전에는 label이 "47" 같은 개수 문자열로 바뀌어 영수증이 "47 ×47"로 찍혔다.
  const list = itemsBreakdown(47_000);
  eq(list.map((i) => i.label), ['아메리카노', '김밥', '국밥', '치킨', '영화 관람', '책']);
  eq(list.find((i) => i.id === 'gimbap').label, '김밥');
  eq(list.find((i) => i.id === 'gimbap').countText, '13');
  ok(list.every((i) => i.label !== i.countText || Number(i.count) === 0));
  eq(list.map((i) => i.emoji), ['☕', '🍙', '🍲', '🍗', '🎬', '📚']);
  eq(list.map((i) => i.price), [4_500, 3_500, 10_000, 22_000, 15_000, 18_000]);
});

test('itemsBreakdown: 0원이면 모두 0.0', () => {
  ok(itemsBreakdown(0).every((i) => i.count === 0 && i.countText === '0.0' && i.label !== '0.0'));
});

test('itemsBreakdown: 22,000원 = 치킨 정확히 1', () => {
  eq(itemsBreakdown(22_000).find((i) => i.id === 'chicken').count, 1);
});

test('itemLabel: 예전 영수증의 숫자 label은 id로 이름을 되살린다', () => {
  eq(itemLabel({ id: 'americano', label: '47' }), '아메리카노');
  eq(itemLabel({ id: 'movie', label: '1.5' }), '영화 관람');
  // 목록에 없는 id는 남아 있는 이름을 그대로 쓴다(숫자면 이름이 없으므로 빈 문자열).
  eq(itemLabel({ id: 'custom', label: '도시락' }), '도시락');
  eq(itemLabel({ id: 'custom', label: '12' }), '');
  eq(itemLabel(null), '');
});

test('savingsForMinutes: 15분 절약액 = 분당 × 15', () => {
  near(savingsForMinutes(171_875, 15), 42_968.75, 0.001);
  eq(savingsForMinutes(171_875, 0), 0);
});

/* ---------- 7. 설정 정규화 ---------- */

test('normalizeSettings: 범위를 벗어난 값을 잘라 낸다', () => {
  const s = normalizeSettings({ salary: 10_000_000, count: 99, annualHours: 99_999, targetMinutes: 9_999, multiplier: 2 });
  eq(s.salary, 25_000_000);
  eq(s.count, 40);
  eq(s.annualHours, ANNUAL_HOURS_MAX);
  eq(s.targetMinutes, 480);
  eq(s.multiplier, 1.3);
});

test('normalizeSettings: 아래로 벗어난 값도 잘라 낸다', () => {
  const s = normalizeSettings({ salary: 1, count: -3, annualHours: 10, targetMinutes: -1 });
  eq(s.salary, 25_000_000);
  eq(s.count, 0);
  eq(s.annualHours, ANNUAL_HOURS_MIN);
  eq(s.targetMinutes, 1);
});

test('normalizeSettings: 모르는 모드는 간편으로, 회의 이름은 40자까지', () => {
  const s = normalizeSettings({ mode: 'weird', meetingName: '가'.repeat(80) });
  eq(s.mode, 'simple');
  eq(s.meetingName.length, 40);
});

test('normalizeSettings: 빈 값이면 기본값', () => {
  const s = normalizeSettings(null);
  eq(s.mode, DEFAULT_SETTINGS.mode);
  eq(s.count, DEFAULT_SETTINGS.count);
  eq(s.salary, DEFAULT_SETTINGS.salary);
  eq(s.targetMinutes, DEFAULT_SETTINGS.targetMinutes);
  eq(s.multiplier, 1.3);
});

test('normalizeSettings: 가중치는 1.0 아니면 1.3', () => {
  eq(normalizeSettings({ multiplier: 1.0 }).multiplier, 1.0);
  eq(normalizeSettings({ multiplier: 1.1 }).multiplier, 1.0);
  eq(normalizeSettings({ multiplier: 1.3 }).multiplier, 1.3);
});

test('normalizeRoles: 빈 배열이면 기본 직급, 12개까지만', () => {
  eq(normalizeRoles([]).length, 4);
  const many = Array.from({ length: 30 }, (_, i) => ({ id: `r${i}`, label: `L${i}`, count: 1, salary: 50_000_000 }));
  eq(normalizeRoles(many).length, 12);
});

test('normalizeRoles: 이름이 비면 자리 이름을 채운다', () => {
  const roles = normalizeRoles([{ id: '', label: '   ', count: 1, salary: 50_000_000 }]);
  eq(roles[0].label, '직급 1');
  ok(roles[0].id.length > 0, 'id 생성');
});

test('clamp: 숫자가 아니면 최솟값', () => {
  eq(clamp('abc', 5, 10), 5);
  eq(clamp(7, 5, 10), 7);
  eq(clamp(99, 5, 10), 10);
});

/* ---------- 8. 영수증 ---------- */

const sampleReceipt = () => buildReceipt({
  name: '  주간 스프린트 회의  ',
  startedAt: new Date('2026-12-08T14:00:00+09:00').getTime(),
  endedAt: new Date('2026-12-08T14:32:00+09:00').getTime(),
  elapsedSeconds: 1920,
  totalHourly: 171_875,
  headcount: 5,
  people: [{ label: '참석자', count: 5 }],
  targetSeconds: 1800,
  items: ITEMS,
});

test('buildReceipt: 32분 · 시간당 171,875원 = 91,666.7원', () => {
  const r = sampleReceipt();
  eq(r.name, '주간 스프린트 회의');
  eq(r.seconds, 1920);
  eq(r.duration, '32분');
  near(r.cost, 91_666.67, 0.01);
  near(r.overrunCost, 5_729.17, 0.01);
  eq(r.overSeconds, 120);
  eq(r.overrun, true);
});

test('buildReceipt: 목표 안에서 끝나면 overrun이 false', () => {
  const r = buildReceipt({ name: '', elapsedSeconds: 900, totalHourly: 171_875, headcount: 5, targetSeconds: 1800 });
  eq(r.overrun, false);
  eq(r.overSeconds, -900);
  eq(r.overrunCost, 0);
  eq(r.name, '이름 없는 회의');
});

test('buildReceipt: 환산 품목은 6종 모두 계산된다', () => {
  const r = sampleReceipt();
  eq(r.items.length, 6);
  ok(r.items.find((i) => i.id === 'americano').count > 15, '아메리카노 16잔 이상');
  eq(r.items.find((i) => i.id === 'americano').label, '아메리카노');
  eq(r.items.map((i) => i.label), ['아메리카노', '김밥', '국밥', '치킨', '영화 관람', '책']);
});

test('receiptText: 환산 줄에 품목 이름이 찍힌다(숫자 ×숫자가 아니다)', () => {
  const text = receiptText(sampleReceipt(), ITEMS);
  const line = text.split('\n').find((row) => row.startsWith('환산:'));
  ok(line, '환산 줄이 있어야 한다');
  ok(line.includes('김밥 ×26'), `김밥 ×26 — ${line}`);
  ok(line.includes('아메리카노 ×20'), `아메리카노 ×20 — ${line}`);
  ok(line.includes('국밥 ×9.1'), `국밥 ×9.1 — ${line}`);
  ok(!/\d\s*×\s*\d/.test(line), `이름 자리에 숫자가 오면 안 된다 — ${line}`);
  ok(!text.includes('×26 · 26'), '중복 숫자 없음');
});

test('receiptText: 예전 형식(label에 개수)으로 저장된 영수증도 이름으로 나온다', () => {
  const legacy = sampleReceipt();
  legacy.items = legacy.items.map((item) => ({ ...item, label: formatCount(item.count) }));
  const line = receiptText(legacy, ITEMS).split('\n').find((row) => row.startsWith('환산:'));
  ok(line && line.includes('김밥 ×26'), `김밥 ×26 — ${line}`);
  ok(line && !/\d\s*×\s*\d/.test(line), `이름 자리에 숫자가 오면 안 된다 — ${line}`);
});

test('receiptText: 슬랙에 붙일 수 있는 평문', () => {
  const text = receiptText(sampleReceipt(), ITEMS);
  ok(text.includes('🧾 회의 영수증 — 주간 스프린트 회의'), '제목');
  ok(text.includes('총 비용 ₩91,666'), '총 비용');
  ok(text.includes('참석 5명'), '참석');
  ok(text.includes('목표 초과'), '초과 표기');
  ok(text.includes('Burn-Rate Clock'), '서명');
  ok(!text.includes('@'), '이메일 주소 없음');
});

test('receiptText: 목표 안에서 끝난 회의에는 초과 문구가 없다', () => {
  const text = receiptText(buildReceipt({ name: '짧은 회의', elapsedSeconds: 600, totalHourly: 100_000, headcount: 2, targetSeconds: 1800 }), ITEMS);
  ok(!text.includes('목표 초과'));
  ok(text.includes('짧은 회의'));
});

/* ---------- 9. 저장값 파싱 ---------- */

test('parseStored: 빈 값·깨진 JSON은 기본 상태', () => {
  eq(parseStored(null).session.status, 'idle');
  eq(parseStored('{broken').session.status, 'idle');
  eq(parseStored('[]').session.status, 'idle');
});

test('parseStored: 실행 중 저장은 벽시계로 이어 붙인다', () => {
  const now = 1_000_000_000;
  const raw = JSON.stringify({
    settings: { mode: 'simple', count: 5, salary: 55_000_000 },
    session: { status: 'running', startedAt: now - 60_000, accumulatedMs: 30_000 },
    history: [],
  });
  const state = parseStored(raw, now);
  eq(state.session.status, 'running');
  eq(state.session.accumulatedMs, 90_000);
  eq(state.session.startedAt, now);
});

test('parseStored: 미래의 시작 시각은 지금으로 다시 잡는다', () => {
  const now = 1_000_000_000;
  const raw = JSON.stringify({
    session: { status: 'running', startedAt: now + 600_000, accumulatedMs: 20_000 },
  });
  const s = parseStored(raw, now);
  eq(s.session.status, 'running');
  eq(s.session.accumulatedMs, 20_000, '누적 시간은 그대로');
  eq(s.session.startedAt, now, '미래 시각을 지금으로');
});

test('parseStored: 일시정지는 누적 시간을 그대로 둔다', () => {
  const now = 1_000_000_000;
  const raw = JSON.stringify({
    session: { status: 'paused', startedAt: null, accumulatedMs: 45_000 },
  });
  const s = parseStored(raw, now);
  eq(s.session.status, 'paused');
  eq(s.session.accumulatedMs, 45_000);
  eq(s.session.startedAt, now);
});

test('parseStored: 종료 상태는 시작 시각을 비운다', () => {
  const raw = JSON.stringify({ session: { status: 'ended', startedAt: 123, accumulatedMs: 60_000, endedAt: 456 } });
  const s = parseStored(raw, 1_000_000_000);
  eq(s.session.status, 'ended');
  eq(s.session.startedAt, null);
  eq(s.session.accumulatedMs, 60_000);
});

test('parseStored: 음수 누적·모르는 상태는 안전하게', () => {
  const s = parseStored(JSON.stringify({ session: { status: 'exploded', accumulatedMs: -500 } }), 0);
  eq(s.session.status, 'idle');
  eq(s.session.accumulatedMs, 0);
});

test('parseStored: 영수증·기록은 8건까지만 남는다', () => {
  const history = Array.from({ length: 20 }, (_, i) => ({ name: `m${i}`, cost: 1000 + i, endedAt: 1 }));
  const s = parseStored(JSON.stringify({ history }), 0);
  eq(s.history.length, 8);
  eq(s.history[0].name, 'm0');
});

test('parseStored: 깨진 기록 항목은 걸러 낸다', () => {
  const s = parseStored(JSON.stringify({ history: [{ name: 'ok', cost: 100 }, null, { name: 'bad', cost: 'x' }] }), 0);
  eq(s.history.length, 1);
  eq(s.history[0].name, 'ok');
});

test('parseStored → buildModel: 저장된 설정으로 같은 단가가 재현된다', () => {
  const raw = JSON.stringify({ settings: { mode: 'simple', count: 4, salary: 60_000_000, annualHours: 1920, multiplier: 1.0 } });
  const state = parseStored(raw, 0);
  const m = buildModel(state.settings);
  eq(m.headcount, 4);
  near(m.totalHourly, (60_000_000 / 1920) * 4, 0.01);
});

/* ---------- 10. 경계값 ---------- */

test('최대 설정(40명 · 2억 연봉 · 1.3배)도 유한한 값', () => {
  const m = buildModel({ mode: 'simple', count: 40, salary: 200_000_000, multiplier: 1.3 });
  ok(Number.isFinite(m.totalHourly));
  near(m.totalHourly, 5_000_000, 0.001);
  ok(formatWon(costAt(3600, m.totalHourly)) === '5,000,000');
});

test('1초 회의는 초당 단가와 같은 금액', () => {
  const m = buildModel({ mode: 'simple', count: 5, salary: 55_000_000 });
  near(costAt(1, m.totalHourly), m.perSecond, 1e-9);
});

/* ---------- 결과 출력 ---------- */

const summary = document.getElementById('summary');
const out = document.getElementById('out');
summary.textContent = `${results.passed} passed, ${results.failed} failed`;
summary.className = results.failed === 0 ? 'pass' : 'fail';
out.textContent = results.cases
  .map((c) => `${c.ok ? '✓' : '✗'} ${c.name}`)
  .join('\n') + (results.failures.length
    ? `\n\n실패:\n${results.failures.map((f) => `- ${f.name}\n  ${f.message}`).join('\n')}`
    : '');

window.__RESULTS__ = results;
