import type {
    BillingEnvironment,
    BillingPlan,
    BillingResourceProfile,
    BillingUsage,
    BillingUsageSession,
} from '@cdd/schemas/types';
import { formatFileSize } from '@utils/size';

/** Уровень расхода квоты: обычный, от 80% и исчерпано. */
export type UsageLevel = 'normal' | 'warning' | 'exhausted';

/**
 * Уровень расхода по порогам контракта: 80% — `used / limit ≥ 0,8`, исчерпание — остаток 0.
 * @param usage расход и лимит периода
 */
export function usageLevel(
    usage: Pick<BillingUsage, 'used_seconds' | 'limit_seconds' | 'remaining_seconds'>,
): UsageLevel {
    if (usage.remaining_seconds === 0) return 'exhausted';
    return usage.used_seconds / usage.limit_seconds >= 0.8 ? 'warning' : 'normal';
}

const decimal = new Intl.NumberFormat('ru', { maximumFractionDigits: 1 });

/**
 * Часы с одним знаком после запятой, вниз: «19,9», а не «20» до исчерпания.
 * @param seconds время в секундах
 */
export function hours(seconds: number): string {
    return decimal.format(Math.floor(seconds / 360) / 10);
}

/**
 * Длительность сессии: «1 ч 18 мин», «54 мин», «меньше минуты».
 * @param seconds длительность в секундах
 */
export function duration(seconds: number): string {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    if (h > 0) return `${h} ч ${String(m).padStart(2, '0')} мин`;
    return m > 0 ? `${m} мин` : 'меньше минуты';
}

/**
 * Время квоты «19,9 ч»; меньше шести минут — «5 мин», «меньше минуты»: десятые часа показали бы ноль.
 * @param seconds время в секундах
 */
export function quotaTime(seconds: number): string {
    return seconds > 0 && seconds < 360 ? duration(seconds) : `${hours(seconds)} ч`;
}

/**
 * Место для файлов: занято и всего; без данных — остановлено или неизвестно, не ноль.
 * @param env окружение из квоты
 */
export function filesValue(
    env: BillingEnvironment,
): { used: number; total: number } | 'stopped' | 'unknown' {
    const used = env.workspace_used_bytes;
    const available = env.workspace_available_bytes;
    if (used !== null && available !== null) return { used, total: used + available };
    return env.state === 'STOPPED' ? 'stopped' : 'unknown';
}

/**
 * Ресурсы окружения «1 vCPU · 2 ГБ памяти»: выделенные, иначе по профилю тарифа.
 * @param usage квота с окружением и профилем ресурсов
 * @returns подпись или `null` — данных нет
 */
export function resources(usage: BillingUsage): string | null {
    const { environment: env, resource_profile: profile } = usage;
    return profileResources(env.vcpu_count !== null && env.memory_bytes !== null ? env : profile);
}

/**
 * Ресурсы профиля «1 vCPU · 2 ГБ памяти»; без данных — `null`.
 * @param profile число vCPU и память в байтах
 */
export function profileResources(profile: BillingResourceProfile): string | null {
    if (profile.vcpu_count === null || profile.memory_bytes === null) return null;
    return `${profile.vcpu_count} vCPU · ${formatFileSize(profile.memory_bytes)} памяти`;
}

/** Название тарифа. */
export const PLAN_NAME: Record<BillingPlan, string> = { free: 'Free', lite: 'Lite', pro: 'Pro' };

/** Подпись причины завершения сессии; `error` — показывать как ошибку. */
export const STOP_LABEL: Record<
    NonNullable<BillingUsageSession['stop_category']>,
    { text: string; error?: true }
> = {
    manual: { text: 'Вручную' },
    idle: { text: 'Из-за бездействия' },
    quota: { text: 'Закончились часы', error: true },
    startup_error: { text: 'Ошибка запуска', error: true },
    environment_error: { text: 'Ошибка окружения', error: true },
};

/** День графика: `seconds: null` — день ещё не наступил. */
export type ChartDay = { date: string; seconds: number | null; today: boolean };

const DAY = 24 * 60 * 60 * 1000;

/**
 * Дни периода по UTC от начала до исключительного конца; после `as_of` — без значения.
 * @param usage квота с периодом и расходом по дням
 */
export function chartDays(usage: BillingUsage): ChartDay[] {
    const used = new Map(usage.daily_usage.map((day) => [day.date, day.used_seconds]));
    const today = usage.as_of.slice(0, 10);
    const end = Date.parse(usage.period_end);
    const days: ChartDay[] = [];
    for (let at = Date.parse(usage.period_start.slice(0, 10)); at < end; at += DAY) {
        const date = new Date(at).toISOString().slice(0, 10);
        days.push({
            date,
            seconds: date > today ? null : (used.get(date) ?? 0),
            today: date === today,
        });
    }
    return days;
}

const utcDayMonth = new Intl.DateTimeFormat('ru', {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
});

/**
 * Дата периода «7 января» по UTC: границы периода заданы в UTC.
 * @param iso дата и время ISO 8601
 */
export function dayMonth(iso: string): string {
    return utcDayMonth.format(new Date(iso));
}

const MONTHS = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

/**
 * Начало сессии «21 дек, 14:05» по местному времени.
 * @param iso дата и время ISO 8601
 */
export function sessionStart(iso: string): string {
    const date = new Date(iso);
    const time = `${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}`;
    return `${date.getDate()} ${MONTHS[date.getMonth()]}, ${time}`;
}

/**
 * Короткая дата оси графика «7 дек».
 * @param date дата UTC `YYYY-MM-DD`
 */
export function shortDate(date: string): string {
    const [, month, day] = date.split('-').map(Number);
    return `${day} ${MONTHS[month! - 1]}`;
}

/**
 * Индексы дней с подписью на оси: раз в неделю, последний день и сегодня. Подписи ближе четырёх
 * дней к последней или к сегодняшней убираем, чтобы они не налезали.
 * @param count число дней графика
 * @param today индекс сегодняшнего дня; `-1` — сегодня вне периода
 */
export function axisLabels(count: number, today: number): number[] {
    const last = count - 1;
    const labels: number[] = [];
    for (let i = 0; i < last; i += 7) if (last - i >= 4 || i === 0) labels.push(i);
    labels.push(last);
    if (today < 0) return labels;
    return [...labels.filter((i) => Math.abs(i - today) >= 4), today].toSorted((a, b) => a - b);
}
