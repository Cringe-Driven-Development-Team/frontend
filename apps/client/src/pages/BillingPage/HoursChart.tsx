import { clsx } from '@cdd-team/clsx';
import type { BillingUsage } from '@cdd/schemas/types';
import { axisLabels, chartDays, dayMonth, quotaTime, shortDate } from '@modules/billing/format';
import styles from './BillingPage.module.css';

/**
 * Высота столбика с расходом — от максимума дня, но не меньше часа: короткая сессия не во всю высоту;
 * день без часов — полоска 4 px.
 */
const height = (seconds: number | null, max: number) =>
    seconds ? `${Math.max(4, (seconds / max) * 120)}px` : undefined;

/** График «Часы по дням» за период тарифа. */
export function HoursChart({ usage }: { usage: BillingUsage }) {
    const days = chartDays(usage);
    const max = Math.max(3600, ...days.map((day) => day.seconds ?? 0));
    const today = days.findIndex((day) => day.today);
    const labels = axisLabels(days.length, today);
    const phone = [...new Set([0, today, days.length - 1].filter((i) => i >= 0))];
    const label = (i: number) => `${shortDate(days[i]!.date)}${days[i]!.today ? ' · сегодня' : ''}`;
    return (
        <section
            className={styles.section}
            aria-label={`Часы по дням: за период использовано ${quotaTime(usage.used_seconds)}`}
        >
            <div key="title" className={styles.titleRow}>
                <h2 key="name" className={styles.sectionTitle}>
                    Часы по дням
                </h2>
                <p key="range" className={clsx(styles.caption, styles.range)}>
                    {dayMonth(usage.period_start)} – {dayMonth(`${days.at(-1)!.date}T00:00:00Z`)}
                </p>
            </div>
            <div key="bars" className={styles.bars} aria-hidden="true">
                {days.map((day) => (
                    <span
                        key={day.date}
                        className={clsx(
                            styles.bar,
                            day.seconds && styles.used,
                            day.today && styles.today,
                        )}
                        style={{ height: height(day.seconds, max) }}
                    />
                ))}
            </div>
            <div key="axis" className={clsx(styles.axis, styles.wide)} aria-hidden="true">
                {labels.map((i) => (
                    <span key={i}>{label(i)}</span>
                ))}
            </div>
            <div key="axis-phone" className={clsx(styles.axis, styles.narrow)} aria-hidden="true">
                {phone.map((i) => (
                    <span key={i}>{label(i)}</span>
                ))}
            </div>
        </section>
    );
}
