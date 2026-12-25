import { useEffect, useState } from '@cdd-team/react';
import { clsx } from '@cdd-team/clsx';
import { useNavigate } from '@cdd-team/router';
import { Button } from '@components/Button/Button';
import { Icon, type IconName } from '@components/Icon/Icon';
import { Modal } from '@components/Modal/Modal';
import { dayMonth } from '@modules/billing/format';
import { ClampedName } from '@modules/notebookDelete/ClampedName';
import { api } from '@api/bff';
import {
    canExecute,
    interruptCell,
    runAll,
    runCell,
    startRuntime,
    stopExecutions,
    stopOtherRuntime,
    stopRuntime,
    useRuntimeStore,
} from '@stores/runtime';
import { FILES_BUTTON_ID, FILES_PANEL_ID } from './files/FilesPanel';
import { useRemaining, type Quota } from './quota';
import { SEARCH_BUTTON_ID, SEARCH_PANEL_ID } from './search';
import {
    bannerKind,
    runtimeButtons,
    type BannerKind,
    type CellRun,
    type SettingsGate,
    STOP_WARNING,
    stoppedByQuota,
} from './status';
import styles from './Runtime.module.css';

type Runtime = ReturnType<typeof useRuntimeStore.getState>;

/** Кнопка «Поиск» в панели шапки. */
function SearchButton({ open, onOpen }: NonNullable<RuntimeActionsProps['search']>) {
    return (
        <Button
            id={SEARCH_BUTTON_ID}
            variant="secondary"
            icon="search"
            className={clsx(styles.button, styles.search)}
            expanded={open}
            controls={open ? SEARCH_PANEL_ID : undefined}
            onClick={onOpen}
        >
            Поиск
        </Button>
    );
}

/** Панель шапки в режиме чтения: из действий остаётся только «Поиск». */
export function ReadActions({ search }: { search: NonNullable<RuntimeActionsProps['search']> }) {
    return (
        <div className={styles.actions}>
            <SearchButton {...search} />
        </div>
    );
}

/** `[execution_count]` сохранённого результата, когда запуска у ячейки нет. */
export function ExecutionCount({ value }: { value: number | null }) {
    return <span className={styles.count}>{`[${value ?? ' '}]`}</span>;
}

/** Свойства {@link RuntimeActions}. */
interface RuntimeActionsProps {
    /** В блокноте есть кодовые ячейки */
    hasCode: boolean;
    /** Что настройки OnlineConf разрешают для «Запустить всё» */
    runAll: SettingsGate['runAll'];
    /** «К выполняемой ячейке»: прокрутить к ячейке, которая выполняется сейчас */
    onJump: (cellId: string) => void;
    files?: { open: boolean; toggle: () => void };
    /** Кнопка «Поиск»: нет — кнопки нет (тач) */
    search?: {
        /** Панель поиска открыта */
        open: boolean;
        onOpen: () => void;
    };
}

/**
 * Справа в панели шапки: «К выполняемой ячейке», на одном месте «Запустить всё» или «Остановить
 * всё», затем «Поиск».
 */
export function RuntimeActions({
    hasCode,
    runAll: gate,
    onJump,
    search,
    files,
}: RuntimeActionsProps) {
    const runtime = useRuntimeStore();
    const { main, canRunAll, canStopAll, running } = runtimeButtons(runtime, hasCode);
    const stopping = runtime.busy === 'stopAll';
    return (
        <div className={styles.actions}>
            {running && (
                <Button
                    key="jump"
                    variant="secondary"
                    icon="target"
                    className={clsx(styles.button, styles.jump)}
                    onClick={() => {
                        // по актуальному состоянию на момент нажатия, а не на момент отрисовки
                        const now = runtimeButtons(useRuntimeStore.getState(), hasCode).running;
                        if (now) onJump(now);
                    }}
                >
                    К выполняемой ячейке
                </Button>
            )}
            {main === 'stop' ? (
                <Button
                    key="stop-all"
                    variant="danger"
                    icon="stop"
                    className={clsx(styles.button, styles.main)}
                    loading={stopping}
                    disabled={!canStopAll}
                    onClick={() => void stopExecutions()}
                >
                    {stopping ? 'Останавливаем…' : 'Остановить всё'}
                </Button>
            ) : gate === 'hidden' ? null : (
                <Button
                    key="run-all"
                    icon="play"
                    className={clsx(styles.button, styles.main)}
                    loading={runtime.busy === 'execute'}
                    disabled={!canRunAll || gate !== 'enabled'}
                    onClick={() => void runAll()}
                >
                    Запустить всё
                </Button>
            )}
            {files && (
                <Button
                    key="files"
                    id={FILES_BUTTON_ID}
                    variant="secondary"
                    icon={<Icon key="icon" name="folder" />}
                    className={styles.button}
                    expanded={files.open}
                    controls={files.open ? FILES_PANEL_ID : undefined}
                    onClick={files.toggle}
                >
                    Файлы
                </Button>
            )}
            {search && <SearchButton key="search" {...search} />}
        </div>
    );
}

