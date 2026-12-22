import { expect, test } from 'bun:test';
import { splitBySpace } from './space';

const rows = (...sizes: number[]) => sizes.map((size) => ({ file: { size } }));

test('файлы, которые не помещаются вместе, отклоняются по порядку', () => {
    const [four, five, three] = rows(4, 5, 3);
    expect(splitBySpace([four!, five!, three!], 8)).toEqual({
        fits: [four!, three!],
        rejected: [five!],
    });
});

test('файл ровно в остаток и пустой файл при нулевом остатке проходят', () => {
    expect(splitBySpace(rows(8, 0), 8).rejected).toEqual([]);
    expect(splitBySpace(rows(1), 0).fits).toEqual([]);
});
