import { NOTEBOOK_IMPORT_FILE_BYTES } from '@cdd/schemas/validate';

/** Итог предварительной проверки файла перед отправкой в Workspace. */
export type ImportSelection =
    | { name: string; cells: number; nbformat: number | undefined }
    | { error: string };

/**
 * Читает только сведения для диалога. Workspace проверяет структуру nbformat при импорте.
 * @param file исходный файл блокнота
 */
export async function inspectNotebookFile(file: File): Promise<ImportSelection> {
    if (!/\.ipynb$/i.test(file.name)) return { error: 'Нужен файл с расширением .ipynb' };
    if (file.size === 0) return { error: 'Файл пустой' };
    if (file.size > NOTEBOOK_IMPORT_FILE_BYTES) return { error: 'Файл больше 128 МиБ' };

    const name = file.name.replace(/\.ipynb$/i, '').trim();
    if (name.length === 0 || [...name].length > 128) {
        return {
            error: 'Переименуйте файл. В названии блокнота должно быть от 1 до 128 символов',
        };
    }

    let document: unknown;
    try {
        document = JSON.parse(
            new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()),
        );
    } catch {
        return { error: 'Не удалось прочитать файл. Он повреждён или это не блокнот Jupyter' };
    }
    if (
        document === null ||
        typeof document !== 'object' ||
        !('cells' in document) ||
        !Array.isArray(document.cells)
    ) {
        return { error: 'В файле нет списка ячеек. Проверьте, что это блокнот Jupyter' };
    }
    const nbformat = 'nbformat' in document ? document.nbformat : undefined;
    return {
        name,
        cells: document.cells.length,
        nbformat: typeof nbformat === 'number' ? nbformat : undefined,
    };
}
