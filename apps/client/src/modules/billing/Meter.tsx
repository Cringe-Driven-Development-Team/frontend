import { clsx } from '@cdd-team/clsx';
import type { BillingUsage } from '@cdd/schemas/types';
import { duration, hours, usageLevel, type UsageLevel } from './format';
import styles from './Meter.module.css';

/** Свойства {@link Meter}. */
interface MeterProps {
    label: string;
    value: string;
    /** Заполненная доля 0…1; `null` — полоса пустая, данных нет */
    fraction: number | null;
    tone?: UsageLevel;
    /** Строка под полосой */
    hint?: string;
    /** Значение — состояние, а не число: второстепенным цветом */
    muted?: boolean;
}

/** Шкала квоты (Billing / Meter): подпись, значение, полоса и подсказка. */
export function Meter({ label, value, fraction, tone = 'normal', hint, muted }: MeterProps) {
    const width = `${Math.min(1, Math.max(0, fraction ?? 0)) * 100}%`;
    return (
        <div className={clsx(styles.meter, styles[tone])}>
            <div key="row" className={styles.row}>
                <span key="label">{label}</span>
                <span key="value" className={clsx(styles.value, muted && styles.muted)}>
                    {value}
                </span>
            </div>
            <div key="track" className={styles.track}>
                {fraction ? <div className={styles.fill} style={{ width }} /> : null}
            </div>
            {hint && (
                <p key="hint" className={styles.hint}>
                    {hint}
                </p>
            )}
        </div>
    );
}

/**
 * Шкала часов исполнения «12,4 из 20 ч» с подсказкой `hint`; цвет — по уровню расхода. Меньше часа
 * расхода — в минутах («3 мин из 20 ч»): десятые часа округляются вниз и показали бы ноль.
 */
export function HoursMeter({ usage, hint }: { usage: BillingUsage; hint?: string }) {
    const used = usage.used_seconds;
    return (
        <Meter
            label="Часы исполнения"
            value={`${used > 0 && used < 3600 ? duration(used) : hours(used)} из ${hours(usage.limit_seconds)} ч`}
            fraction={usage.used_seconds / usage.limit_seconds}
            tone={usageLevel(usage)}
            hint={hint}
        />
    );
}
