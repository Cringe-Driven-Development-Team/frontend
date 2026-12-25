import { api, BffError, isBffError } from '@api/bff';
import { clsx } from '@cdd-team/clsx';
import { useEffect, useMemo, useRef, useState } from '@cdd-team/react';
import { useNavigate } from '@cdd-team/router';
import { Button } from '@components/Button/Button';
import { Icon } from '@components/Icon/Icon';
import { IconButton } from '@components/IconButton/IconButton';
import { Modal } from '@components/Modal/Modal';
import { showToast } from '@stores/toast';
import { plural } from '@utils/plural';
import { inspectNotebookFile, type ImportSelection } from './notebookImport';
import styles from './ImportNotebookDialog.module.css';

const CHOOSE_ID = 'choose-notebook-file';
const REMOVE_ID = 'remove-notebook-file';

type Ready = Extract<ImportSelection, { name: string }> & { file: File };
type Selection =
    | { kind: 'empty' }
    | { kind: 'checking'; file: File }
    | { kind: 'invalid'; error: string }
    | ({ kind: 'ready' } & Ready);

type Failure = { kind: 'replace' | 'retry' | 'unknown'; message: string };

function createImportOperation() {
    let version = 0;
    let sending = false;
    let alive = true;
    return {
        mount() {
            alive = true;
            return () => {
                alive = false;
                version++;
            };
        },
        nextSelection: () => ++version,
        isCurrent: (candidate: number) => alive && candidate === version,
        isAlive: () => alive,
        isSending: () => sending,
        setSending(value: boolean) {
            sending = value;
        },
    };
}

const formatSize = (bytes: number): string =>
    bytes >= 1024 * 1024
        ? `${new Intl.NumberFormat('ru', { maximumFractionDigits: 1 }).format(bytes / (1024 * 1024))} МиБ`
        : bytes >= 1024
          ? `${Math.round(bytes / 1024)} КиБ`
          : `${bytes} Б`;

/** Лимит ячеек импорта в Workspace: 413 не различает его с лимитами объёма содержимого. */
const MAX_IMPORT_CELLS = 100;

function importFailure(
    error: unknown,
    { cells, nbformat }: { cells: number; nbformat: number | undefined },
): Failure {
    if (isBffError(error)) {
        if (error.code === 'PAYLOAD_TOO_LARGE') {
            return {
                kind: 'replace',
                message:
                    cells > MAX_IMPORT_CELLS
                        ? `В файле ${plural(cells, 'ячейка', 'ячейки', 'ячеек')}, а загрузить можно не больше ${MAX_IMPORT_CELLS}. Разделите блокнот на несколько файлов`
                        : 'Текст каждой ячейки должен быть не больше 1 МиБ, а весь блокнот не больше 128 МиБ. Уменьшите файл и выберите его снова',
            };
        }
        if (error.code === 'BAD_REQUEST') {
            return {
                kind: 'replace',
                message:
                    nbformat !== undefined && nbformat !== 4
                        ? `Формат nbformat ${nbformat} не поддерживается. Сохраните блокнот в формате nbformat 4 и выберите файл снова`
                        : 'Файл повреждён или это не блокнот Jupyter. Откройте его в Jupyter, сохраните и выберите снова',
            };
        }
        if (error.appCode !== 'notebook_import_unknown') {
            return { kind: 'retry', message: 'Не удалось загрузить блокнот' };
        }
    }
    return {
        kind: 'unknown',
        message:
            'Неизвестно, загрузился ли блокнот. Проверьте, появился ли он в списке, прежде чем загружать снова',
    };
}

/**
 * Загружает один файл .ipynb. Пока идёт отправка, выбор и повторное действие заблокированы.
 * @param props действия закрытия и обновления списка блокнотов
 */
