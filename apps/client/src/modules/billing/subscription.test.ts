import { describe, expect, test } from 'bun:test';
import type {
    BillingCatalogPlan,
    BillingCheckoutQuote,
    BillingPayment,
    BillingSubscription,
} from '@cdd/schemas/types';
import { forfeitWarning, money, paymentNotice, planCardState, renewalTerms } from './subscription';

const N = '\u00a0';
const rub = (amount_minor: number) => ({ amount_minor, currency: 'RUB' as const });

const profile = { vcpu_count: 1, memory_bytes: 2147483648 };
const plans: BillingCatalogPlan[] = [
    {
        id: 'free',
        name: 'Free',
        monthly_price: rub(0),
        limit_seconds: 7200,
        resource_profile: profile,
    },
    {
        id: 'lite',
        name: 'Lite',
        monthly_price: rub(85000),
        limit_seconds: 72000,
        resource_profile: profile,
    },
    {
        id: 'pro',
        name: 'Pro',
        monthly_price: rub(320000),
        limit_seconds: 216000,
        resource_profile: profile,
    },
];

const quote: BillingCheckoutQuote = {
    id: '4022e160-ecdf-44c1-a88e-124cb9cdfbb1',
    plan: 'lite',
    limit_seconds: 72000,
    amount_due: rub(85000),
    renewal_amount: rub(85000),
    estimated_next_charge_at: '2027-01-21T09:00:00Z',
    expires_at: '2026-12-21T09:15:00Z',
    cancellation_terms: 'Отменить можно в любой момент.',
    replaces_plan: null,
    replaces_period_end: null,
    forfeited_seconds: 0,
};

const free: BillingSubscription = {
    plan: 'free',
    period_start: '2026-12-01T00:00:00Z',
    period_end: '2027-01-01T00:00:00Z',
    paid_until: null,
    renewal_status: 'off',
    next_charge_at: null,
    latest_payment_id: null,
};
const lite: BillingSubscription = {
    plan: 'lite',
    period_start: '2026-12-07T00:00:00Z',
    period_end: '2027-01-07T00:00:00Z',
    paid_until: '2027-01-07T00:00:00Z',
    renewal_status: 'scheduled',
    next_charge_at: '2027-01-21T00:00:00Z',
    latest_payment_id: null,
};

const payment: BillingPayment = {
    id: '5fe04fa8-51eb-4b60-8051-a172aa1d53e7',
    kind: 'purchase',
    plan: 'lite',
    amount: rub(85000),
    status: 'pending',
    confirmation_url: null,
};

test('money: копейки в рубли с неразрывными пробелами', () => {
    expect(money(rub(85000))).toBe(`850${N}₽`);
    expect(money(rub(320000))).toBe(`3${N}200${N}₽`);
});

describe('renewalTerms', () => {
    test('с датой списания — автопродление и строка «Дальше»', () => {
        expect(renewalTerms(quote)).toEqual({
            autoRenew: true,
            line: `Дальше 850${N}₽ ежемесячно, с 21 января`,
        });
    });
    test('без даты — разовая покупка', () => {
        expect(renewalTerms({ ...quote, estimated_next_charge_at: null })).toEqual({
            autoRenew: false,
            line: 'Без автопродления: через месяц тариф сменится на Free',
        });
    });
});

describe('forfeitWarning', () => {
    test('покупка с Free — без предупреждения', () => {
        expect(forfeitWarning(quote, new Date('2026-12-22T00:00:00Z'))).toBeNull();
    });
    test('смена Lite → Pro — часы и дни из quote', () => {
        const change = {
            ...quote,
            plan: 'pro' as const,
            replaces_plan: 'lite' as const,
            forfeited_seconds: 27360,
            replaces_period_end: '2027-01-07T00:00:00Z',
        };
        expect(forfeitWarning(change, new Date('2026-12-22T00:00:00Z'))).toBe(
            'Неиспользованные 7,6 ч и 16 дней Lite сгорят. Можно сначала их израсходовать и перейти позже.',
        );
    });
});

describe('planCardState', () => {
    test('Free', () => {
        expect(planCardState(free, plans)).toEqual({
            caption: 'Бесплатно · квота обновится 1 января',
            action: 'upgrade',
        });
    });
    test('платный с автопродлением', () => {
        expect(planCardState(lite, plans)).toEqual({
            caption: `850${N}₽ в месяц · следующее списание 21 января`,
            action: 'cancel',
        });
    });
    test('отменённый', () => {
        expect(
            planCardState({ ...lite, renewal_status: 'canceled', next_charge_at: null }, plans),
        ).toEqual({
            caption: 'Подписка отменена · Lite действует до 7 января, затем — Free',
            action: null,
        });
    });
    test.each(['off', 'failed'] as const)('без автопродления: %s', (renewal_status) => {
        expect(planCardState({ ...lite, renewal_status, next_charge_at: null }, plans)).toEqual({
            caption: 'Действует до 7 января, затем — Free',
            action: null,
        });
    });
    test('продление идёт', () => {
        expect(
            planCardState({ ...lite, renewal_status: 'processing', next_charge_at: null }, plans),
        ).toEqual({
            caption: 'Идёт продление',
            action: null,
        });
    });
});

describe('paymentNotice', () => {
    const flags = [
        [false, false],
        [true, false],
        [true, true],
    ] as const;
    test.each(flags)('pending с адресом подтверждения — «continue» (%p, %p)', (started, shown) => {
        const open = { ...payment, confirmation_url: 'https://yoomoney.ru/checkout' };
        expect(paymentNotice(open, started, shown)).toBe('continue');
    });
    test.each(flags)('pending покупки без адреса — всегда «pending» (%p, %p)', (started, shown) => {
        expect(paymentNotice(payment, started, shown)).toBe('pending');
    });
    test('pending продления — без баннера', () => {
        expect(paymentNotice({ ...payment, kind: 'renewal' }, true, false)).toBeNull();
    });
    test('verification_required — «verification»', () => {
        expect(paymentNotice({ ...payment, status: 'verification_required' }, false, false)).toBe(
            'verification',
        );
    });
    test.each(['failed', 'canceled'] as const)(
        '%s — только для начатого здесь и не показанного',
        (status) => {
            const p = { ...payment, status };
            expect(paymentNotice(p, true, false)).toBe('failed');
            expect(paymentNotice(p, true, true)).toBeNull();
            expect(paymentNotice(p, false, false)).toBeNull();
        },
    );
    test('succeeded — только для начатого здесь и не показанного', () => {
        const p = { ...payment, status: 'succeeded' as const };
        expect(paymentNotice(p, true, false)).toBe('succeeded');
        expect(paymentNotice(p, true, true)).toBeNull();
        expect(paymentNotice(p, false, false)).toBeNull();
    });
});
