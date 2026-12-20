import { billingSessionsInput } from '@cdd/schemas/validate';

import { route } from '../http.ts';

/** Квота исполнения пользователя сессии: расход периода и история сессий окружения — прокси в Workspace. */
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
] as const;
