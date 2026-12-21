import { listenTestApp, ORIGIN, upstream } from '../test/upstream.ts';
import { afterAll, beforeEach, expect, test } from 'bun:test';

import { createApp } from '../app.ts';
import { cookie } from '../test/session.ts';

const QUOTE = '4022e160-ecdf-44c1-a88e-124cb9cdfbb1';
const KEY = 'ac472573-c80b-4ce9-a703-7438f55c8733';
const PAYMENT = '5fe04fa8-51eb-4b60-8051-a172aa1d53e7';

const payment = {
    id: PAYMENT,
    kind: 'purchase',
    plan: 'lite',
    amount: { amount_minor: 85000, currency: 'RUB' },
    status: 'pending',
    confirmation_url: 'https://yoomoney.ru/checkout/payments/v2/contract?orderId=1',
};

const bff = await listenTestApp(createApp({ template: '', publicFiles: new Map() }));
const auth = await cookie();
let calls: { method: string; url: URL; headers: Headers; body: string }[] = [];
let answer: () => Response;

beforeEach(() => {
    calls = [];
    answer = () => Response.json(payment, { status: 201 });
    upstream.handle = async (req) => {
        calls.push({
            method: req.method,
            url: new URL(req.url),
            headers: req.headers,
            body: await req.text(),
        });
        return answer();
    };
});
afterAll(() => bff.stop());

const pay = (body: object) =>
    fetch(new URL('/api/billing/payments', bff.url), {
        method: 'POST',
        body: JSON.stringify(body),
        headers: {
            Cookie: auth,
            Origin: ORIGIN,
            'X-CSRF': '1',
            'Content-Type': 'application/json',
        },
    });

test('POST /api/billing/payments передаёт ключ заголовком', async () => {
    const res = await pay({ quote_id: QUOTE, auto_renew: true, idempotency_key: KEY });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: PAYMENT, status: 'pending' });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe('POST');
    expect(calls[0]!.url.pathname).toEndWith('/billing/payments');
    expect(calls[0]!.headers.get('Idempotency-Key')).toBe(KEY);
    expect(JSON.parse(calls[0]!.body)).toEqual({ quote_id: QUOTE, auto_renew: true });
});

test('POST /api/billing/payments без ключа — 400', async () => {
    const res = await pay({ quote_id: QUOTE, auto_renew: true });
    expect(res.status).toBe(400);
    expect(calls).toHaveLength(0);
});

test('409 из Go пробрасывается с кодом', async () => {
    answer = () => Response.json({ code: 'billing_quote_stale', message: 'x' }, { status: 409 });
    const res = await pay({ quote_id: QUOTE, auto_renew: false, idempotency_key: KEY });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { appCode: string } }).error.appCode).toBe(
        'billing_quote_stale',
    );
});

test('GET /api/billing/quote?plan=free — 400', async () => {
    const res = await fetch(new URL('/api/billing/quote?plan=free', bff.url), {
        headers: { Cookie: auth, Origin: ORIGIN, 'X-CSRF': '1' },
    });
    expect(res.status).toBe(400);
    expect(calls).toHaveLength(0);
});

test('GET /api/billing/plans не кэшируется', async () => {
    answer = () => Response.json({ plans: [] });
    const res = await fetch(new URL('/api/billing/plans', bff.url), {
        headers: { Cookie: auth, Origin: ORIGIN, 'X-CSRF': '1' },
    });
    expect(res.headers.get('Cache-Control')).toContain('no-store');
});
