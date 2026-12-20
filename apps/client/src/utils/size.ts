/**
 * Формат объёма файла или квоты.
 * @param bytes количество байт
 */
export function formatFileSize(bytes: number): string {
    const units = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ'];
    const index = Math.min(units.length - 1, Math.floor(Math.log2(Math.max(1, bytes)) / 10));
    const value = new Intl.NumberFormat('ru', { maximumFractionDigits: 1 }).format(
        bytes / 1024 ** index,
    );
    return `${value} ${units[index]}`;
}
