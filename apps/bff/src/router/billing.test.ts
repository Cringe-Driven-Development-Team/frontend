import { listenTestApp, ORIGIN, upstream } from '../test/upstream.ts';
import { afterAll, beforeEach, expect, test } from 'bun:test';

import { createApp } from '../app.ts';
import { cookie } from '../test/session.ts';

const usage = {
    plan: 'lite',
    period_start: '2026-12-07T00:00:00Z',
    period_end: '2027-01-07T00:00:00Z',
    as_of: '2026-12-21T12:00:00Z',
    limit_seconds: 72000,
    used_seconds: 44640,
    remaining_seconds: 27360,
    daily_usage: [{ date: '2026-12-07', used_seconds: 44640 }],
    environment: {
        state: 'READY',
        vcpu_count: 1,
        memory_bytes: 2147483648,
        workspace_used_bytes: 251658240,
        workspace_available_bytes: 822083584,
    },
    resource_profile: { vcpu_count: 1, memory_bytes: 2147483648 },
};

const page = {
    items: [
        {
            session_id: '3fe04fa8-51eb-4b60-8051-a172aa1d53e7',
            notebook_id: 7,
            notebook_title: 'Лабораторная 3',
            started_at: '2026-12-21T11:05:00Z',
            ended_at: null,
            duration_seconds: 4680,
            stop_reason: null,
            stop_category: null,
            notebook_accessible: true,
            billable_seconds_in_period: 4680,
        },
    ],
    next_cursor: 'next',
    total: 35,
    as_of: '2026-12-21T12:00:00Z',
    period_start: '2026-12-07T00:00:00Z',
    period_end: '2027-01-07T00:00:00Z',
};

const bff = await listenTestApp(createApp({ template: '', publicFiles: new Map() }));
const auth = await cookie();
let calls: URL[] = [];
let answer: () => Response = () => Response.json(usage);

beforeEach(() => {
    calls = [];
    upstream.handle = (req) => {
        calls.push(new URL(req.url));
        return answer();
    };
});
afterAll(() => bff.stop());

const get = (path: string) =>
    fetch(new URL(path, bff.url), { headers: { Cookie: auth, Origin: ORIGIN, 'X-CSRF': '1' } });

test('расход квоты проксируется из Workspace', async () => {
    answer = () => Response.json(usage);
    const res = await get('/api/billing/usage');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(usage);
    expect(calls[0]!.pathname).toEndWith('/billing/usage');
});

test('остановленное окружение без данных принимается как null', async () => {
    const environment = {
        state: 'STOPPED',
        vcpu_count: null,
        memory_bytes: null,
        workspace_used_bytes: null,
        workspace_available_bytes: null,
    };
    answer = () => Response.json({ ...usage, environment });
    const res = await get('/api/billing/usage');
    expect(res.status).toBe(200);
    expect(((await res.json()) as { environment: unknown }).environment).toEqual(environment);
});

test('неизвестный тариф в ответе Go — 502', async () => {
    answer = () => Response.json({ ...usage, plan: 'gold' });
    const res = await get('/api/billing/usage');
    expect(res.status).toBe(502);
});

test('история передаёт курсор без размера страницы', async () => {
    answer = () => Response.json(page);
    const res = await get('/api/billing/usage/sessions?cursor=abc');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(page);
    expect(calls[0]!.pathname).toEndWith('/billing/usage/sessions');
    expect(calls[0]!.searchParams.get('cursor')).toBe('abc');
    expect(calls[0]!.searchParams.has('limit')).toBe(false);
});

test('первая страница истории — без курсора', async () => {
    answer = () => Response.json({ ...page, items: [], next_cursor: null, total: 0 });
    const res = await get('/api/billing/usage/sessions');
    expect(res.status).toBe(200);
    expect(calls[0]!.searchParams.has('cursor')).toBe(false);
});
