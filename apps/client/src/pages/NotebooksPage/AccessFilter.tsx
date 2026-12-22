import type { NotebookListAccess } from '@cdd/schemas/types';
import styles from './AccessFilter.module.css';

const OPTIONS: { label: string; value?: NotebookListAccess }[] = [
    { label: 'Все' },
    { label: 'Мои', value: 'owned' },
    { label: 'Общие со мной', value: 'shared_with_me' },
];

/** Свойства {@link AccessFilter}. */
interface AccessFilterProps {
    /** Выбранный фильтр; undefined — все блокноты */
    value: NotebookListAccess | undefined;
    onChange: (value: NotebookListAccess | undefined) => void;
}

/** Фильтр списка блокнотов: все, свои или общие со мной (Components → NotebookFilter). */
export function AccessFilter({ value, onChange }: AccessFilterProps) {
    return (
        <fieldset className={styles.filter} aria-label="Какие блокноты показать">
            {OPTIONS.map((option) => (
                <button
                    key={option.label}
                    type="button"
                    className={styles.segment}
                    aria-pressed={option.value === value}
                    onClick={() => onChange(option.value)}
                >
                    {option.label}
                </button>
            ))}
        </fieldset>
    );
}
