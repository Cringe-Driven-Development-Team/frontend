import { listenTestApp, ORIGIN, upstream } from '../test/upstream.ts';
import { afterAll, beforeEach, expect, test } from 'bun:test';

import { createBff } from '../bff.ts';
import { returnPath } from '../pages.ts';
import { cookie } from '../test/session.ts';

const ID = 'a'.repeat(43);
const CONSENT = `__Host-Http-mcp-consent=${ID}`;
const TEMPLATE = '<script id="bootstrap" type="application/json"></script>';
const CALLBACK = 'http://127.0.0.1:38766/callback?code=c&state=s&iss=https%3A%2F%2Ftest.local';

const bff = await listenTestApp(createBff(TEMPLATE, new Map()));
const auth = await cookie();
let calls: { method: string; path: string; headers: Headers; body: string }[] = [];
let answer: () => Response;

beforeEach(() => {
    calls = [];
    answer = () => Response.json({});
    upstream.handle = async (req) => {
        calls.push({
            method: req.method,
            path: new URL(req.url).pathname,
            headers: req.headers,
            body: await req.text(),
        });
        return answer();
    };
});
afterAll(() => bff.stop());

const page = (path: string, headers: Record<string, string> = {}) =>
    fetch(new URL(path, bff.url), {
        redirect: 'manual',
        headers: { Accept: 'text/html', ...headers },
    });
const post = (path: string, body?: object, headers: Record<string, string> = {}) =>
    fetch(new URL(`/api/mcp/${path}`, bff.url), {
        method: 'POST',
        body: body && JSON.stringify(body),
        headers: {
            Cookie: `${auth}; ${CONSENT}`,
            Origin: ORIGIN,
            'X-CSRF': '1',
            ...(body && { 'Content-Type': 'application/json' }),
            ...headers,
        },
    });
const decide = (approve: boolean, id = ID) => post('consent/decision', { id, approve });

test('authorize создаёт согласие и ведёт на страницу', async () => {
    answer = () => Response.json({ id: ID });
    const res = await page('/oauth/authorize?client_id=codex&state=a&state=b');
    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe('/oauth/consent');
    expect(res.headers.getSetCookie()).toEqual([
        `${CONSENT}; Max-Age=900; Path=/; HttpOnly; Secure; SameSite=Lax`,
    ]);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ method: 'POST', path: '/api/v1/mcp/consents' });
    expect(JSON.parse(calls[0]!.body)).toEqual({ client_id: ['codex'], state: ['a', 'b'] });
    expect(calls[0]!.headers.get('Authorization')).toBeNull();
    expect(calls[0]!.headers.get('X-BFF-Key')).toBe('test-key');
});

test.each([
    ['неверные параметры OAuth', 400, 400],
    ['сбой Workspace', 500, 503],
])('authorize: %s', async (_name, upstreamStatus, status) => {
    answer = () => Response.json({ error: 'invalid_request' }, { status: upstreamStatus });
    const res = await page('/oauth/authorize?redirect_uri=https://evil.example');
    expect(res.status).toBe(status);
    expect(res.headers.get('Content-Type')).toStartWith('text/html');
    expect(res.headers.get('Location')).toBeNull();
    expect(res.headers.getSetCookie()).toEqual([]);
});

test('гость возвращается к согласию после входа', async () => {
    const res = await page('/oauth/consent');
    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe('/login?next=%2Foauth%2Fconsent');
});

test('returnPath принимает только ссылку на блокнот и страницу согласия', () => {
    const shared = `/p/${'a'.repeat(22)}`;
    expect(returnPath('/oauth/consent')).toBe('/oauth/consent');
    expect(returnPath(shared)).toBe(shared);
    for (const value of [
        '//evil.example',
        '/oauth/consent/../x',
        '/oauth/consent?x',
        '/oauth/authorize',
        undefined,
    ]) {
        expect(returnPath(value)).toBeUndefined();
    }
});

test('preview идёт с текущей сессией', async () => {
    answer = () => Response.json({ client_name: 'Codex', expires_at: '2026-12-23T12:15:00Z' });
    const res = await post('consent/preview');
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(await res.json()).toEqual({ id: ID, client_name: 'Codex' });
    expect(calls[0]).toMatchObject({ path: `/api/v1/mcp/consents/${ID}/preview`, body: '{}' });
    expect(calls[0]!.headers.get('Authorization')).toBe('Bearer access-token');
});

test.each([
    ['другой аккаунт', 403, 'access_denied'],
    ['истёкший или завершённый запрос', 404, 'not_found'],
])('%s: код не выдаётся', async (_name, status, error) => {
    answer = () => Response.json({ error }, { status });
    expect((await post('consent/preview')).status).toBe(status);
    const res = await decide(true);
    expect(res.status).toBe(status);
    expect(await res.text()).not.toContain('redirect_uri');
});

test.each([true, false])('решение approve=%p возвращает callback Workspace', async (approve) => {
    answer = () => Response.json({ redirect_uri: CALLBACK });
    const res = await decide(approve);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ redirect_uri: CALLBACK });
    expect(calls[0]!.path).toBe(`/api/v1/mcp/consents/${ID}/decision`);
    expect(JSON.parse(calls[0]!.body)).toEqual({ approve });
});

test('запрос, заменённый другой вкладкой, не решается', async () => {
    expect((await decide(true, 'b'.repeat(43))).status).toBe(404);
    expect(calls).toEqual([]);
});

test.each([
    ['без cookie согласия', auth],
    ['с путём вместо ID', `${auth}; __Host-Http-mcp-consent=../grants`],
])('preview %s: 404 без вызова Workspace', async (_name, value) => {
    expect((await post('consent/preview', undefined, { Cookie: value })).status).toBe(404);
    expect(calls).toEqual([]);
});

test('решение без сессии: 401 без вызова Workspace', async () => {
    const res = await post('consent/decision', { id: ID, approve: true }, { Cookie: CONSENT });
    expect(res.status).toBe(401);
    expect(calls).toEqual([]);
});

test.each([
    ['без X-CSRF', { 'X-CSRF': '' }],
    ['с чужого сайта', { Origin: 'https://evil.example' }],
])('CSRF: решение %s отклонено', async (_name, headers) => {
    const res = await post('consent/decision', { id: ID, approve: true }, headers);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { appCode: 'csrf_invalid' } });
    expect(calls).toEqual([]);
});

test('список подключений и отзыв', async () => {
    const grants = [{ id: 12, client_name: 'Codex', expires_at: '2027-01-22T12:00:00Z' }];
    answer = () => Response.json(grants);
    const list = await fetch(new URL('/api/mcp/grants', bff.url), {
        headers: { Cookie: auth, 'X-CSRF': '1' },
    });
    expect(await list.json()).toEqual(grants);

    answer = () => new Response(null, { status: 204 });
    expect((await post('grants/revoke', { id: 12 })).status).toBe(204);
    expect(calls[1]).toMatchObject({ method: 'DELETE', path: '/api/v1/mcp/grants/12' });
});
