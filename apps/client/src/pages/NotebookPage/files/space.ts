/** Файлы, разделённые по свободному месту. */
type Split<T> = { fits: T[]; rejected: T[] };

/**
 * Делит выбранные файлы по свободному месту: каждый принятый уменьшает остаток для следующих.
 * @param rows файлы в порядке загрузки
 * @param available свободное место в байтах
 */
export function splitBySpace<T extends { file: { size: number } }>(
    rows: T[],
    available: number,
): Split<T> {
    const split: Split<T> = { fits: [], rejected: [] };
    let left = available;
    for (const row of rows) {
        if (row.file.size > left) {
            split.rejected.push(row);
            continue;
        }
        left -= row.file.size;
        split.fits.push(row);
    }
    return split;
}
