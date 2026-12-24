import type { TextRange } from '@modules/search/marks';
import { NAMES } from './complete';
import { tokenizePython } from './tokenize';

/**
 * Остальные вхождения выделенного имени в коде ячейки. Строки, комментарии и ключевые слова не
 * участвуют; области видимости не учитываются.
 * @param source текст ячейки
 * @param from начало выделения
 * @param to конец выделения
 * @returns отрезки по возрастанию; пусто, если выделено не одно целое имя (пробелы после него не в счёт)
 */
export function findSameNames(source: string, from: number, to: number): TextRange[] {
    // двойной клик в Windows захватывает и пробелы после слова
    const selected = source.slice(from, to).replace(/[ \t]+$/, '');
    // разбор всей ячейки — только если выделение похоже на имя
    if (selected.match(NAMES)?.[0] !== selected) return [];
    const same: TextRange[] = [];
    let whole = false;
    let start = 0;
    for (const { type, text } of tokenizePython(source)) {
        if (type === 'text' || type === 'function')
            for (const match of text.matchAll(NAMES)) {
                if (match[0] !== selected) continue;
                const at = start + match.index;
                if (at === from) whole = true;
                else same.push({ from: at, to: at + selected.length });
            }
        start += text.length;
    }
    return whole ? same : [];
}

/**
 * Позиция в исходнике по позиции в textarea: поле отдаёт перевод строки CRLF одним символом.
 * @param source исходник, возможно с CRLF
 * @param at позиция в значении textarea
 * @returns позиция того же символа в исходнике
 */
export function sourceOffset(source: string, at: number): number {
    let offset = at;
    let crlf = source.indexOf('\r\n');
    while (crlf >= 0 && crlf < offset) {
        offset++;
        crlf = source.indexOf('\r\n', crlf + 2);
    }
    return offset;
}
