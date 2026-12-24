import { expect, test } from 'bun:test';
import { splitByMarks, withSameNames } from './marks';

const pieces = (text: string, marks: Parameters<typeof splitByMarks>[1]) =>
    splitByMarks([{ text }], marks).map((piece) => [piece.text, piece.mark]);

test('одинаковые имена без поиска', () => {
    expect(pieces('x + x', withSameNames([], [{ from: 4, to: 5 }]))).toEqual([
        ['x + ', undefined],
        ['x', 'same'],
    ]);
});

test('без имён отметки поиска остаются тем же массивом', () => {
    const marks = [{ from: 0, to: 1, current: true }];
    expect(withSameNames(marks, [])).toBe(marks);
});

test('при пересечении видна отметка поиска', () => {
    const search = [
        { from: 2, to: 4, current: false },
        { from: 8, to: 14, current: true },
    ];
    const names = [
        { from: 0, to: 6 },
        { from: 9, to: 12 },
        { from: 16, to: 18 },
    ];
    expect(pieces('abcdefghijklmnopqrs', withSameNames(search, names))).toEqual([
        ['ab', 'same'],
        ['cd', 'match'],
        ['ef', 'same'],
        ['gh', undefined],
        ['ijklmn', 'current'],
        ['op', undefined],
        ['qr', 'same'],
        ['s', undefined],
    ]);
});
