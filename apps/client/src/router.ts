import { createRouter } from '@cdd-team/router';
import { routeTree } from './routes/routeTree';

/** Роутер приложения. `VITE_BASEPATH` задаёт только демо-сборка: она может жить в подкаталоге. */
export const router = createRouter({ routeTree, basepath: import.meta.env.VITE_BASEPATH });

declare module '@cdd-team/router' {
    interface Register {
        router: typeof router;
    }
}
