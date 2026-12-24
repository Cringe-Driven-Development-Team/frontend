/** Отрезок текста ячейки. */
export interface TextRange {
    from: number;
    to: number;
}

/** Отметка в тексте одной ячейки: вхождение поиска (`current` — активное) или одинаковое имя. */
export interface SourceMark extends TextRange {
    current: boolean;
    /** То же имя, что выделено в редакторе, а не вхождение поиска */
    same?: boolean;
}

/** Пустой список вхождений: один на все ячейки, мемоизация по нему не сбрасывается. */
export const NO_MARKS: readonly SourceMark[] = [];

/** Кусок текста: исходный отрезок и метка, если кусок внутри отметки. */
export interface Piece<T> {
    text: string;
    segment: T;
    mark: 'match' | 'current' | 'same' | undefined;
}

/**
 * Добавляет к вхождениям поиска одинаковые имена. При пересечении остаётся отметка поиска.
 * @param marks вхождения поиска по возрастанию `from`, без перекрытий
 * @param names одинаковые имена, так же упорядоченные
 * @returns отметки для {@link splitByMarks}
 */
export function withSameNames(
    marks: readonly SourceMark[],
    names: readonly TextRange[],
): readonly SourceMark[] {
    if (names.length === 0) return marks;
    const result = [...marks];
    let next = 0;
    for (const { from, to } of names) {
        while (next < marks.length && marks[next]!.to <= from) next++;
        let at = from;
        for (let i = next; i < marks.length && marks[i]!.from < to; i++) {
            const mark = marks[i]!;
            if (mark.from > at)
                result.push({ from: at, to: mark.from, current: false, same: true });
            at = mark.to;
        }
        if (at < to) result.push({ from: at, to, current: false, same: true });
    }
    return result.toSorted((a, b) => a.from - b.from);
}

const kindOf = ({ current, same }: SourceMark): Piece<unknown>['mark'] =>
    same ? 'same' : current ? 'current' : 'match';

/**
 * Режет отрезки текста (токены или текст целиком) по границам вхождений. Склейка кусков равна
 * исходному тексту; вхождение на стыке отрезков даёт несколько кусков.
 * @param segments отрезки подряд
 * @param marks вхождения по возрастанию `from`, без перекрытий
 * @returns куски без пустых
 */
export function splitByMarks<T extends { text: string }>(
    segments: readonly T[],
    marks: readonly SourceMark[],
): Piece<T>[] {
    const pieces: Piece<T>[] = [];
    let start = 0;
    let next = 0;
    for (const segment of segments) {
        const { text } = segment;
        const end = start + text.length;
        let at = start;
        while (at < end) {
            while (next < marks.length && marks[next]!.to <= at) next++;
            const mark = marks[next];
            const inside = mark !== undefined && mark.from <= at;
            const stop = Math.min(end, inside ? mark.to : (mark?.from ?? end));
            pieces.push({
                text: text.slice(at - start, stop - start),
                segment,
                mark: inside ? kindOf(mark) : undefined,
            });
            at = stop;
        }
        start = end;
    }
    return pieces;
}
