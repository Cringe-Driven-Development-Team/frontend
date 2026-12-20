import { expect, test } from 'bun:test';
import type { BillingEnvironment, BillingUsage } from '@cdd/schemas/types';
import {
    axisLabels,
    chartDays,
    dayMonth,
    duration,
    filesValue,
    hours,
    resources,
    sessionStart,
    shortDate,
    usageLevel,
} from './format';

const GB = 1024 ** 3;
const MB = 1024 ** 2;

const usage = (over: Partial<BillingUsage> = {}): BillingUsage => ({
    plan: 'lite',
    period_start: '2026-12-07T00:00:00Z',
    period_end: '2027-01-07T00:00:00Z',
    as_of: '2026-12-21T12:00:00Z',
    limit_seconds: 72000,
    used_seconds: 44640,
    remaining_seconds: 27360,
    daily_usage: [],
    environment: {
        state: 'STOPPED',
        vcpu_count: null,
        memory_bytes: null,
        workspace_used_bytes: null,
        workspace_available_bytes: null,
    },
    resource_profile: { vcpu_count: 1, memory_bytes: 2 * GB },
    ...over,
});

const env = (over: Partial<BillingEnvironment>): BillingEnvironment => ({
    ...usage().environment,
    ...over,
});

test('часы — с одним знаком после запятой', () => {
    expect(hours(44640)).toBe('12,4');
    expect(hours(72000)).toBe('20');
    expect(hours(0)).toBe('0');
});

test('длительность сессии — часы и минуты', () => {
    expect(duration(4680)).toBe('1 ч 18 мин');
    expect(duration(3240)).toBe('54 мин');
    expect(duration(7560)).toBe('2 ч 06 мин');
    expect(duration(30)).toBe('меньше минуты');
});

test('уровень расхода: 80% — предупреждение, остаток 0 — исчерпание', () => {
    expect(usageLevel(usage())).toBe('normal');
    expect(usageLevel(usage({ used_seconds: 59760, remaining_seconds: 12240 }))).toBe('warning');
    expect(usageLevel(usage({ used_seconds: 57600, remaining_seconds: 14400 }))).toBe('warning');
    expect(usageLevel(usage({ used_seconds: 72000, remaining_seconds: 0 }))).toBe('exhausted');
});

test('место для файлов без данных не становится нулём', () => {
    expect(filesValue(env({ state: 'STOPPED' }))).toBe('stopped');
    expect(filesValue(env({ state: 'UNAVAILABLE' }))).toBe('unknown');
    expect(
        filesValue(
            env({
                state: 'READY',
                workspace_used_bytes: 240 * MB,
                workspace_available_bytes: 784 * MB,
            }),
        ),
    ).toEqual({ used: 240 * MB, total: GB });
});

test('ресурсы — из окружения, иначе из профиля тарифа', () => {
    expect(resources(usage())).toBe('1 vCPU · 2 ГБ памяти');
    expect(
        resources(
            usage({ environment: env({ state: 'READY', vcpu_count: 2, memory_bytes: 4 * GB }) }),
        ),
    ).toBe('2 vCPU · 4 ГБ памяти');
    expect(resources(usage({ resource_profile: { vcpu_count: null, memory_bytes: null } }))).toBe(
        null,
    );
});

test('дни графика — весь период, будущие без значения', () => {
    const days = chartDays(
        usage({
            daily_usage: [
                { date: '2026-12-07', used_seconds: 600 },
                { date: '2026-12-21', used_seconds: 1200 },
            ],
        }),
    );
    expect(days).toHaveLength(31);
    expect(days[0]).toEqual({ date: '2026-12-07', seconds: 600, today: false });
    expect(days[1]!.seconds).toBe(0);
    expect(days[14]).toEqual({ date: '2026-12-21', seconds: 1200, today: true });
    expect(days[15]).toEqual({ date: '2026-12-22', seconds: null, today: false });
    expect(days[30]!.date).toBe('2027-01-06');
});

test('даты: обновление квоты по UTC, начало сессии — по местному времени', () => {
    expect(dayMonth('2027-01-07T00:00:00Z')).toBe('7 января');
    const local = new Date(2026, 11, 21, 14, 5).toISOString();
    expect(sessionStart(local)).toBe('21 дек, 14:05');
});

test('короткая дата оси — день и месяц', () => {
    expect(shortDate('2026-12-07')).toBe('7 дек');
    expect(shortDate('2027-01-06')).toBe('6 янв');
});

test('подписи оси — раз в неделю и последний день, без тесноты у края', () => {
    expect(axisLabels(31, -1)).toEqual([0, 7, 14, 21, 30]);
    expect(axisLabels(30, -1)).toEqual([0, 7, 14, 21, 29]);
    expect(axisLabels(29, -1)).toEqual([0, 7, 14, 21, 28]);
    expect(axisLabels(25, -1)).toEqual([0, 7, 14, 24]);
    expect(axisLabels(1, -1)).toEqual([0]);
});

test('сегодняшний день подписан всегда, соседние подписи уступают ему место', () => {
    expect(axisLabels(31, 14)).toEqual([0, 7, 14, 21, 30]);
    expect(axisLabels(31, 16)).toEqual([0, 7, 16, 21, 30]);
    expect(axisLabels(31, 29)).toEqual([0, 7, 14, 21, 29]);
    expect(axisLabels(31, 1)).toEqual([1, 7, 14, 21, 30]);
});
