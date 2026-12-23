import { mcpDecisionInput, mcpRevokeInput } from '@cdd/schemas/validate';

import { ApiError } from '../errors.ts';
import { route } from '../http.ts';
import { readConsentCookie } from '../session/cookies.ts';

const noConsent = () => new ApiError(404, 'Нет запроса согласия');

/**
 * Внешний MCP: согласие и подключения аккаунта. ID согласия берётся из cookie браузера, решение
 * принимается только для показанного запроса: новый запрос из другой вкладки его не подменит.
 */
export const mcp = [
    route({
        method: 'POST',
        path: '/api/mcp/consent/preview',
        access: 'authed',
        noStore: true,
        async handle({ go, headers }) {
            const id = readConsentCookie(headers);
            if (!id) throw noConsent();
            const { client_name } = await go.previewMcpConsent(id);
            return { id, client_name };
        },
    }),
    route({
        method: 'POST',
        path: '/api/mcp/consent/decision',
        access: 'authed',
        noStore: true,
        input: { from: 'json', validate: mcpDecisionInput },
        async handle({ go, headers }, { id, approve }) {
            if (id !== readConsentCookie(headers)) throw noConsent();
            return go.decideMcpConsent(id, approve);
        },
    }),
    route({
        method: 'GET',
        path: '/api/mcp/grants',
        access: 'authed',
        noStore: true,
        handle: ({ go }) => go.listMcpGrants(),
    }),
    route({
        method: 'POST',
        path: '/api/mcp/grants/revoke',
        access: 'authed',
        noStore: true,
        input: { from: 'json', validate: mcpRevokeInput },
        handle: ({ go }, { id }) => go.revokeMcpGrant(id),
    }),
] as const;
