import { PAGES } from '@cdd/bff/pages';
import { createRoute } from '@cdd-team/router';
import { BillingPage } from '@pages/BillingPage/BillingPage';
import { authRoute } from './auth';

/** Тариф и использование квоты: `/billing`. */
export const billingRoute = createRoute({
    getParentRoute: () => authRoute,
    path: PAGES.billing,
    component: BillingPage,
});
