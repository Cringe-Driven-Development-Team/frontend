import { useEffect, useState } from '@cdd-team/react';

import { api } from '@api/bff';
import { clsx } from '@cdd-team/clsx';
import type { BillingPaidPlan, BillingPayment } from '@cdd/schemas/types';
import { Button } from '@components/Button/Button';
import { Icon } from '@components/Icon/Icon';
import { PLAN_NAME } from '@modules/billing/format';
import {
    PAYMENT_SHOWN_KEY,
    PAYMENT_STARTED_KEY,
    paymentNotice,
    type PaymentNotice,
} from '@modules/billing/subscription';
import { showToast } from '@stores/toast';
import styles from './PaymentBanner.module.css';

/** Интервал и число опросов незавершённого платежа: до минуты. */
const POLL_MS = 3000;
const POLL_TIMES = 20;

/** Свойства {@link PaymentBanner}. */
interface PaymentBannerProps {
    /** Последний платёж из подписки */
    paymentId: string;
    /** Номер возврата на вкладку: со сменой платёж проверяется и опрашивается заново */
    refresh: number;
    /** «Открыть условия оплаты» после отмены или отказа: окно оплаты того же тарифа */
    onRetry: (plan: BillingPaidPlan) => void;
    /** Платёж завершился (успех или отказ, в том числе продление): страница перечитывает подписку */
    onSettled: () => void;
}

type Shown = Exclude<PaymentNotice, 'succeeded' | null>;

/** Тексты баннеров: причину отмены и отказа сервер не сообщает, поэтому она не называется. */
const TEXT: Record<Shown, { title: string; text: string; error?: true }> = {
    pending: {
        title: 'Ждём подтверждения оплаты',
        text: 'Тариф сменится, когда оплата подтвердится. Страницу можно закрыть',
    },
    continue: {
        title: 'Оплата не завершена',
        // сервер сверяет платёж с ЮKassa фоном: сразу после оплаты он ещё может ждать подтверждения
        text: 'Если вы уже оплатили, дождитесь подтверждения. Если нет, продолжите оплату в ЮKassa',
    },
    verification: {
        title: 'Результат оплаты пока неизвестен',
        text: 'Тариф сменится, если она подтвердится. Не платите повторно',
    },
    canceled: {
        title: 'Платёж отменён',
        text: 'Тариф не изменился',
    },
    failed: {
        title: 'Оплата не прошла',
        text: 'Тариф не изменился',
        error: true,
    },
};

/**
 * Состояние последнего платежа над карточкой тарифа. Тариф берётся только с сервера: баннер
 * лишь объясняет, почему он ещё прежний. Незавершённый платёж опрашивается до минуты, заново — при
 * возврате на вкладку; итог, замеченный при опросе или впервые во вкладке, где начали оплату,
 * показывается один раз.
 */
export function PaymentBanner({ paymentId, refresh, onRetry, onSettled }: PaymentBannerProps) {
    const [state, setState] = useState<{ payment: BillingPayment; notice: Shown } | null>(null);
    const [round, setRound] = useState(0);
    const [waiting, setWaiting] = useState(false);

    useEffect(() => {
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout> | undefined;
        let sawPending = false;

        const check = async (left: number) => {
            let payment: BillingPayment;
            try {
                payment = await api('GET', '/api/billing/payment', {
                    params: { query: { id: paymentId } },
                    init: { signal: controller.signal },
                });
            } catch {
                if (controller.signal.aborted) return;
                // сбой чтения не меняет тариф: баннер прежний, опрос продолжается в пределах лимита
                if (left > 0) timer = setTimeout(() => void check(left - 1), POLL_MS);
                else setWaiting(false);
                return;
            }
            const started = sessionStorage.getItem(PAYMENT_STARTED_KEY) === paymentId;
            const shown = sessionStorage.getItem(PAYMENT_SHOWN_KEY) === paymentId;
            const notice = paymentNotice(payment, started || sawPending, shown);
            if (notice === 'succeeded') {
                sessionStorage.setItem(PAYMENT_SHOWN_KEY, paymentId);
                setState(null);
                if (payment.kind === 'purchase') {
                    showToast(`Оплата прошла, тариф ${PLAN_NAME[payment.plan]} подключён`);
                }
                onSettled();
                return;
            }
            if (notice === 'failed' || notice === 'canceled')
                sessionStorage.setItem(PAYMENT_SHOWN_KEY, paymentId);
            // успех без тоста, впервые замеченный во вкладке: подписка, прочитанная параллельно,
            // могла опередить подтверждение — страница перечитывает её один раз
            if (payment.status === 'succeeded' && !shown) {
                sessionStorage.setItem(PAYMENT_SHOWN_KEY, paymentId);
                onSettled();
            }
            setState(notice ? { payment, notice } : null);
            // продление идёт без баннера, но его итог меняет подписку: «Идёт продление» снимается
            if (payment.status !== 'pending' && sawPending) onSettled();
            if (payment.status === 'pending') {
                sawPending = true;
                if (left > 0) {
                    setWaiting(true);
                    timer = setTimeout(() => void check(left - 1), POLL_MS);
                    return;
                }
            }
            setWaiting(false);
        };

        void check(POLL_TIMES);
        return () => {
            controller.abort();
            clearTimeout(timer);
        };
        // onSettled меняется при каждом рендере страницы, опрос от него не зависит
        // oxlint-disable-next-line react-hooks/exhaustive-deps
    }, [paymentId, round, refresh]);

    if (!state) return null;
    const { payment, notice } = state;
    const text = TEXT[notice];
    const purchase = payment.kind === 'purchase';
    // тариф платежа может отличаться от действующего: «Оплата Pro не завершена» при подключённом Lite
    const title =
        notice === 'continue' ? `Оплата ${PLAN_NAME[payment.plan]} не завершена` : text.title;
    return (
        <section
            className={clsx(styles.banner, text.error && styles.error)}
            role={text.error ? 'alert' : 'status'}
        >
            <Icon key="icon" name={text.error ? 'alert' : 'info'} className={styles.icon} />
            <div key="body" className={styles.body}>
                <p key="title" className={styles.title}>
                    {title}
                </p>
                <p key="text" className={styles.text}>
                    {notice === 'verification' && !purchase
                        ? 'Тариф продлится, если она подтвердится. Не платите повторно'
                        : text.text}
                </p>
            </div>
            {notice === 'continue' && payment.confirmation_url && (
                <Button
                    key="continue"
                    variant="secondary"
                    className={styles.action}
                    onClick={() => location.assign(payment.confirmation_url!)}
                >
                    Продолжить оплату
                </Button>
            )}
            {/* действующий тариф повторно не купить: после сбоя продления условий нет */}
            {(notice === 'failed' || notice === 'canceled') && purchase && (
                <Button
                    key="retry"
                    variant="secondary"
                    className={styles.action}
                    onClick={() => onRetry(payment.plan)}
                >
                    Открыть условия оплаты
                </Button>
            )}
            {notice === 'pending' && !waiting && (
                <Button
                    key="check"
                    variant="secondary"
                    className={styles.action}
                    onClick={() => setRound((n) => n + 1)}
                >
                    Проверить статус платежа
                </Button>
            )}
        </section>
    );
}
