import { useState } from '@cdd-team/react';

import { api } from '@api/bff';
import type { BillingCatalogPlan, BillingSubscription } from '@cdd/schemas/types';
import { Button } from '@components/Button/Button';
import { Modal } from '@components/Modal/Modal';
import { dayMonth, PLAN_NAME } from '@modules/billing/format';
import { showToast } from '@stores/toast';
import { plural } from '@utils/plural';
import styles from './CheckoutModal.module.css';

const KEEP_ID = 'cancel-keep';

/** Свойства {@link CancelModal}. */
interface CancelModalProps {
    subscription: BillingSubscription;
    plans: BillingCatalogPlan[];
    onClose: () => void;
    /** Автопродление отключено: подписка с сервера после отмены */
    onCanceled: (subscription: BillingSubscription) => void;
}

/**
 * Подтверждение отмены подписки и перехода на Free (кадр «Отмена: подтверждение»): будущие
 * списания отключаются, оплаченный период сохраняется до `paid_until`.
 */
export function CancelModal({ subscription, plans, onClose, onCanceled }: CancelModalProps) {
    const [canceling, setCanceling] = useState(false);
    const [error, setError] = useState(false);
    const name = PLAN_NAME[subscription.plan];
    const until = dayMonth(subscription.paid_until ?? subscription.period_end);
    const free = plans.find((plan) => plan.id === 'free');
    const freeHours = free
        ? `: ${plural(Math.floor(free.limit_seconds / 3600), 'час', 'часа', 'часов')} исполнения в месяц`
        : '';

    const cancel = async () => {
        setCanceling(true);
        setError(false);
        try {
            const next = await api('POST', '/api/billing/subscription/cancel');
            showToast('Подписка отменена');
            onCanceled(next);
        } catch {
            setCanceling(false);
            setError(true);
        }
    };

    return (
        <Modal
            title="Отменить подписку?"
            description={`${name} будет действовать до ${until}, затем тариф сменится на Free${freeHours}.`}
            initialFocusId={KEEP_ID}
            locked={canceling}
            onClose={onClose}
        >
            {error && (
                <p key="error" className={styles.error} role="alert">
                    Не удалось отменить подписку. Попробуйте ещё раз.
                </p>
            )}
            <div key="actions" className={styles.actions}>
                <Button
                    key="keep"
                    id={KEEP_ID}
                    variant="secondary"
                    disabled={canceling}
                    onClick={onClose}
                >
                    Оставить {name}
                </Button>
                <Button
                    key="cancel"
                    variant="danger"
                    loading={canceling}
                    disabled={canceling}
                    onClick={cancel}
                >
                    Отменить подписку
                </Button>
            </div>
        </Modal>
    );
}
