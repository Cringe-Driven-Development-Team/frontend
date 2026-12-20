import { useEffect, useRef, useState } from '@cdd-team/react';

import { api, type Output } from '@api/bff';
import { Button } from '@components/Button/Button';
import { Header } from '@components/Header/Header';
import { Icon } from '@components/Icon/Icon';
import { Logo } from '@components/Logo/Logo';
import { ProfileLink } from '@components/ProfileLink/ProfileLink';
import { Space } from '@components/Space/Space';
import { StateBlock } from '@components/StateBlock/StateBlock';
import { Link } from '@cdd-team/router';
import { BillingSkeleton } from './BillingSkeleton';
import { HoursChart } from './HoursChart';
import { PlanCard } from './PlanCard';
import { SessionsSection } from './SessionsSection';
import styles from './BillingPage.module.css';

type Usage = Output<'/api/billing/usage', 'GET'>;

/**
 * «Тариф и использование» (экран «12. Тариф»): тариф, расход часов, место для файлов, ресурсы
 * окружения, часы по дням и история сессий. Выбор и оплата тарифа — отдельная задача.
 */
export function BillingPage() {
    const [usage, setUsage] = useState<Usage | 'loading' | 'error'>('loading');
    const [attempt, setAttempt] = useState(0);
    const page = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const controller = new AbortController();
        api('GET', '/api/billing/usage', { init: { signal: controller.signal } }).then(
            setUsage,
            () => {
                if (!controller.signal.aborted) setUsage('error');
            },
        );
        return () => controller.abort();
    }, [attempt]);

    const retry = () => {
        setUsage('loading');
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
                    {usage === 'loading' && <BillingSkeleton key="skeleton" />}
                    {usage === 'error' && (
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
                    {typeof usage === 'object' && <PlanCard key="plan" usage={usage} />}
                    {typeof usage === 'object' && <HoursChart key="chart" usage={usage} />}
                    {typeof usage === 'object' && <SessionsSection key="sessions" />}
                </div>
            </div>
        </div>
    );
}
