import { useEffect, useRef, useState } from '@cdd-team/react';

import type { NotebookListAccess } from '@cdd/schemas/types';
import { api, type NotebookListPage, type NotebookSummary } from '@api/bff';
import { Button } from '@components/Button/Button';
import { Header } from '@components/Header/Header';
import { Logo } from '@components/Logo/Logo';
import { NotebookCard, NotebookCardSkeleton } from '@components/NotebookCard/NotebookCard';
import { ProfileLink } from '@components/ProfileLink/ProfileLink';
import { Space } from '@components/Space/Space';
import { StateBlock } from '@components/StateBlock/StateBlock';
import { Link } from '@cdd-team/router';
import { DeleteNotebookDialog } from '@modules/notebookDelete/DeleteNotebookDialog';
import { hideSnackbar, showSnackbar } from '@stores/snackbar';
import { plural } from '@utils/plural';
import { AccessFilter } from './AccessFilter';
import { CreateNotebookDialog } from './CreateNotebookDialog';
import { ImportNotebookDialog } from './ImportNotebookDialog';
import { PAGE_SIZE, appendPage, fromFirstPage, removeItem, type Loaded } from './list';
import styles from './NotebooksPage.module.css';

/** Сколько скелетонов показывать, пока список загружается */
const SKELETON_COUNT = 6;

type ListState =
    | { status: 'loading' }
    | { status: 'error' }
    | {
          status: 'ready';
          loaded: Loaded;
          more: 'idle' | 'loading' | 'error';
          /** Номер загрузки списка: ответ догрузки прежнего списка отбрасывается */
          attempt: number;
      };

/**
 * Загружает страницу блокнотов в порядке backend.
 * @param access фильтр; без него — весь список
 * @param cursor `next_cursor` предыдущей страницы; без него — первая страница
 * @returns страница или undefined, если загрузить не удалось
 */
async function loadPage(
    access: NotebookListAccess | undefined,
    cursor?: string,
): Promise<NotebookListPage | undefined> {
    try {
        return await api('GET', '/api/notebooks/list', {
            params: { query: { limit: PAGE_SIZE, cursor, access } },
        });
    } catch {
        return undefined;
    }
}

/** Пустой список под фильтром: у пользователя есть другие блокноты. */
const EMPTY: Record<NotebookListAccess, { title: string; description: string }> = {
    owned: {
        title: 'Своих блокнотов пока нет',
        description: 'Создайте новый или загрузите готовый .ipynb',
    },
    shared_with_me: {
        title: 'С вами пока не поделились блокнотами',
        description: 'Здесь появятся блокноты, в которые вас пригласят',
    },
};

/** Подзаголовок под приветствием; пустую главную объясняет заглушка. */
function subtitle(state: ListState): string | null {
    switch (state.status) {
        case 'loading':
            return 'Загружаем блокноты…';
        case 'error':
            return 'Не удалось загрузить блокноты';
        case 'ready':
            return state.loaded.totalCount === 0
                ? null
                : plural(state.loaded.matchedCount, 'блокнот', 'блокнота', 'блокнотов');
    }
}

/**
 * Главная: список блокнотов.
 * Ошибка загрузки — в снекбаре: «Повторить» загружает список ещё раз.
 */
