import { useLayoutEffect, useRef, useState } from '@cdd-team/react';
import { findSameNames, sourceOffset } from '@modules/python/occurrences';
import type { TextRange } from '@modules/search/marks';

const NO_NAMES: readonly TextRange[] = [];

/**
 * Остальные вхождения имени, выделенного в редакторе кода. Пусто без фокуса и во время IME.
 * @param editorId id textarea
 * @param source текст ячейки: черновик или подтверждённый source
 * @param enabled редактор кода показан
 * @returns отрезки `source` по возрастанию
 */
export function useSameNames(
    editorId: string,
    source: string,
    enabled: boolean,
): readonly TextRange[] {
    /** `source` — текст, для которого посчитаны отрезки: к другому они не относятся */
    const [found, setFound] = useState<{ source: string; names: TextRange[] } | null>(null);
    const sourceRef = useRef(source);
    /** Пересчёт по текущему выделению; null — поле без фокуса или идёт IME */
    const updateRef = useRef<(() => void) | null>(null);
    useLayoutEffect(() => {
        sourceRef.current = source;
        // при отмене правки selectionchange приходит раньше нового текста
        updateRef.current?.();
    }, [source]);

    useLayoutEffect(() => {
        const editor = document.getElementById(editorId);
        if (!enabled || !(editor instanceof HTMLTextAreaElement)) return;
        const update = () => {
            const text = sourceRef.current;
            const names = findSameNames(
                text,
                sourceOffset(text, editor.selectionStart),
                sourceOffset(text, editor.selectionEnd),
            );
            setFound(names.length > 0 ? { source: text, names } : null);
        };
        const listen = () => {
            // конец IME может прийти уже после ухода фокуса
            if (document.activeElement !== editor) return;
            // у document: Safari шлёт selectionchange поля только ему
            document.addEventListener('selectionchange', update);
            updateRef.current = update;
            update();
        };
        const stop = () => {
            document.removeEventListener('selectionchange', update);
            updateRef.current = null;
            setFound(null);
        };
        editor.addEventListener('focus', listen);
        editor.addEventListener('blur', stop);
        editor.addEventListener('compositionstart', stop);
        editor.addEventListener('compositionend', listen);
        listen();
        return () => {
            editor.removeEventListener('focus', listen);
            editor.removeEventListener('blur', stop);
            editor.removeEventListener('compositionstart', stop);
            editor.removeEventListener('compositionend', listen);
            stop();
        };
    }, [editorId, enabled]);

    return found?.source === source ? found.names : NO_NAMES;
}