const QUOTA_STOPPED =
    'Окружение завершено, его переменные и файлы потеряны, очередь отменена. Результаты выполненных ячеек сохранены';

const BANNER: Record<
    BannerKind,
    { icon: IconName; title: string; text?: string; tone?: 'error' | 'muted' }
> = {
    linkLost: {
        icon: 'alert',
        tone: 'muted',
        title: 'Не удаётся получить обновления',
        text: 'Показываем последнее известное состояние. Код на сервере мог выполниться, автоматически повторять его не будем',
    },
    busy: {
        icon: 'file',
        title: 'Окружение занято другим блокнотом',
        text: 'Завершите окружение другого блокнота, чтобы запустить его здесь',
    },
    releasing: {
        icon: 'dot',
        title: 'Завершаем окружение…',
        text: 'Запуск станет доступен, когда освободится окружение другого блокнота',
    },
    cleanup: {
        icon: 'alert',
        tone: 'error',
        title: 'Не удалось завершить очистку окружения',
        text: 'Новый запуск станет доступен, когда очистка завершится',
    },
    capacityExceeded: {
        icon: 'alert',
        tone: 'muted',
        title: 'Все окружения сейчас заняты',
        text: 'Запустите окружение ещё раз через несколько минут. Сохранённые ячейки и результаты доступны',
    },
    startFailed: {
        icon: 'alert',
        tone: 'error',
        title: 'Не удалось запустить окружение',
        text: 'Сохранённые ячейки и результаты доступны, правки сохраняются',
    },
    quotaLow: {
        icon: 'alert',
        title: 'Осталось не больше 10 минут',
        text: 'Когда часы на этот месяц закончатся, окружение завершится, его переменные и файлы будут потеряны. Результаты выполненных ячеек сохранятся',
    },
    quotaExhausted: {
        icon: 'dot',
        title: 'Часы на этот месяц закончились',
        text: 'Запускать код пока нельзя. Сохранённые ячейки и результаты доступны',
    },
    idle: {
        icon: 'dot',
        title: 'Окружение завершено после 15 минут бездействия',
        text: 'Переменные и файлы окружения потеряны. Сохранённые результаты доступны',
    },
    notStarted: {
        icon: 'play',
        title: 'Окружение не запущено',
    },
};

type BannerAction = {
    label: string;
    onClick: () => void;
    loading?: boolean;
    disabled?: boolean;
    primary?: true;
    danger?: true;
};

/** Действия баннера: у «нет связи» их нет, запуск окружения — главное действие. */
function bannerActions(
    kind: BannerKind,
    runtime: Runtime,
    openNotebook: (notebookId: number) => void,
    confirmStop: () => void,
    openBilling: () => void,
): BannerAction[] {
    if (kind === 'quotaLow' || kind === 'quotaExhausted') {
        const primary = kind === 'quotaExhausted' ? { primary: true as const } : {};
        return [{ label: 'Сменить тариф', onClick: openBilling, ...primary }];
    }
    const one = bannerAction(kind, runtime);
    if (kind !== 'busy') return one ? [one] : [];
    const notebookId = runtime.session!.notebook_id;
    const stopping = runtime.busy === 'stop';
    return [
        { label: 'Перейти к блокноту', onClick: () => openNotebook(notebookId) },
        {
            label: stopping ? 'Завершаем…' : 'Завершить окружение',
            onClick: confirmStop,
            loading: stopping,
            danger: true,
        },
    ];
}

function bannerAction(kind: BannerKind, runtime: Runtime): BannerAction | undefined {
    const starting = runtime.busy === 'start';
    switch (kind) {
        case 'busy':
            return undefined;
        case 'cleanup':
            return {
                label: 'Повторить завершение',
                onClick: () => void stopRuntime(),
                loading: runtime.busy === 'stop',
            };
        case 'capacityExceeded':
        case 'startFailed':
            return {
                label: 'Повторить запуск',
                onClick: () => void startRuntime(),
                loading: starting,
            };
        case 'releasing':
        case 'idle':
        case 'notStarted':
            return {
                label: 'Запустить окружение',
                onClick: () => void startRuntime(),
                loading: starting,
                disabled: kind === 'releasing',
                primary: true,
            };
        case 'linkLost':
        case 'quotaLow':
        case 'quotaExhausted':
            return undefined;
    }
}

