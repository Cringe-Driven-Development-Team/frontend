import { listenTestApp, ORIGIN, upstream } from '../test/upstream.ts';
import { afterAll, beforeEach, expect, test } from 'bun:test';

import { createApp } from '../app.ts';
import { cookie } from '../test/session.ts';

const item = {
    id: 1,
    name: 'Галактики',
    updated_at: '2026-12-22T10:00:00Z',
    cells_count: 1,
    preview_code: '',
    has_active_session: false,
    comments_count: 0,
    owner_login: 'alice',
    role: 'viewer',
    is_shared: true,
};
const page = (items: unknown[]) => ({
    items,
    next_cursor: null,
    matched_count: items.length,
    total_count: 3,
});

const bff = await listenTestApp(createApp({ template: '', publicFiles: new Map() }));
const auth = await cookie();
let calls: URL[] = [];
let body: unknown;

beforeEach(() => {
    calls = [];
    body = page([item]);
    upstream.handle = (req) => {
        calls.push(new URL(req.url));
        return Response.json(body);
    };
});
afterAll(() => bff.stop());

const list = (query: string) =>
    fetch(new URL(`/api/notebooks/list?${query}`, bff.url), {
        headers: { Cookie: auth, Origin: ORIGIN, 'X-CSRF': '1' },
    });

test('фильтр доступа доходит до Go, роль и признак общего — до клиента', async () => {
    const res = await list('limit=24&access=shared_with_me');
    expect(res.status).toBe(200);
    expect(calls[0]?.searchParams.get('access')).toBe('shared_with_me');
    expect(await res.json()).toMatchObject({ items: [{ role: 'viewer', is_shared: true }] });
});

test('без фильтра параметр access в Go не уходит', async () => {
    expect((await list('limit=24')).status).toBe(200);
    expect(calls[0]?.searchParams.has('access')).toBe(false);
});

test('неизвестный фильтр — 400 до Go', async () => {
    expect((await list('access=other')).status).toBe(400);
    expect(calls).toHaveLength(0);
});

test('ответ Go без is_shared не по контракту — 502', async () => {
    const { is_shared: _, ...old } = item;
    body = page([old]);
    expect((await list('limit=24')).status).toBe(502);
});
