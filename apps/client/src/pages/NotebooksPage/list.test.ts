import { expect, test } from 'bun:test';
import type { NotebookListPage, NotebookSummary } from '@api/bff';
import { appendPage, fromFirstPage, removeItem } from './list';

const page = (ids: number[], matched: number, total: number): NotebookListPage => ({
    items: ids.map((id) => ({ id }) as NotebookSummary),
    next_cursor: null,
    matched_count: matched,
    total_count: total,
});

test('счётчик фильтра берётся из последней страницы', () => {
    const first = fromFirstPage(page([1, 2], 3, 10));
    expect(first).toMatchObject({ matchedCount: 3, totalCount: 10 });
    expect(appendPage(first, page([2, 3], 4, 11))).toMatchObject({
        items: [{ id: 1 }, { id: 2 }, { id: 3 }],
        matchedCount: 4,
        totalCount: 11,
    });
});

test('удаление при фильтре уменьшает оба счётчика', () => {
    const loaded = fromFirstPage(page([1, 2], 2, 10));
    expect(removeItem(loaded, 1)).toMatchObject({ matchedCount: 1, totalCount: 9 });
    expect(removeItem(loaded, 5)).toBe(loaded);
});
