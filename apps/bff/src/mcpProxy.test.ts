import { listenTestApp, ORIGIN, upstream } from './test/upstream.ts';
import { afterAll, beforeEach, expect, spyOn, test } from 'bun:test';

import { createApp } from './app.ts';
import { proxyMachine } from './mcpProxy.ts';
import { cookie } from './test/session.ts';

const METADATA = `${ORIGIN}/.well-known/oauth-protected-resource/mcp`;

const bff = await listenTestApp(createApp({ template: '', publicFiles: new Map() }));
let calls: { method: string; path: string; headers: Headers; body: string }[] = [];
let answer: () => Response | Promise<Response>;

beforeEach(() => {
    calls = [];
    answer = () => Response.json({});
    upstream.handle = async (req) => {
        const url = new URL(req.url);
        calls.push({
            method: req.method,
            path: url.pathname + url.search,
            headers: req.headers,
            body: await req.text(),
        });
        return answer();
    };
});
afterAll(() => bff.stop());

const send = (path: string, init?: RequestInit) => fetch(new URL(path, bff.url), init);
const rpc = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });

test('вперёд уходят только машинные заголовки, назад не приходит Set-Cookie', async () => {
    answer = () => Response.json({ ok: 1 }, { headers: { 'Set-Cookie': 'x=1', 'X-Inner': '1' } });
    const passed = {
        Authorization: 'Bearer mcp',
        'Content-Type': 'application/json',
        Origin: ORIGIN,
        'MCP-Protocol-Version': '2025-11-25',
    };
    const res = await send('/mcp?x=1', {
        method: 'POST',
        body: rpc,
        headers: { ...passed, Cookie: await cookie(), 'X-BFF-Key': 'forged' },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: 1 });
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(res.headers.get('X-Inner')).toBeNull();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ method: 'POST', path: '/mcp?x=1', body: rpc });
    for (const [name, value] of Object.entries(passed)) {
        expect(calls[0]!.headers.get(name)).toBe(value);
    }
    expect(calls[0]!.headers.get('Cookie')).toBeNull();
    expect(calls[0]!.headers.get('X-BFF-Key')).toBeNull();
});

test('401 отозванного или истёкшего токена сохраняет адрес метаданных', async () => {
    const challenge = `Bearer resource_metadata="${METADATA}", error="invalid_token"`;
    answer = () => new Response(null, { status: 401, headers: { 'WWW-Authenticate': challenge } });
    const res = await send('/mcp', {
        method: 'POST',
        body: rpc,
        headers: { Authorization: 'Bearer revoked' },
    });
    expect(res.status).toBe(401);
    expect(res.headers.get('WWW-Authenticate')).toBe(challenge);
});

test.each(['GET', 'DELETE'])('%s /mcp: 405 и Allow от Workspace', async (method) => {
    answer = () => new Response(null, { status: 405, headers: { Allow: 'POST' } });
    const res = await send('/mcp', { method });
    expect(res.status).toBe(405);
    expect(res.headers.get('Allow')).toBe('POST');
    expect(calls[0]!.method).toBe(method);
});

test('обмен кода: форма и отказ проходят без изменений', async () => {
    answer = () =>
        Response.json(
            { error: 'invalid_grant' },
            { status: 400, headers: { 'Cache-Control': 'no-store' } },
        );
    const res = await send('/oauth/token', {
        method: 'POST',
        body: new URLSearchParams({ grant_type: 'authorization_code', code: 'c' }),
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'invalid_grant' });
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(calls[0]).toMatchObject({
        path: '/oauth/token',
        body: 'grant_type=authorization_code&code=c',
    });
    expect(calls[0]!.headers.get('Content-Type')).toStartWith('application/x-www-form-urlencoded');
});

test.each(['/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-authorization-server'])(
    'метаданные %s',
    async (path) => {
        answer = () => Response.json({ resource: `${ORIGIN}/mcp` });
        const res = await send(path);
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ resource: `${ORIGIN}/mcp` });
        expect(calls[0]!.path).toBe(path);
    },
);

test('ответ дольше 10 с не обрывается', async () => {
    answer = async () => {
        await Bun.sleep(11_000);
        return Response.json({ ok: 1 });
    };
    const res = await send('/mcp', { method: 'POST', body: rpc });
    expect(res.status).toBe(200);
}, 20_000);

test('Workspace недоступен: 502', async () => {
    const fetching = spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('refused'));
    try {
        const res = await proxyMachine(new Request(`${ORIGIN}/mcp`), { timeout: () => {} });
        expect(res.status).toBe(502);
    } finally {
        fetching.mockRestore();
    }
});
