import {
    createNotebookInput,
    deleteNotebookInput,
    exportNotebookInput,
    getNotebookInput,
    importNotebookInput,
    listNotebooksInput,
    NOTEBOOK_IMPORT_BODY_BYTES,
    NOTEBOOK_IMPORT_FILE_BYTES,
    renameNotebookInput,
} from '@cdd/schemas/validate';

import { exportNotebook } from '../download.ts';
import { ApiError } from '../errors.ts';
import { route } from '../http.ts';
import { loadNotebook } from '../notebook.ts';

/** Блокноты пользователя. */
export const notebooks = [
    /** Страница списка: `limit`, `cursor` и `access` уходят в Go. */
    route({
        method: 'GET',
        path: '/api/notebooks/list',
        access: 'authed',
        input: { from: 'query', validate: listNotebooksInput },
        handle: ({ go }, input) => go.listNotebooks(input),
    }),
    route({
        method: 'GET',
        path: '/api/notebooks/get',
        access: 'authed',
        noStore: true,
        input: { from: 'query', validate: getNotebookInput },
        handle: ({ go }, input) => loadNotebook(go, input.id),
    }),
    route({
        method: 'GET',
        path: '/api/notebooks/export',
        access: 'authed',
        noStore: true,
        idleTimeout: 60,
        input: { from: 'query', validate: exportNotebookInput },
        handle: ({ session, signal }, { id, format = 'ipynb' }) =>
            exportNotebook(session, id, format, signal),
    }),
    route({
        method: 'POST',
        path: '/api/notebooks/create',
        access: 'authed',
        input: { from: 'json', validate: createNotebookInput },
        handle: ({ go }, input) => go.createNotebook(input),
    }),
    route({
        method: 'POST',
        path: '/api/notebooks/import',
        access: 'authed',
        successStatus: 201,
        idleTimeout: 180,
        input: {
            from: 'multipart',
            validate: importNotebookInput,
            multipartLimit: NOTEBOOK_IMPORT_BODY_BYTES,
        },
        handle: ({ go, signal }, { name, file }) => {
            if (file.size > NOTEBOOK_IMPORT_FILE_BYTES) {
                throw new ApiError(413, 'Файл блокнота больше 128 МиБ');
            }
            return go.importNotebook(name, file, signal);
        },
    }),
    /** Переименование: имя по правилам создания, пробелы по краям обрезает Go. */
    route({
        method: 'POST',
        path: '/api/notebooks/rename',
        access: 'authed',
        input: { from: 'json', validate: renameNotebookInput },
        handle: ({ go }, input) => go.renameNotebook(input.id, input.name),
    }),
    /** Окончательное удаление: решение о занятом окружении (`409 notebook_in_use`) принимает Go. */
    route({
        method: 'POST',
        path: '/api/notebooks/delete',
        access: 'authed',
        input: { from: 'json', validate: deleteNotebookInput },
        handle: ({ go }, input) => go.deleteNotebook(input.id),
    }),
] as const;
