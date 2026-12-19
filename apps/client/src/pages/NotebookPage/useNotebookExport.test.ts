import { afterEach, expect, spyOn, test } from 'bun:test';
import { addCell, closeNotebook, useNotebookStore } from '@stores/notebook';
import { requestNotebookExport } from './useNotebookExport';

afterEach(() => closeNotebook());

test('отказ добавить ячейку во время ожидания отменяет запрос экспорта', async () => {
    const reply = Promise.withResolvers<Response>();
    const fetch = spyOn(globalThis, 'fetch').mockReturnValue(reply.promise);
    try {
        useNotebookStore.setState({ notebookId: 42, confirmed: { hash: 'saved', cells: [] } });
        const adding = addCell('code');
        const phases: string[] = [];
        const exporting = requestNotebookExport(42, false, new AbortController().signal, (phase) =>
            phases.push(phase),
        );
        expect(phases).toEqual(['saving']);
        reply.resolve(
            Response.json(
                {
                    error: {
                        code: 'PAYLOAD_TOO_LARGE',
                        message: 'Достигнут лимит ячеек',
                        appCode: 'validation_error',
                    },
                },
                { status: 413 },
            ),
        );
        expect(await adding).toBeUndefined();
        expect(await exporting).toBeUndefined();
        expect(useNotebookStore.getState().error).toBe('too_many_cells');
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(fetch.mock.calls[0]?.[0]).toBe('/api/cells/create');
    } finally {
        fetch.mockRestore();
    }
});

test.each([
    [
        'attachment; filename="Demo; filename*=UTF-8\'\'other; notes.ipynb"',
        "Demo; filename*=UTF-8''other; notes.ipynb",
    ],
    ['attachment; filename="fallback.ipynb"; filename*=UTF-8\'\'%D0%94.ipynb', 'Д.ipynb'],
    ['attachment; filename="fallback.ipynb"; filename*=UTF-8\'\'%FF', 'fallback.ipynb'],
])('имя файла из %s', async (disposition, filename) => {
    const fetch = spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response('{}', { headers: { 'Content-Disposition': disposition } }),
    );
    try {
        const file = await requestNotebookExport(42, true, new AbortController().signal, () => {});
        expect(file?.filename).toBe(filename);
    } finally {
        fetch.mockRestore();
    }
});

test('скачивает PDF с именем Workspace', async () => {
    const fetch = spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response('%PDF-1.7', {
            headers: {
                'Content-Type': 'application/pdf',
                'Content-Disposition': "attachment; filename*=UTF-8''%D0%94.pdf",
            },
        }),
    );
    try {
        const file = await requestNotebookExport(
            42,
            true,
            new AbortController().signal,
            () => {},
            'pdf',
        );
        expect(fetch.mock.calls[0]?.[0]).toBe('/api/notebooks/export?id=42&format=pdf');
        expect(file?.filename).toBe('Д.pdf');
        expect(await file?.blob.text()).toBe('%PDF-1.7');
    } finally {
        fetch.mockRestore();
    }
});
