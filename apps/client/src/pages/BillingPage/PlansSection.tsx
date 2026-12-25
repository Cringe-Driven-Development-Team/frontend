import { clsx } from '@cdd-team/clsx';
import type { BillingCatalogPlan, BillingPaidPlan, BillingSubscription } from '@cdd/schemas/types';
import { Button } from '@components/Button/Button';
import { dayMonth, profileResources } from '@modules/billing/format';
import { money } from '@modules/billing/subscription';
import { plural } from '@utils/plural';
import styles from './BillingPage.module.css';

/** Свойства {@link PlansSection}. */
interface PlansSectionProps {
    subscription: BillingSubscription;
    plans: BillingCatalogPlan[];
    /** Открыть окно оплаты платного тарифа */
    onBuy: (plan: BillingPaidPlan) => void;
    /** Переход на Free — это отмена подписки */
    onCancel: () => void;
}

/**
 * Действие карточки тарифа: текущий — «Ваш тариф», другой платный — покупка, Free на платном —
 * отмена при автопродлении, иначе дата перехода.
 */
function PlanAction({
    plan,
    subscription,
    onBuy,
    onCancel,
}: { plan: BillingCatalogPlan } & Omit<PlansSectionProps, 'plans'>) {
    if (plan.id === subscription.plan) {
        return (
            <Button variant="secondary" block disabled>
                Ваш тариф
            </Button>
        );
    }
    if (plan.id !== 'free') {
        const paid = plan.id;
        return (
            <Button
                block
                disabled={subscription.renewal_status === 'processing'}
                onClick={() => onBuy(paid)}
            >
                Перейти на {plan.name}
            </Button>
        );
    }
    if (subscription.renewal_status === 'scheduled') {
        return (
            <Button variant="secondary" block onClick={onCancel}>
                Перейти на Free
            </Button>
        );
    }
    return (
        <p className={clsx(styles.caption, styles.planFrom)}>
            С {dayMonth(subscription.paid_until ?? subscription.period_end)}
        </p>
    );
}

/** «Тарифы»: три карточки каталога с ценой, лимитом, ресурсами и действием. */
export function PlansSection({ subscription, plans, onBuy, onCancel }: PlansSectionProps) {
    return (
        <section className={styles.section} aria-labelledby="billing-plans">
            <div key="title" className={styles.titleRow}>
                <h2 key="name" id="billing-plans" className={styles.sectionTitle}>
                    Тарифы
                </h2>
                <span key="note" className={styles.caption}>
                    Лимиты на месяц
                </span>
            </div>
            <ul key="plans" className={styles.plans}>
                {plans.map((plan) => {
                    const current = plan.id === subscription.plan;
                    return (
                        <li
                            key={plan.id}
                            className={clsx(styles.planOption, current && styles.planCurrent)}
                        >
                            <div key="head" className={styles.planOptionHead}>
                                <span key="name">{plan.name}</span>
                                {current && (
                                    <span key="current" className={styles.planBadge}>
                                        Текущий
                                    </span>
                                )}
                            </div>
                            <p key="price" className={styles.planPrice}>
                                {money(plan.monthly_price)}
                                <span key="unit" className={styles.planUnit}>
                                    /мес
                                </span>
                            </p>
                            <p key="limits" className={styles.planLimits}>
                                {plural(
                                    Math.floor(plan.limit_seconds / 3600),
                                    'час',
                                    'часа',
                                    'часов',
                                )}{' '}
                                работы окружения
                                <br />
                                {profileResources(plan.resource_profile) ?? 'Ресурсы уточняются'}
                            </p>
                            <PlanAction
                                key="action"
                                plan={plan}
                                subscription={subscription}
                                onBuy={onBuy}
                                onCancel={onCancel}
                            />
                        </li>
                    );
                })}
            </ul>
        </section>
    );
}
