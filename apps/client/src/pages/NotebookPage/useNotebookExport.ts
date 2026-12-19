import { api, onSessionClosing, sessionGuard } from '@api/bff';
import type { NotebookExportFormat } from '@cdd/schemas/validate';
import { useLayoutEffect, useRef, useState } from '@cdd-team/react';
import { flush, useNotebookStore } from '@stores/notebook';
import { hideSnackbar, showSnackbar } from '@stores/snackbar';
import { showToast } from '@stores/toast';

type ExportPhase = 'idle' | 'saving' | 'downloading';

function exportFilename(disposition: string, fallback: string): string {
    let filename: string | undefined;
    const parameters = /;\s*([^=;\s]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;"\s]+))/g;
    for (const [, name, quoted, token] of disposition.matchAll(parameters)) {
        if (name?.toLowerCase() === 'filename') {
            filename ??= quoted?.replace(/\\(.)/g, '$1') ?? token;
        }
        if (name?.toLowerCase() === 'filename*' && token) {
            const encoded = /^utf-8'[^']*'(.+)$/i.exec(token)?.[1];
            if (!encoded) continue;
            try {
                return decodeURIComponent(encoded);
            } catch {
                // Если имя в filename* повреждено, читаем обычный filename.
            }
        }
    }
    return filename ?? fallback;
}

/**
 * Запрашивает файл после сохранения и возвращает его с именем для скачивания.
 * @returns файл или undefined при отмене либо отказе сохранить изменения
 */
export async function requestNotebookExport(
    notebookId: number,
    readOnly: boolean,
    signal: AbortSignal,
    setPhase: (phase: Exclude<ExportPhase, 'idle'>) => void,
    format: NotebookExportFormat = 'ipynb',
) {
    const notebook = useNotebookStore.getState();
    const guard = sessionGuard();
    if (
        !readOnly &&
        (notebook.structureBusy || (notebook.status !== 'idle' && notebook.status !== 'saved'))
    ) {
        setPhase('saving');
        while (!signal.aborted) {
            const saved = await flush();
            if (signal.aborted || (!saved.ok && saved.reason !== 'edited')) return;
            const current = useNotebookStore.getState();
            if (current.error && current.failure !== notebook.failure) return;
            if (saved.ok && Object.keys(current.drafts).length === 0) break;
        }
    }
    if (signal.aborted) return;
    guard();
    setPhase('downloading');
    const { blob, disposition } = await api('GET', '/api/notebooks/export', {
        params: { query: { id: notebookId, format } },
        init: { signal },
    });
    return {
        blob,
        filename: exportFilename(disposition, `${notebook.meta?.name ?? 'Блокнот'}.${format}`),
    };
}

/**
 * Скачивает сохранённый снимок и отменяет ожидание при смене страницы или сессии.
 * @param notebookId открытый блокнот
 * @param readOnly режим без локальных правок
 */
export function useNotebookExport(notebookId: number, readOnly: boolean) {
    const [phases, setPhases] = useState<Partial<Record<NotebookExportFormat, ExportPhase>>>({});
    const lifetime = useRef<AbortSignal | null>(null);
    const active = useRef<Partial<Record<NotebookExportFormat, AbortSignal>>>({});
    const saving = useRef<AbortSignal | null>(null);
    const snackbar = useRef<number | undefined>(undefined);
    const clearError = () => {
        if (snackbar.current !== undefined) hideSnackbar(snackbar.current);
        snackbar.current = undefined;
    };

    useLayoutEffect(() => {
        const page = new AbortController();
        lifetime.current = page.signal;
        setPhases({});
        return () => {
            page.abort();
            lifetime.current = null;
            clearError();
        };
    }, [notebookId, readOnly]);

    async function start(format: NotebookExportFormat) {
        const page = lifetime.current;
        const notebook = useNotebookStore.getState();
        if (
            !page ||
            saving.current === page ||
            active.current[format] === page ||
            notebook.notebookId !== notebookId
        )
            return;
        const request = new AbortController();
        const signal = AbortSignal.any([page, request.signal]);
        const off = onSessionClosing(() => request.abort());
        active.current[format] = page;
        clearError();
        let isSaving = false;
        try {
            const file = await requestNotebookExport(
                notebookId,
                readOnly,
                signal,
                (phase) => {
                    if (phase === 'saving') {
                        saving.current = page;
                        isSaving = true;
                    } else if (isSaving && saving.current === page) {
                        saving.current = null;
                        isSaving = false;
                    }
                    setPhases((current) => ({ ...current, [format]: phase }));
                },
                format,
            );
            if (signal.aborted) return;
            if (!file) {
                if (!useNotebookStore.getState().error) {
                    snackbar.current = showSnackbar('Не удалось сохранить изменения');
                }
                return;
            }
            const link = document.createElement('a');
            const url = URL.createObjectURL(file.blob);
            link.href = url;
            link.download = file.filename;
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 30_000);
            showToast('Блокнот скачан');
        } catch {
            if (!signal.aborted) {
                snackbar.current = showSnackbar('Не удалось скачать блокнот', {
                    label: 'Повторить',
                    onClick: () => void start(format),
                });
            }
        } finally {
            off();
            if (active.current[format] === page) {
                if (isSaving && saving.current === page) saving.current = null;
                delete active.current[format];
            }
            if (!page.aborted) setPhases((current) => ({ ...current, [format]: 'idle' }));
        }
    }

    return { phases, start };
}
