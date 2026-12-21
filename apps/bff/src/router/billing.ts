import {
    billingPaymentIdInput,
    billingPaymentInput,
    billingQuoteInput,
    billingSessionsInput,
} from '@cdd/schemas/validate';

import { route } from '../http.ts';

/**
 * Квота и подписка пользователя сессии — прокси в Workspace: расход периода, история сессий,
 * тарифы, условия покупки, платежи ЮKassa и отмена автопродления.
 */
export const billing = [
    route({
        method: 'GET',
        path: '/api/billing/usage',
        access: 'authed',
        handle: ({ go }) => go.getBillingUsage(),
    }),
    /** История от новых к старым; размер страницы выбирает Workspace */
    route({
        method: 'GET',
        path: '/api/billing/usage/sessions',
        access: 'authed',
        input: { from: 'query', validate: billingSessionsInput },
        handle: ({ go }, input) => go.listBillingSessions(input.cursor),
    }),
    route({
        method: 'GET',
        path: '/api/billing/plans',
        access: 'authed',
        noStore: true,
        handle: ({ go }) => go.getBillingPlans(),
    }),
    route({
        method: 'GET',
        path: '/api/billing/subscription',
        access: 'authed',
        noStore: true,
        handle: ({ go }) => go.getBillingSubscription(),
    }),
    route({
        method: 'GET',
        path: '/api/billing/quote',
        access: 'authed',
        noStore: true,
        input: { from: 'query', validate: billingQuoteInput },
        handle: ({ go }, input) => go.getBillingQuote(input.plan),
    }),
    /** Ключ идемпотентности приходит от клиента: он один на попытку и повторяется после сбоя */
    route({
        method: 'POST',
        path: '/api/billing/payments',
        access: 'authed',
        noStore: true,
        input: { from: 'json', validate: billingPaymentInput },
        handle: ({ go }, { idempotency_key, ...body }) =>
            go.createBillingPayment(body, idempotency_key),
    }),
    route({
        method: 'GET',
        path: '/api/billing/payment',
        access: 'authed',
        noStore: true,
        input: { from: 'query', validate: billingPaymentIdInput },
        handle: ({ go }, input) => go.getBillingPayment(input.id),
    }),
    /** Отключает будущие списания; оплаченный период сохраняется */
    route({
        method: 'POST',
        path: '/api/billing/subscription/cancel',
        access: 'authed',
        noStore: true,
        handle: ({ go }) => go.cancelBillingRenewal(),
    }),
] as const;
