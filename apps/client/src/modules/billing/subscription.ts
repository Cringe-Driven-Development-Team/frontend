import type {
    BillingCatalogPlan,
    BillingCheckoutQuote,
    BillingMoney,
    BillingPayment,
    BillingSubscription,
} from '@cdd/schemas/types';
import { plural } from '@utils/plural';
import { dayMonth, PLAN_NAME, quotaTime } from './format';

const rubles = new Intl.NumberFormat('ru', { maximumFractionDigits: 2 });
const DAY = 24 * 60 * 60 * 1000;

/**
 * Сумма «3 200 ₽»: число и знак не разрываются переносом строки.
 * @param value сумма в копейках
 */
export function money(value: BillingMoney): string {
    return `${rubles.format(value.amount_minor / 100)}\u00a0₽`.replace(/\s/g, '\u00a0');
}

/**
 * Автопродление по условиям покупки и строка о следующем списании: при недоступном
 * автопродлении сервер не даёт даты, и будущее списание не обещается. Условия отмены
 * сервера говорят об автопродлении, поэтому без него не показываются. Точка в их конце убирается.
 * @param quote условия покупки
 */
export function renewalTerms(quote: BillingCheckoutQuote): { autoRenew: boolean; line: string } {
    if (!quote.estimated_next_charge_at) {
        return {
            autoRenew: false,
            line: 'Без автопродления: через месяц тариф сменится на Free',
        };
    }
    return {
        autoRenew: true,
        line: `Дальше ${money(quote.renewal_amount)} ежемесячно, с ${dayMonth(quote.estimated_next_charge_at)}. ${quote.cancellation_terms.trim().replace(/\.$/, '')}`,
    };
}

/**
 * Предупреждение о сгорании остатка при смене платного тарифа; при покупке с Free — `null`.
 * @param quote условия покупки
 * @param now текущий момент для подсчёта оставшихся дней
 */
export function forfeitWarning(quote: BillingCheckoutQuote, now: Date): string | null {
    if (!quote.replaces_plan || !quote.replaces_period_end) return null;
    const days = Math.max(
        0,
        Math.ceil((new Date(quote.replaces_period_end).getTime() - now.getTime()) / DAY),
    );
    return (
        `Сгорит остаток ${PLAN_NAME[quote.replaces_plan]}: ${quotaTime(quote.forfeited_seconds)} и ` +
        `${plural(days, 'день', 'дня', 'дней')}. Можно сначала израсходовать его и перейти позже`
    );
}

/** Подзаголовок карточки текущего тарифа и действие кнопки в её шапке. */
export type PlanCardState = { caption: string; action: 'upgrade' | 'cancel' | null };

/**
 * Состояние карточки текущего тарифа по подписке.
 * @param sub действующая подписка
 * @param plans каталог тарифов — цена текущего
 */
export function planCardState(
    sub: BillingSubscription,
    plans: BillingCatalogPlan[],
): PlanCardState {
    if (sub.plan === 'free') {
        return {
            caption: `Бесплатно · квота обновится ${dayMonth(sub.period_end)}`,
            action: 'upgrade',
        };
    }
    const until = dayMonth(sub.paid_until ?? sub.period_end);
    switch (sub.renewal_status) {
        case 'scheduled': {
            const price = plans.find((plan) => plan.id === sub.plan)?.monthly_price;
            const next = sub.next_charge_at ? dayMonth(sub.next_charge_at) : until;
            return {
                caption: `${price ? `${money(price)} в месяц · ` : ''}следующее списание ${next}`,
                action: 'cancel',
            };
        }
        case 'canceled':
            return {
                caption: `Подписка отменена · ${PLAN_NAME[sub.plan]} действует до ${until}, затем Free`,
                action: null,
            };
        case 'processing':
            return { caption: 'Идёт продление', action: null };
        case 'off':
        case 'failed':
            return { caption: `Действует до ${until}, затем Free`, action: null };
    }
}

/** Что показать по последнему платежу: баннер, тост успеха или ничего. */
export type PaymentNotice =
    | 'continue'
    | 'pending'
    | 'verification'
    | 'canceled'
    | 'failed'
    | 'succeeded'
    | null;

/** Ключ `sessionStorage`: id платежа, начатого в этой вкладке. */
export const PAYMENT_STARTED_KEY = 'billing:payment-started';
/** Ключ `sessionStorage`: id платежа, итог которого уже показан. */
export const PAYMENT_SHOWN_KEY = 'billing:payment-shown';

/**
 * Уведомление по последнему платежу. Текущее серверное состояние (ожидание) видно всегда; итог
 * (успех, отмена, отказ) — один раз и только во вкладке, где оплату начали.
 * @param payment последний платёж владельца
 * @param startedHere платёж начат в этой вкладке
 * @param alreadyShown итог этого платежа уже показан
 */
export function paymentNotice(
    payment: BillingPayment,
    startedHere: boolean,
    alreadyShown: boolean,
): PaymentNotice {
    const once = startedHere && !alreadyShown;
    switch (payment.status) {
        case 'pending':
            if (payment.confirmation_url) return 'continue';
            return payment.kind === 'purchase' ? 'pending' : null;
        case 'verification_required':
            return 'verification';
        case 'failed':
        case 'canceled':
        case 'succeeded':
            return once ? payment.status : null;
    }
}
