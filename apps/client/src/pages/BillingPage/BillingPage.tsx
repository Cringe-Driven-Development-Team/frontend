import { useEffect, useRef, useState } from '@cdd-team/react';

import { api, type Output } from '@api/bff';
import type { BillingPaidPlan } from '@cdd/schemas/types';
import { Button } from '@components/Button/Button';
import { Header } from '@components/Header/Header';
import { Icon } from '@components/Icon/Icon';
import { Logo } from '@components/Logo/Logo';
import { ProfileLink } from '@components/ProfileLink/ProfileLink';
import { Space } from '@components/Space/Space';
import { StateBlock } from '@components/StateBlock/StateBlock';
import { Link } from '@cdd-team/router';
import { BillingSkeleton } from './BillingSkeleton';
import { CancelModal } from './CancelModal';
import { CheckoutModal } from './CheckoutModal';
import { HoursChart } from './HoursChart';
import { PaymentBanner } from './PaymentBanner';
import { PlanCard } from './PlanCard';
import { PlansSection } from './PlansSection';
import { SessionsSection } from './SessionsSection';
import styles from './BillingPage.module.css';

/** Данные страницы: расход периода, подписка и каталог тарифов. */
type Billing = {
    usage: Output<'/api/billing/usage', 'GET'>;
    subscription: Output<'/api/billing/subscription', 'GET'>;
    plans: Output<'/api/billing/plans', 'GET'>['items'];
};

/**
 * «Тариф и использование» (экран «12. Тариф»): тариф, расход часов, место для файлов, ресурсы
 * окружения, часы по дням, история сессий и тарифы с покупкой и отменой подписки.
 */
export function BillingPage() {
    const [data, setData] = useState<Billing | 'loading' | 'error'>('loading');
    const [attempt, setAttempt] = useState(0);
    // возвраты на вкладку: перечитывают страницу и заново проверяют платёж в баннере
    const [returns, setReturns] = useState(0);
    const [checkout, setCheckout] = useState<BillingPaidPlan | null>(null);
    const [canceling, setCanceling] = useState(false);
    const page = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const controller = new AbortController();
        const init = { signal: controller.signal };
        Promise.all([
            api('GET', '/api/billing/usage', { init }),
            api('GET', '/api/billing/subscription', { init }),
            api('GET', '/api/billing/plans', { init }),
        ]).then(
            ([usage, subscription, plans]) => setData({ usage, subscription, plans: plans.items }),
            () => {
                // сбой перечитывания оставляет прежние данные, ошибка — только вместо первой загрузки
                if (!controller.signal.aborted)
                    setData((current) => (typeof current === 'object' ? current : 'error'));
            },
        );
        return () => controller.abort();
    }, [attempt, returns]);

    // оплата могла завершиться, пока вкладка была скрыта: в ЮKassa, в другой вкладке, позже минуты опроса
    useEffect(() => {
        const reread = () => {
            if (document.visibilityState === 'visible') setReturns((current) => current + 1);
        };
        document.addEventListener('visibilitychange', reread);
        return () => document.removeEventListener('visibilitychange', reread);
    }, []);

    const retry = () => {
        setData('loading');
        setAttempt((current) => current + 1);
    };

    return (
        <div className={styles.page}>
            <Space key="space" anchor={page} edge="below" />
            <div key="content" className={styles.content}>
                <Header key="header">
                    <Link
                        key="home"
                        to="/"
                        className={styles.home}
                        aria-label="Cellestial — на главную"
                    >
                        <Logo />
                    </Link>
                    <ProfileLink key="profile" />
                </Header>
                <div key="billing" ref={page} className={styles.billing}>
                    <div key="heading" className={styles.heading}>
                        <Link key="back" to="/profile" className={styles.back}>
                            <Icon key="icon" name="back" />В профиль
                        </Link>
                        <h1 key="title" className={styles.title}>
                            Тариф и использование
                        </h1>
                    </div>
                    {data === 'loading' && <BillingSkeleton key="skeleton" />}
                    {data === 'error' && (
                        <StateBlock
                            key="error"
                            error
                            title="Не удалось загрузить тариф"
                            description="Проверьте соединение и попробуйте ещё раз."
                        >
                            <Button variant="secondary" onClick={retry}>
                                Повторить
                            </Button>
                        </StateBlock>
                    )}
                    {typeof data === 'object' && data.subscription.latest_payment_id && (
                        <PaymentBanner
                            key={`payment-${data.subscription.latest_payment_id}`}
                            paymentId={data.subscription.latest_payment_id}
                            refresh={returns}
                            onRetry={setCheckout}
                            onSettled={() => setAttempt((current) => current + 1)}
                        />
                    )}
                    {typeof data === 'object' && (
                        <PlanCard
                            key="plan"
                            usage={data.usage}
                            subscription={data.subscription}
                            plans={data.plans}
                            onUpgrade={() => setCheckout('lite')}
                            onCancel={() => setCanceling(true)}
                        />
                    )}
                    {typeof data === 'object' && <HoursChart key="chart" usage={data.usage} />}
                    {typeof data === 'object' && <SessionsSection key="sessions" />}
                    {typeof data === 'object' && (
                        <PlansSection
                            key="plans"
                            subscription={data.subscription}
                            plans={data.plans}
                            onBuy={setCheckout}
                            onCancel={() => setCanceling(true)}
                        />
                    )}
                </div>
            </div>
            {canceling && typeof data === 'object' && (
                <CancelModal
                    key="cancel"
                    subscription={data.subscription}
                    plans={data.plans}
                    onClose={() => setCanceling(false)}
                    onCanceled={(subscription) => {
                        setCanceling(false);
                        setData({ ...data, subscription });
                    }}
                />
            )}
            {checkout && (
                <CheckoutModal
                    key="checkout"
                    plan={checkout}
                    onClose={() => setCheckout(null)}
                    onPaymentKnown={() => setAttempt((current) => current + 1)}
                />
            )}
        </div>
    );
}
