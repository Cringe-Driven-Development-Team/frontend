import { useEffect, useRef, useState } from '@cdd-team/react';

import { api, BffError, isBffError, type Output } from '@api/bff';
import type { BillingPaidPlan } from '@cdd/schemas/types';
import { Button } from '@components/Button/Button';
import { Modal } from '@components/Modal/Modal';
import { PLAN_NAME } from '@modules/billing/format';
import {
    forfeitWarning,
    money,
    PAYMENT_STARTED_KEY,
    renewalTerms,
} from '@modules/billing/subscription';
import { plural } from '@utils/plural';
import styles from './CheckoutModal.module.css';

type Quote = Output<'/api/billing/quote', 'GET'>;

const PAY_ID = 'checkout-pay';
/** Сколько секунд окно ждёт ссылку ЮKassa; дальше состояние показывает баннер страницы. */
const CONFIRMATION_WAIT_S = 15;

/** Свойства {@link CheckoutModal}. */
interface CheckoutModalProps {
    plan: BillingPaidPlan;
    onClose: () => void;
    /** Платёж уже есть или подписка могла измениться: страница перечитывает их */
    onPaymentKnown: () => void;
}

/**
 * Сбой, после которого создание платежа повторяется с тем же ключом: сеть или 5xx Go.
 * @param error пойманная ошибка
 */
const retryable = (error: unknown): boolean =>
    error instanceof BffError && (error.kind === 'network' || error.status === 502);

/**
 * Окно подтверждения перед оплатой (кадры «Оплата: подтверждение Lite», «Телефон: подтверждение
 * Pro»): условия с сервера, затем платёж и переход на страницу ЮKassa. Ключ идемпотентности один
 * на условия: повторы после сбоя и двойной клик не создают второй платёж.
 */