export function ImportNotebookDialog({
    onClose,
    onCheckList,
}: {
    onClose: () => void;
    onCheckList: () => void;
}) {
    const navigate = useNavigate();
    const input = useRef<HTMLInputElement>(null);
    const operation = useMemo(createImportOperation, []);
    const [selection, setSelection] = useState<Selection>({ kind: 'empty' });
    const [failure, setFailure] = useState<Failure | null>(null);
    const [pending, setPending] = useState(false);
    const [dragging, setDragging] = useState(false);

    useEffect(() => operation.mount(), [operation]);

    useEffect(() => {
        if (selection.kind === 'ready') {
            document.querySelector<HTMLButtonElement>(`#${REMOVE_ID} button`)?.focus();
        }
        if (selection.kind === 'invalid') document.getElementById(CHOOSE_ID)?.focus();
    }, [selection.kind]);

    const choose = () => input.current?.click();
    function close() {
        if (!operation.isSending()) onClose();
    }

    async function select(files: File[]) {
        if (operation.isSending() || files.length === 0) return;
        const version = operation.nextSelection();
        setFailure(null);
        if (files.length !== 1) {
            setSelection({ kind: 'invalid', error: 'Выберите один файл .ipynb' });
            return;
        }
        const file = files[0]!;
        setSelection({ kind: 'checking', file });
        const inspected = await inspectNotebookFile(file);
        if (!operation.isCurrent(version)) return;
        setSelection(
            'error' in inspected
                ? { kind: 'invalid', error: inspected.error }
                : {
                      kind: 'ready',
                      file,
                      ...inspected,
                  },
        );
    }

    function clear() {
        operation.nextSelection();
        setSelection({ kind: 'empty' });
        setFailure(null);
        requestAnimationFrame(() => document.getElementById(CHOOSE_ID)?.focus());
    }

    async function submit(event: Event) {
        event.preventDefault();
        if (
            selection.kind !== 'ready' ||
            operation.isSending() ||
            (failure && failure.kind !== 'retry')
        )
            return;
        operation.setSending(true);
        setPending(true);
        setFailure(null);
        try {
            const { notebook, skipped_raw_cells } = await api('POST', '/api/notebooks/import', {
                contentType: 'multipart/form-data',
                body: { name: selection.name, file: selection.file },
            });
            if (!operation.isAlive()) return;
            const skipped = skipped_raw_cells
                ? `. Пропущено ${plural(skipped_raw_cells, 'raw-ячейка', 'raw-ячейки', 'raw-ячеек')}`
                : '';
            showToast(`Блокнот «${notebook.name}» загружен${skipped}`);
            void navigate({ to: '/notebooks/$notebookId', params: { notebookId: notebook.id } });
        } catch (error) {
            if (!operation.isAlive()) return;
            operation.setSending(false);
            setPending(false);
            if (isBffError(error) && error.code === 'UNAUTHORIZED') return;
            if (error instanceof BffError && error.kind === 'session_changed') return;
            setFailure(importFailure(error, selection));
        }
    }

    const file =
        selection.kind === 'ready' || selection.kind === 'checking' ? selection.file : null;
    return (
        <Modal
            title="Загрузить блокнот"
            description="Появится новый блокнот с именем файла без .ipynb. Raw-ячейки не загрузятся"
            initialFocusId={CHOOSE_ID}
            className={styles.modal}
            locked={pending}
            onClose={close}
        >
            <form className={styles.form} onSubmit={(event) => void submit(event)}>
                <input
                    key="input"
                    ref={input}
                    type="file"
                    accept=".ipynb"
                    aria-label="Выбрать файл .ipynb"
                    tabIndex={-1}
                    className={styles.fileInput}
                    disabled={pending}
                    onChange={(event) => {
                        const control = event.currentTarget as HTMLInputElement;
                        const files = Array.from(control.files ?? []);
                        control.value = '';
                        void select(files);
                    }}
                />
                <div
                    key="file"
                    className={clsx(dragging && styles.dragging)}
                    onDragOver={(event) => {
                        if (!Array.from(event.dataTransfer?.types ?? []).includes('Files')) return;
                        event.preventDefault();
                        if (!pending) setDragging(true);
                    }}
                    onDragLeave={(event) => {
                        const target = event.currentTarget as HTMLElement;
                        if (!target.contains(event.relatedTarget as Node | null))
                            setDragging(false);
                    }}
                    onDrop={(event) => {
                        event.preventDefault();
                        setDragging(false);
                        void select(Array.from(event.dataTransfer?.files ?? []));
                    }}
                >
                    {file ? (
                        <div className={styles.selected}>
                            <Icon key="icon" name="file" size={24} className={styles.accent} />
                            <div key="details" className={styles.details}>
                                <span key="name" className={styles.filename} title={file.name}>
                                    {file.name}
                                </span>
                                <span key="meta" className={styles.meta} aria-live="polite">
                                    {selection.kind === 'ready'
                                        ? `В файле ${plural(selection.cells, 'ячейка', 'ячейки', 'ячеек')} · ${formatSize(file.size)}`
                                        : 'Проверяем файл…'}
                                </span>
                            </div>
                            <div key="remove" id={REMOVE_ID}>
                                <IconButton
                                    icon="close"
                                    label="Убрать файл"
                                    disabled={pending}
                                    onClick={clear}
                                />
                            </div>
                        </div>
                    ) : selection.kind === 'invalid' ? (
                        <div className={clsx(styles.dropzone, styles.invalid)}>
                            <Icon key="icon" name="alert" size={24} />
                            <span key="reason" role="alert">
                                {selection.error}
                            </span>
                            <button
                                key="choose"
                                id={CHOOSE_ID}
                                className={styles.link}
                                type="button"
                                onClick={choose}
                            >
                                Выбрать другой файл
                            </button>
                        </div>
                    ) : (
                        <button
                            id={CHOOSE_ID}
                            type="button"
                            className={styles.dropzone}
                            onClick={choose}
                        >
                            <Icon key="icon" name="upload" size={24} className={styles.accent} />
                            <span key="label">
                                <span key="drag" className={styles.dragCopy}>
                                    Перетащите файл .ipynb
                                    <br key="break" />
                                    или{' '}
                                </span>
                                выберите файл
                            </span>
                            <span key="limit" className={styles.meta}>
                                Только .ipynb, до 128 МиБ
                            </span>
                        </button>
                    )}
                </div>
                {failure && (
                    <div key="failure" className={styles.failure}>
                        <p key="message" role="alert">
                            {failure.message}
                        </p>
                        {failure.kind === 'replace' && (
                            <button
                                key="replace"
                                type="button"
                                className={styles.link}
                                onClick={choose}
                            >
                                Выбрать другой файл
                            </button>
                        )}
                        {failure.kind === 'unknown' && (
                            <button
                                key="check"
                                type="button"
                                className={styles.link}
                                onClick={onCheckList}
                            >
                                Проверить список
                            </button>
                        )}
                    </div>
                )}
                <div key="actions" className={styles.actions}>
                    <Button key="cancel" variant="secondary" disabled={pending} onClick={close}>
                        Отмена
                    </Button>
                    <Button
                        key="submit"
                        type="submit"
                        loading={pending}
                        disabled={
                            selection.kind !== 'ready' ||
                            (failure !== null && failure.kind !== 'retry')
                        }
                    >
                        {pending
                            ? 'Загружаем…'
                            : failure?.kind === 'retry'
                              ? 'Повторить'
                              : 'Загрузить'}
                    </Button>
                </div>
            </form>
        </Modal>
    );
}
