import { expect, test } from 'bun:test';
import type { BillingUsageSession, BillingUsageSessionsPage } from '@cdd/schemas/types';
import { back, forward, pushPage, range, sessionLink } from './pager';

const session = (over: Partial<BillingUsageSession> = {}): BillingUsageSession => ({
    session_id: '3fe04fa8-51eb-4b60-8051-a172aa1d53e7',
    notebook_id: 7,
    notebook_title: 'Лабораторная 3',
    started_at: '2026-12-21T11:05:00Z',
    ended_at: '2026-12-21T12:23:00Z',
    duration_seconds: 4680,
    stop_reason: 'requested',
    stop_category: 'manual',
    notebook_accessible: true,
    billable_seconds_in_period: 4680,
    ...over,
});

const page = (count: number, next: string | null, total = 35): BillingUsageSessionsPage => ({
    items: Array.from({ length: count }, () => session()),
    next_cursor: next,
    total,
    as_of: '2026-12-21T12:00:00Z',
    period_start: '2026-12-07T00:00:00Z',
    period_end: '2027-01-07T00:00:00Z',
});

test('«Далее» после «Назад» открывает страницу из памяти', () => {
    const pager = pushPage(pushPage(null, page(6, 'a')), page(6, 'b'));
    expect(pager.index).toBe(1);
    const previous = back(pager);
    expect(previous.index).toBe(0);
    expect(forward(previous)).toEqual({ pages: pager.pages, index: 1 });
});

test('«Далее» на последней загруженной странице просит загрузку', () => {
    expect(forward(pushPage(null, page(6, 'a')))).toBe('load');
});

test('без next_cursor дальше идти некуда', () => {
    const pager = pushPage(null, page(1, null, 1));
    expect(forward(pager)).toBe(pager);
});

test('«Назад» на первой странице ничего не меняет', () => {
    const pager = pushPage(null, page(6, 'a'));
    expect(back(pager)).toBe(pager);
});

test('подпись диапазона — с учётом страниц и склонения', () => {
    expect(range(pushPage(null, page(6, 'a')))).toBe('1–6 из 35 сессий');
    expect(range(pushPage(pushPage(null, page(6, 'a')), page(6, 'b')))).toBe('7–12 из 35 сессий');
    expect(range(pushPage(null, page(1, null, 1)))).toBe('1–1 из 1 сессии');
    expect(range(pushPage(null, page(2, null, 2)))).toBe('1–2 из 2 сессий');
});

test('недоступный блокнот — без ссылки', () => {
    expect(sessionLink(session())).toBe(7);
    expect(sessionLink(session({ notebook_accessible: false }))).toBeNull();
});