export function CheckoutModal({ plan, onClose, onPaymentKnown }: CheckoutModalProps) {
    const [quote, setQuote] = useState<Quote | 'loading' | 'error' | 'unavailable'>('loading');
    const [attempt, setAttempt] = useState(0);
    const [paying, setPaying] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [forfeit, setForfeit] = useState<string | null>(null);
    const key = useRef('');
    // состояние paying блокирует кнопку только после перерисовки; второй клик двойного приходит раньше
    const busyRef = useRef(false);
    // ожидание ссылки идёт до 15 с: ушедшего со страницы пользователя не уводим в ЮKassa
    const aliveRef = useRef(true);

    useEffect(() => {
        aliveRef.current = true;
        return () => {
            aliveRef.current = false;
        };
    }, []);

    useEffect(() => {
        const controller = new AbortController();
        setQuote('loading');
        api('GET', '/api/billing/quote', {
            params: { query: { plan } },
            init: { signal: controller.signal },
        }).then(
            (next) => {
                key.current = crypto.randomUUID();
                setForfeit(forfeitWarning(next, new Date()));
                setQuote(next);
            },
            (e: unknown) => {
                if (controller.signal.aborted) return;
                // тариф уже куплен в другой вкладке: повтор даст тот же ответ
                setQuote(
                    isBffError(e) && e.appCode === 'billing_plan_unavailable'
                        ? 'unavailable'
                        : 'error',
                );
            },
        );
        return () => controller.abort();
    }, [plan, attempt]);

    const create = (current: Quote) =>
        api('POST', '/api/billing/payments', {
            contentType: 'application/json',
            body: {
                quote_id: current.id,
                auto_renew: renewalTerms(current).autoRenew,
                idempotency_key: key.current,
            },
        });

    const pay = async (current: Quote) => {
        if (busyRef.current) return;
        busyRef.current = true;
        setPaying(true);
        setError(null);
        try {
            let payment = await create(current).catch((e: unknown) => {
                if (retryable(e)) return create(current);
                throw e;
            });
            sessionStorage.setItem(PAYMENT_STARTED_KEY, payment.id);
            // Workspace создаёт платёж в ЮKassa фоном: ссылка появляется через секунду-другую
            for (let i = 0; i < CONFIRMATION_WAIT_S; i++) {
                if (payment.confirmation_url || payment.status !== 'pending') break;
                await new Promise((resolve) => setTimeout(resolve, 1000));
                if (!aliveRef.current) return;
                payment = await api('GET', '/api/billing/payment', {
                    params: { query: { id: payment.id } },
                });
            }
            if (!aliveRef.current) return;
            if (payment.confirmation_url) {
                // кнопка остаётся заблокированной до ухода со страницы
                location.assign(payment.confirmation_url);
                return;
            }
            onClose();
            onPaymentKnown();
        } catch (e) {
            busyRef.current = false;
            setPaying(false);
            const code = isBffError(e) ? e.appCode : undefined;
            if (code === 'billing_quote_stale') {
                setAttempt((n) => n + 1);
                setError('Условия обновились. Проверьте их и оплатите ещё раз.');
            } else if (code === 'billing_payment_in_progress') {
                onClose();
                onPaymentKnown();
            } else if (code === 'billing_plan_unavailable') {
                setError('Этот тариф сейчас нельзя купить.');
                onPaymentKnown();
            } else if (code === 'billing_recurring_unavailable') {
                setAttempt((n) => n + 1);
                setError('Автопродление недоступно. Проверьте обновлённые условия.');
            } else if (retryable(e)) {
                setError('Оплата временно недоступна. Попробуйте позже.');
            } else {
                setError('Не удалось создать платёж. Попробуйте ещё раз.');
            }
        }
    };

    const close = () => {
        onClose();
        if (quote === 'unavailable') onPaymentKnown();
    };

    const name = PLAN_NAME[plan];
    return (
        <Modal
            title={`Перейти на ${name}?`}
            description={`${name} начнёт действовать сразу после оплаты, квота посчитается заново.`}
            initialFocusId={PAY_ID}
            locked={paying}
            onClose={close}
        >
            {quote === 'loading' && (
                <div key="skeleton" className={styles.terms} aria-busy="true">
                    <span key="a" className={styles.skeleton} />
                    <span key="b" className={styles.skeleton} />
                    <span key="c" className={styles.skeleton} />
                </div>
            )}
            {quote === 'error' && (
                <p key="quote-error" className={styles.error} role="alert">
                    Не удалось получить условия.{' '}
                    <button
                        key="retry"
                        type="button"
                        className={styles.link}
                        onClick={() => setAttempt((n) => n + 1)}
                    >
                        Повторить
                    </button>
                </p>
            )}
            {quote === 'unavailable' && (
                <p key="quote-unavailable" className={styles.error} role="alert">
                    Этот тариф сейчас нельзя купить.
                </p>
            )}
            {typeof quote === 'object' && (
                <div key="terms" className={styles.terms}>
                    <div key="plan" className={styles.row}>
                        <span key="label">Тариф</span>
                        <span key="value" className={styles.value}>
                            {name} ·{' '}
                            {plural(Math.floor(quote.limit_seconds / 3600), 'час', 'часа', 'часов')}{' '}
                            исполнения
                        </span>
                    </div>
                    <div key="today" className={styles.row}>
                        <span key="label">Списание сегодня</span>
                        <span key="value" className={styles.value}>
                            {money(quote.amount_due)}
                        </span>
                    </div>
                    <p key="renewal" className={styles.note}>
                        {renewalTerms(quote).line}.
                        {/* условия отмены говорят об автопродлении: без него они противоречат строке выше */}
                        {renewalTerms(quote).autoRenew && ` ${quote.cancellation_terms}`}
                    </p>
                    {forfeit && (
                        <p key="forfeit" className={styles.warning}>
                            {forfeit}
                        </p>
                    )}
                </div>
            )}
            {error && (
                <p key="error" className={styles.error} role="alert">
                    {error}
                </p>
            )}
            <div key="actions" className={styles.actions}>
                <Button key="cancel" variant="secondary" disabled={paying} onClick={close}>
                    Отмена
                </Button>
                <Button
                    key="pay"
                    id={PAY_ID}
                    loading={paying}
                    disabled={paying || typeof quote !== 'object'}
                    onClick={() => typeof quote === 'object' && pay(quote)}
                >
                    {error && !paying && typeof quote === 'object' ? 'Повторить' : 'Оплатить'}
                </Button>
            </div>
        </Modal>
    );
}