/** Свойства {@link RuntimeBanner}. */
interface RuntimeBannerProps {
    className?: string;
    /** Квота исполнения из `useQuota`; `null` — не прочитана */
    quota: Quota | null;
}

/**
 * Состояние окружения над ячейками: не запущено, занято другим блокнотом или завершается там, ошибка запуска или
 * очистки, завершено по простою, нет связи, часы на исходе или закончились.
 * @returns баннер или ничего
 */
export function RuntimeBanner({ className, quota }: RuntimeBannerProps) {
    const runtime = useRuntimeStore();
    const navigate = useNavigate();
    const [confirm, setConfirm] = useState(false);
    const remaining = useRemaining(
        quota,
        runtime.session?.notebook_id === runtime.notebookId ? runtime.session : null,
    );
    const kind = bannerKind(runtime, remaining);
    if (!kind) return null;
    const shown = { ...BANNER[kind] };
    if (kind === 'quotaExhausted') {
        if (stoppedByQuota(runtime)) shown.text = QUOTA_STOPPED;
        if (quota) shown.text += `. Часы обновятся ${dayMonth(quota.renew)}`;
    }
    const actions = bannerActions(
        kind,
        runtime,
        (notebookId) =>
            navigate({ to: '/notebooks/$notebookId', params: { notebookId: String(notebookId) } }),
        () => setConfirm(true),
        () => navigate({ to: '/billing' }),
    );
    return (
        <div
            className={clsx(
                styles.banner,
                shown.tone && styles[shown.tone],
                actions.length > 1 && styles.stacked,
                className,
            )}
            role={shown.tone === 'error' ? 'alert' : 'status'}
        >
            <Icon
                key="icon"
                name={shown.icon}
                className={clsx(styles.icon, !shown.text && styles.single)}
            />
            <div key="text" className={styles.text}>
                <p key="title" className={styles.title}>
                    {shown.title}
                </p>
                {shown.text && (
                    <p key="body" className={styles.body}>
                        {shown.text}
                    </p>
                )}
            </div>
            {actions.length > 0 && (
                <div key="actions" className={styles.bannerActions}>
                    {actions.map((action) => (
                        <Button
                            key={action.label}
                            variant={
                                action.primary ? 'primary' : action.danger ? 'danger' : 'secondary'
                            }
                            className={styles.button}
                            loading={action.loading}
                            disabled={action.loading || action.disabled}
                            onClick={action.onClick}
                        >
                            {action.label}
                        </Button>
                    ))}
                </div>
            )}
            {confirm && kind === 'busy' && (
                <StopOtherDialog
                    key="confirm"
                    notebookId={runtime.session!.notebook_id}
                    onClose={() => setConfirm(false)}
                />
            )}
        </div>
    );
}

const STOP_OTHER_CANCEL_ID = 'stop-other-cancel';

/**
 * Подтверждение «Завершить окружение другого блокнота?» с названием блокнота, который занял окружение.
 */
function StopOtherDialog({ notebookId, onClose }: { notebookId: number; onClose: () => void }) {
    const busy = useRuntimeStore().busy !== null;
    const [name, setName] = useState<string | null>(null);
    useEffect(() => {
        let alive = true;
        api('GET', '/api/notebooks/get', { params: { query: { id: notebookId } } })
            .then((page) => alive && setName(page.notebook.name))
            .catch(() => undefined);
        return () => {
            alive = false;
        };
    }, [notebookId]);
    return (
        <Modal
            title="Завершить окружение другого блокнота?"
            lead={name === null ? undefined : <ClampedName key={notebookId} name={name} />}
            description={STOP_WARNING}
            initialFocusId={STOP_OTHER_CANCEL_ID}
            onClose={onClose}
        >
            <div className={styles.dialogActions}>
                <Button
                    key="cancel"
                    id={STOP_OTHER_CANCEL_ID}
                    variant="secondary"
                    onClick={onClose}
                >
                    Отмена
                </Button>
                <Button
                    key="submit"
                    variant="danger"
                    disabled={busy}
                    onClick={() => {
                        onClose();
                        void stopOtherRuntime();
                    }}
                >
                    Завершить окружение
                </Button>
            </div>
        </Modal>
    );
}

/** Свойства {@link RunGutter}. */
interface RunGutterProps {
    cellId: string;
    /** Сохранённый счётчик Jupyter */
    executionCount: number | null;
    run: CellRun;
}

