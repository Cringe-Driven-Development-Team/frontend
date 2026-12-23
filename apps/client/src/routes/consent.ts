import { PAGES } from '@cdd/bff/pages';
import { createRoute } from '@cdd-team/router';
import { ConsentPage } from '@pages/ConsentPage/ConsentPage';
import { authRoute } from './auth';

/** Согласие на доступ внешнего MCP-клиента: `/oauth/consent`. */
export const consentRoute = createRoute({
    getParentRoute: () => authRoute,
    path: PAGES.consent,
    component: ConsentPage,
});
