import type { BillingPlan, BillingUsage } from '@cdd/schemas/types';
import { HoursMeter, Meter } from '@modules/billing/Meter';
import {
    dayMonth,
    filesValue,
    hours,
    PLAN_NAME,
    resources,
    usageLevel,
} from '@modules/billing/format';
import { formatFileSize } from '@utils/size';
import styles from './BillingPage.module.css';

/** Совет при расходе от 80%: следующий тариф; у Pro его нет. */
const ADVICE: Record<BillingPlan, string> = {
    free: ' Если часов не хватит, перейдите на Lite.',
    lite: ' Если часов не хватит, перейдите на Pro.',
    pro: '',
};

/**
 * Строка под шкалой часов: остаток от 80% или недоступность исполнения.
 * @param usage квота периода
 */
function hoursHint(usage: BillingUsage): string | undefined {
    const renew = dayMonth(usage.period_end);
    switch (usageLevel(usage)) {
        case 'warning':
            return `Осталось ${hours(usage.remaining_seconds)} ч до ${renew}.${ADVICE[usage.plan]}`;
        case 'exhausted':
            return `Исполнение недоступно до ${renew}. Блокноты можно открывать, редактировать и скачивать.`;
        case 'normal':
            return undefined;
    }
}

/** Шкала места для файлов; без данных — состояние окружения вместо нуля. */
function FilesMeter({ usage }: { usage: BillingUsage }) {
    const files = filesValue(usage.environment);
    if (typeof files === 'string') {
        const value = files === 'stopped' ? 'Окружение не запущено' : 'Нет данных';
        return <Meter label="Место для файлов" value={value} fraction={null} muted />;
    }
    return (
        <Meter
            label="Место для файлов"
            value={`${formatFileSize(files.used)} из ${formatFileSize(files.total)}`}
            fraction={files.used / files.total}
        />
    );
}

/** Карточка текущего тарифа: часы, место для файлов, ресурсы окружения и пояснение. */
export function PlanCard({ usage }: { usage: BillingUsage }) {
    return (
        <section className={styles.section} aria-labelledby="billing-plan">
            <div key="plan" className={styles.plan}>
                <h2 key="name" id="billing-plan" className={styles.planName}>
                    {PLAN_NAME[usage.plan]}
                </h2>
                <p key="renew" className={styles.caption}>
                    Квота обновится {dayMonth(usage.period_end)}
                </p>
            </div>
            <HoursMeter key="hours" usage={usage} hint={hoursHint(usage)} />
            <FilesMeter key="files" usage={usage} />
            <div key="resources" className={styles.resources}>
                <span key="label">Окружение</span>
                <span key="value" className={styles.resourcesValue}>
                    {resources(usage) ?? 'Нет данных'}
                </span>
            </div>
            <p key="note" className={styles.caption}>
                Часы идут, пока окружение запущено, включая простой до автоматического завершения.
                Место для файлов есть, пока окружение запущено, и освобождается при его завершении.
            </p>
        </section>
    );
}