/**
 * Левая колонка кодовой ячейки: кнопка запуска или индикатор очереди, `[execution_count]` и
 * значок итога.
 */
export function RunGutter({ cellId, executionCount, run }: RunGutterProps) {
    const runtime = useRuntimeStore();
    return (
        <>
            {run.indicator === 'running' ? (
                <button
                    key="interrupt"
                    type="button"
                    className={clsx(styles.run, styles.running)}
                    aria-label="Остановить ячейку"
                    title="Остановить ячейку"
                    disabled={run.interrupting}
                    onClick={() => void interruptCell(cellId)}
                >
                    <Icon
                        name={run.interrupting ? 'spinner' : 'stop'}
                        size={14}
                        className={clsx(run.interrupting && styles.spin)}
                    />
                </button>
            ) : run.indicator === 'queued' ? (
                <span key="queued" className={clsx(styles.indicator, styles.queued)}>
                    <Icon key="icon" name="dot" size={14} />
                    <span key="label" className={styles.srOnly}>
                        В очереди
                    </span>
                </span>
            ) : (
                <button
                    key="run"
                    type="button"
                    className={styles.run}
                    aria-label="Выполнить ячейку"
                    disabled={!canExecute(runtime)}
                    onClick={() => void runCell(cellId)}
                >
                    <Icon name="play" size={14} />
                </button>
            )}
            <span key="count" className={styles.count}>
                {run.indicator === 'running'
                    ? '[*]'
                    : run.indicator === 'queued'
                      ? '[ ]'
                      : `[${executionCount ?? ' '}]`}
            </span>
            {run.result === 'succeeded' && <Icon key="done" name="check" className={styles.done} />}
            {run.result === 'failed' && (
                <Icon key="failed" name="alert" className={styles.failed} />
            )}
            {run.result === 'unknown' && (
                <Icon key="unknown" name="help" className={styles.unknown} />
            )}
            {run.result === 'interrupted' && <Icon key="interrupted" name="square" />}
            {run.duration !== undefined && run.result !== 'cancelled' && (
                <span key="duration" className={styles.count}>
                    {formatDuration(run.duration)}
                </span>
            )}
        </>
    );
}

/**
 * Строка состояния исполнения под кодом: выполняется, в очереди или итог без вывода об ошибке.
 * @returns строка состояния или ничего
 */
export function RunState({ run }: { run: CellRun }) {
    if (!run.message) return null;
    const progress = run.indicator !== 'run';
    return (
        <p
            className={clsx(
                styles.state,
                run.result === 'failed' && styles.failed,
                run.result === 'unknown' && styles.unknown,
                run.result === 'interrupted' && styles.interrupted,
            )}
        >
            <Icon
                key="icon"
                name={
                    run.indicator === 'running'
                        ? 'orbit'
                        : progress
                          ? 'dot'
                          : (STATE_ICON[run.result ?? 'failed'] ?? 'alert')
                }
                className={clsx(run.indicator === 'running' && styles.spin)}
            />
            {run.since === undefined ? (
                run.message
            ) : (
                <Elapsed
                    prefix={run.interrupting ? 'Останавливаем…' : 'Выполняется…'}
                    since={run.since}
                />
            )}
        </p>
    );
}

/** «0,3 с» до 10 секунд, дальше целыми: «14 с». */
const formatDuration = (ms: number): string =>
    ms < 10_000
        ? `${(ms / 1000).toLocaleString('ru-RU', { maximumFractionDigits: 1 })} с`
        : `${Math.round(ms / 1000)} с`;

const STATE_ICON: Partial<Record<NonNullable<CellRun['result']>, IconName>> = {
    unknown: 'help',
    interrupted: 'square',
    cancelled: 'ban',
};

/**
 * Секунды с `since`, обновляются раз в секунду.
 * @param since начало отсчёта, мс; без него — undefined
 */
export function useElapsed(since: number | undefined): number | undefined {
    const [now, setNow] = useState(since ?? 0);
    useEffect(() => {
        if (since === undefined) return;
        const tick = () => setNow(Date.now());
        tick();
        const timer = setInterval(tick, 1000);
        return () => clearInterval(timer);
    }, [since]);
    return since === undefined ? undefined : Math.max(0, Math.floor((now - since) / 1000));
}

/** «Выполняется… N с» или «Останавливаем… N с» у ячейки. */
function Elapsed({ prefix, since }: { prefix: string; since: number }) {
    return <>{`${prefix} ${useElapsed(since)} с`}</>;
}
