import { expect, test } from 'bun:test';
import { findSameNames, sourceOffset } from './occurrences';

/** Выделяет в `source` вхождение `selected` номер `nth` и возвращает начала остальных вхождений */
const starts = (source: string, selected: string, nth = 0): number[] => {
    let from = source.indexOf(selected);
    for (let i = 0; i < nth; i++) from = source.indexOf(selected, from + 1);
    return findSameNames(source, from, from + selected.length).map((range) => range.from);
};

test('остальные вхождения имени, без самого выделенного', () => {
    expect(findSameNames('x = 1\ny = x + x', 0, 1)).toEqual([
        { from: 10, to: 11 },
        { from: 14, to: 15 },
    ]);
    expect(starts('x = 1\ny = x + x', 'x', 1)).toEqual([0, 14]);
});

test('границы имени и регистр', () => {
    expect(starts('result = result_count + Result + my_result + result2', 'result')).toEqual([]);
    expect(starts('имя = имя + имя2', 'имя')).toEqual([6]);
});

test('объявление функции и атрибут — то же имя', () => {
    expect(starts('def run(): pass\nrun()\nobj.run', 'run')).toEqual([16, 26]);
});

test('строки, f-строки и комментарии не участвуют', () => {
    const source = 'a = "a"  # a\nf"{a}"\na';
    expect(starts(source, 'a')).toEqual([source.length - 1]);
    for (const nth of [1, 2, 3]) expect(starts(source, 'a', nth)).toEqual([]);
    expect(starts('"a"; "a"', '"a"')).toEqual([]);
});

test('не целое имя подсветку не включает', () => {
    const source = 'total = total + 1e5\nif total: e = total\nif e: pass';
    expect(findSameNames(source, 3, 3)).toEqual([]);
    for (const selected of ['tota', 'otal', ' total', 'total + 1e5', '+', 'if', 'e5', '1e5'])
        expect(starts(source, selected)).toEqual([]);
    expect(starts(source, 'total + 1e5\nif total')).toEqual([]);
    expect(starts(source, 'e', 0)).toEqual([]);
});

test('пробелы после имени не мешают: их захватывает двойной клик в Windows', () => {
    expect(starts('total = 1\nprint(total)', 'total ')).toEqual([16]);
    expect(starts('a = total  # b\ntotal', 'total  ')).toEqual([15]);
    expect(starts('a = 1\na', ' ')).toEqual([]);
    expect(starts('total\ntotal', 'total\n')).toEqual([]);
});

test('позиция поля переводится в исходник с CRLF', () => {
    const source = 'a = 1\r\nb = a\r\n\nc';
    const value = source.replaceAll('\r\n', '\n');
    for (const char of ['a', 'b', 'c'])
        expect(sourceOffset(source, value.lastIndexOf(char))).toBe(source.lastIndexOf(char));
    expect(sourceOffset('a\nb', 2)).toBe(2);
});
