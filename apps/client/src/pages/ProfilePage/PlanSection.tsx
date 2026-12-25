import { useEffect, useState } from '@cdd-team/react';

import { api } from '@api/bff';
import { clsx } from '@cdd-team/clsx';
import type { BillingSubscription, BillingUsage } from '@cdd/schemas/types';
import { buttonClassName } from '@components/Button/Button';
import { HoursMeter } from '@modules/billing/Meter';
import { dayMonth, PLAN_NAME } from '@modules/billing/format';
import { Link } from '@cdd-team/router';
import styles from './ProfilePage.module.css';

/**
 * Срок тарифа: Free обновляет квоту, платный с автопродлением продлится, иначе действует до конца
 * оплаченного периода.
 * @param sub действующая подписка
 */
function planTerm(sub: BillingSubscription): string {
    if (sub.plan === 'free') return `обновится ${dayMonth(sub.period_end)}`;
    if (sub.renewal_status === 'scheduled' && sub.next_charge_at) {
        return `продлится ${dayMonth(sub.next_charge_at)}`;
    }
    return `действует до ${dayMonth(sub.paid_until ?? sub.period_end)}`;
}

/** «Тариф и квота» в профиле: тариф, срок, часы и переход к подробностям. */
export function PlanSection() {
    const [usage, setUsage] = useState<BillingUsage | 'loading' | 'error'>('loading');
    const [subscription, setSubscription] = useState<BillingSubscription | null>(null);

    useEffect(() => {
        const controller = new AbortController();
        const init = { signal: controller.signal };
        Promise.all([
            api('GET', '/api/billing/usage', { init }),
            api('GET', '/api/billing/subscription', { init }),
        ]).then(
            ([nextUsage, nextSubscription]) => {
                setSubscription(nextSubscription);
                setUsage(nextUsage);
            },
            () => {
                if (!controller.signal.aborted) setUsage('error');
            },
        );
        return () => controller.abort();
    }, []);

    return (
        <section className={styles.section} aria-labelledby="profile-plan">
            <div key="title" className={styles.planRow}>
                <h2 key="name" id="profile-plan" className={styles.sectionTitle}>
                    Тариф и квота
                </h2>
                {typeof usage === 'object' && subscription && (
                    <p key="term" className={styles.planTerm}>
                        {PLAN_NAME[subscription.plan]} · {planTerm(subscription)}
                    </p>
                )}
            </div>
            {usage === 'loading' && (
                <span
                    key="skeleton"
                    className={clsx(styles.bar, styles.barMeter)}
                    aria-hidden="true"
                />
            )}
            {usage === 'error' && (
                <p key="error" className={styles.planError}>
                    Не удалось загрузить квоту
                </p>
            )}
            {typeof usage === 'object' && <HoursMeter key="hours" usage={usage} />}
            <Link key="more" to="/billing" className={buttonClassName('secondary')}>
                Тариф и использование
            </Link>
        </section>
    );
}
