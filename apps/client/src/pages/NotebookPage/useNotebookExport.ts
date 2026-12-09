import { api, onSessionClosing, sessionGuard } from '@api/bff';
import { useLayoutEffect, useRef, useState } from '@cdd-team/react';
import { flush, useNotebookStore } from '@stores/notebook';
import { hideSnackbar, showSnackbar } from '@stores/snackbar';
import { showToast } from '@stores/toast';

type ExportPhase = 'idle' | 'saving' | 'downloading';

function exportFilename(disposition: string, fallback: string): string {
    const encoded = /;\s*filename\*=utf-8'[^']*'([^;\s]+)/i.exec(disposition)?.[1];
    if (encoded) {
        try {
            return decodeURIComponent(encoded);
        } catch {
            // Если имя в filename* повреждено, читаем обычный filename.
        }
    }
    const basic = /;\s*filename=(?:"((?:[^"\\]|\\.)*)"|([^;\s]+))/i.exec(disposition);
    return basic?.[1]?.replace(/\\(.)/g, '$1') ?? basic?.[2] ?? fallback;
}

/**
 * Скачивает сохранённый снимок и отменяет ожидание при смене страницы или сессии.
 * @param notebookId открытый блокнот
 * @param readOnly режим без локальных правок
 */
export function useNotebookExport(notebookId: number, readOnly: boolean) {
    const [phase, setPhase] = useState<ExportPhase>('idle');
    const lifetime = useRef<AbortSignal | null>(null);
    const active = useRef<AbortSignal | null>(null);
    const snackbar = useRef<number | undefined>(undefined);
    const clearError = () => {
        if (snackbar.current !== undefined) hideSnackbar(snackbar.current);
        snackbar.current = undefined;
    };

    useLayoutEffect(() => {
        const page = new AbortController();
        lifetime.current = page.signal;
        setPhase('idle');
        return () => {
            page.abort();
            lifetime.current = null;
            clearError();
        };
    }, [notebookId, readOnly]);

    async function start() {
        const page = lifetime.current;
        const notebook = useNotebookStore.getState();
        if (!page || active.current === page || notebook.notebookId !== notebookId) return;
        const request = new AbortController();
        const signal = AbortSignal.any([page, request.signal]);
        const guard = sessionGuard();
        const off = onSessionClosing(() => request.abort());
        active.current = page;
        clearError();
        try {
            if (!readOnly && notebook.status !== 'idle' && notebook.status !== 'saved') {
                setPhase('saving');
                while (!signal.aborted) {
                    const saved = await flush();
                    if (signal.aborted) return;
                    if (!saved.ok && saved.reason === 'edited') continue;
                    if (!saved.ok) {
                        if (!useNotebookStore.getState().error) {
                            snackbar.current = showSnackbar('Не удалось сохранить изменения');
                        }
                        return;
                    }
                    if (Object.keys(useNotebookStore.getState().drafts).length === 0) break;
                }
            }
            if (signal.aborted) return;
            guard();
            setPhase('downloading');
            const { blob, disposition } = await api('GET', '/api/notebooks/export', {
                params: { query: { id: notebookId } },
                init: { signal },
            });
            if (signal.aborted) return;
            const link = document.createElement('a');
            const url = URL.createObjectURL(blob);
            link.href = url;
            link.download = exportFilename(
                disposition,
                `${notebook.meta?.name ?? 'Блокнот'}.ipynb`,
            );
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 30_000);
            showToast('Блокнот скачан');
        } catch {
            if (!signal.aborted) {
                snackbar.current = showSnackbar('Не удалось скачать блокнот', {
                    label: 'Повторить',
                    onClick: () => void start(),
                });
            }
        } finally {
            off();
            if (active.current === page) active.current = null;
            if (!page.aborted) setPhase('idle');
        }
    }

    return { phase, start };
}