export function NotebooksPage() {
    const [list, setList] = useState<ListState>({ status: 'loading' });
    const [attempt, setAttempt] = useState(0);
    const [access, setAccess] = useState<NotebookListAccess | undefined>(undefined);
    const sentinel = useRef<HTMLDivElement>(null);
    const [creating, setCreating] = useState(false);
    const [importing, setImporting] = useState(false);
    const [deleting, setDeleting] = useState<NotebookSummary | null>(null);

    useEffect(() => {
        let alive = true;
        const retry = () => {
            hideSnackbar();
            setList({ status: 'loading' });
            setAttempt((current) => current + 1);
        };
        void loadPage(access).then((page) => {
            if (!alive) return;
            if (page) {
                setList({ status: 'ready', loaded: fromFirstPage(page), more: 'idle', attempt });
                return;
            }
            setList({ status: 'error' });
            showSnackbar('Не удалось загрузить блокноты', { label: 'Повторить', onClick: retry });
        });
        return () => {
            alive = false;
            hideSnackbar();
        };
    }, [attempt, access]);

    const summary = subtitle(list);

    const changeAccess = (next: NotebookListAccess | undefined) => {
        if (next === access) return;
        setList({ status: 'loading' });
        setAccess(next);
        // ответ догрузки прежнего фильтра отбрасывается по номеру загрузки
        setAttempt((current) => current + 1);
    };

    const loadMore = async () => {
        if (list.status !== 'ready' || list.more === 'loading') return;
        const { nextCursor: cursor } = list.loaded;
        if (cursor === null) return;
        const mine = list.attempt;
        setList({ ...list, more: 'loading' });
        const page = await loadPage(access, cursor);
        setList((current) => {
            // список перезагружен или курсор уже сдвинут — ответ устарел
            if (
                current.status !== 'ready' ||
                current.attempt !== mine ||
                current.loaded.nextCursor !== cursor
            )
                return current;
            return page
                ? { ...current, loaded: appendPage(current.loaded, page), more: 'idle' }
                : { ...current, more: 'error' };
        });
    };

    const canLoadMore =
        list.status === 'ready' && list.loaded.nextCursor !== null && list.more === 'idle';
    const loadedCount = list.status === 'ready' ? list.loaded.items.length : 0;
    useEffect(() => {
        const node = sentinel.current;
        if (!canLoadMore || !node) return;
        const observer = new IntersectionObserver((entries) => {
            if (entries.some((entry) => entry.isIntersecting)) void loadMore();
        });
        observer.observe(node);
        return () => observer.disconnect();
        // oxlint-disable-next-line react-hooks/exhaustive-deps
    }, [canLoadMore, loadedCount]);

    /** У пользователя нет ни одного блокнота, а не только под фильтром */
    const isEmpty = list.status === 'ready' && list.loaded.totalCount === 0;
    const noMatches =
        list.status === 'ready' &&
        !isEmpty &&
        list.loaded.items.length === 0 &&
        list.loaded.nextCursor === null;
    const openCreate = () => setCreating(true);
    const openImport = () => setImporting(true);
    const content = useRef<HTMLDivElement>(null);
    // Один key списка при загрузке и после неё сохраняет DOM-якорь для ResizeObserver.
    const grid = useRef<HTMLUListElement>(null);
    // сетки нет в пустом списке и при ошибке: горизонт — под основным блоком
    const hasGrid =
        list.status === 'loading' || (list.status === 'ready' && !isEmpty && !noMatches);

    const onGone = (id: number, result: 'deleted' | 'notFound') => {
        setDeleting(null);
        if (result === 'notFound') {
            setList({ status: 'loading' });
            setAttempt((current) => current + 1);
            return;
        }
        setList((current) =>
            current.status === 'ready'
                ? { ...current, loaded: removeItem(current.loaded, id) }
                : current,
        );
    };

    return (
        <div className={styles.page}>
            <Space
                key="space"
                anchor={hasGrid ? grid : content}
                edge={hasGrid ? 'above' : 'below'}
            />
            <div key="content" ref={content} className={styles.content}>
                <Header key="header">
                    <Link
                        key="home"
                        to="/"
                        className={styles.home}
                        aria-label="На главную Cellestial"
                    >
                        <Logo />
                    </Link>
                    <ProfileLink key="profile" />
                </Header>
                <div key="hero" className={styles.hero}>
                    <div key="heading" className={styles.heading}>
                        <h1 key="title" className={styles.title}>
                            {isEmpty ? 'Добро пожаловать на орбиту' : 'С возвращением на орбиту'}
                        </h1>
                        {summary && (
                            <p key="subtitle" className={styles.subtitle}>
                                {summary}
                            </p>
                        )}
                    </div>
                    {!isEmpty && (
                        <div key="actions" className={styles.listActions}>
                            <Button
                                key="import"
                                icon="upload"
                                variant="secondary"
                                onClick={openImport}
                            >
                                Загрузить
                            </Button>
                            <Button key="create" icon="plus" onClick={openCreate}>
                                Новый блокнот
                            </Button>
                        </div>
                    )}
                </div>
                {!isEmpty && <AccessFilter key="filter" value={access} onChange={changeAccess} />}
                {list.status === 'loading' && (
                    <ul key="grid" ref={grid} className={styles.grid} aria-hidden="true">
                        {Array.from({ length: SKELETON_COUNT }, (_, index) => (
                            <li key={`skeleton-${index}`}>
                                <NotebookCardSkeleton />
                            </li>
                        ))}
                    </ul>
                )}
                {list.status === 'ready' && !isEmpty && !noMatches && (
                    <ul key="grid" ref={grid} className={styles.grid}>
                        {list.loaded.items.map((notebook) => (
                            <li key={notebook.id}>
                                <NotebookCard
                                    notebook={notebook}
                                    onDelete={
                                        notebook.role === 'owner'
                                            ? () => setDeleting(notebook)
                                            : undefined
                                    }
                                />
                            </li>
                        ))}
                        {list.more === 'loading' &&
                            Array.from({ length: 3 }, (_, index) => (
                                <li key={`more-${index}`} aria-hidden="true">
                                    <NotebookCardSkeleton />
                                </li>
                            ))}
                    </ul>
                )}
                {canLoadMore && <div key="sentinel" ref={sentinel} aria-hidden="true" />}
                {list.status === 'ready' && list.more === 'error' && (
                    <div key="more-error" className={styles.moreError}>
                        <Button onClick={() => void loadMore()}>Повторить загрузку</Button>
                    </div>
                )}
                {noMatches && access && <StateBlock key="no-matches" {...EMPTY[access]} />}
                {isEmpty && (
                    <StateBlock
                        key="empty"
                        title="Блокнотов пока нет"
                        description="Создайте новый или загрузите готовый .ipynb. Python и популярные библиотеки уже установлены"
                        actionsClassName={styles.emptyActions}
                    >
                        <Button key="import" icon="upload" variant="secondary" onClick={openImport}>
                            Загрузить
                        </Button>
                        <Button key="create" icon="plus" onClick={openCreate}>
                            Новый блокнот
                        </Button>
                    </StateBlock>
                )}
            </div>
            {creating && <CreateNotebookDialog key="create" onClose={() => setCreating(false)} />}
            {importing && (
                <ImportNotebookDialog
                    key="import"
                    onClose={() => setImporting(false)}
                    onCheckList={() => {
                        setImporting(false);
                        setList({ status: 'loading' });
                        setAttempt((current) => current + 1);
                    }}
                />
            )}
            {deleting && (
                <DeleteNotebookDialog
                    key="delete"
                    notebook={deleting}
                    known={null}
                    listedActive={deleting.has_active_session}
                    place="home"
                    onClose={() => setDeleting(null)}
                    onGone={(result) => onGone(deleting.id, result)}
                />
            )}
        </div>
    );
}
