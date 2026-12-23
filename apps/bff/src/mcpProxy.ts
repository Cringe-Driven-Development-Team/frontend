import { env } from './env.ts';
import { createGoFetch } from './go/fetch.ts';
import { observeUpstream } from './go/metrics.ts';
import type { Server } from './log.ts';

/** Пути внешнего MCP-клиента: их целиком обслуживает Workspace. */
export const MACHINE_PATHS: ReadonlySet<string> = new Set([
    '/mcp',
    '/oauth/token',
    '/.well-known/oauth-protected-resource/mcp',
    '/.well-known/oauth-authorization-server',
]);

/** Заголовки клиента для Workspace. Cookie и JWT приложения сюда не входят. */
const FORWARDED = ['Authorization', 'Content-Type', 'Origin', 'MCP-Protocol-Version'];
const RETURNED = ['Content-Type', 'Cache-Control', 'WWW-Authenticate', 'Allow'];

/** Workspace отвечает на вызов инструмента до 30 с. */
const TIMEOUT_MS = 35_000;

/** Пути от корня сервиса, без `/api/v1`; ключ BFF машинным путям не нужен. */
const machineFetch = observeUpstream<[timeoutMs: number]>(
    'workspace',
    createGoFetch(new URL(env.WORKSPACE_API_URL).origin, undefined, env.workspaceTls),
);

/**
 * Прокси внешнего MCP и обмена кода OAuth в Workspace по mTLS: статус, тело и заголовки авторизации
 * возвращаются без изменений.
 * @param req запрос MCP-клиента
 * @param server сервер, принявший запрос
 * @returns ответ Workspace или 502, если он недоступен
 */
export async function proxyMachine(
    req: Request,
    server: Pick<Server, 'timeout'>,
): Promise<Response> {
    server.timeout(req, 40);
    const { pathname, search } = new URL(req.url);
    let res: Response;
    try {
        res = await machineFetch(
            `${pathname}${search}`,
            {
                method: req.method,
                headers: pick(req.headers, FORWARDED),
                body: req.body,
                signal: req.signal,
            },
            TIMEOUT_MS,
        );
    } catch {
        return new Response(null, { status: 502 });
    }
    return new Response(res.body, { status: res.status, headers: pick(res.headers, RETURNED) });
}

function pick(from: Headers, names: string[]): Headers {
    const headers = new Headers();
    for (const name of names) {
        const value = from.get(name);
        if (value !== null) headers.set(name, value);
    }
    return headers;
}
