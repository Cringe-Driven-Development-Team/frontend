import { copyFileSync } from 'node:fs';
import { defineConfig, mergeConfig } from 'vite';
import { DEMO_USER } from './demo/mock.ts';
import { sharedConfig } from './vite/shared.ts';

/** Подкаталог сайта на GitHub Pages: имя репозитория или пустая строка для корня. */
const BASEPATH = process.env.DEMO_BASEPATH ?? '/frontend';
const OUT_DIR = 'dist-demo';

/** Демо-сборка для GitHub Pages: тот же клиент, вместо BFF — мок в браузере (docs/demo.md). */
export default defineConfig(
    mergeConfig(sharedConfig({ VITE_STATIC_URL: `${BASEPATH}/static` }, 'demo'), {
        base: `${BASEPATH}/`,
        define: { 'import.meta.env.VITE_BASEPATH': JSON.stringify(BASEPATH) },
        resolve: {
            alias: [
                {
                    find: /^\.\/transport$/,
                    replacement: new URL('demo/transport.ts', import.meta.url).pathname,
                },
            ],
        },
        build: { outDir: OUT_DIR },
        plugins: [
            {
                name: 'demo-html',
                // то, что на проде кладёт в HTML BFF; PWA в демо нет
                transformIndexHtml: (html: string) =>
                    html
                        .replace(
                            '<script id="bootstrap" type="application/json">',
                            (tag) => tag + JSON.stringify({ user: DEMO_USER }),
                        )
                        .replace(/<link rel="manifest"[^>]*>/, ''),
                // Pages отдаёт 404.html на любой неизвестный адрес: дальше его разбирает роутер
                writeBundle: () => copyFileSync(`${OUT_DIR}/index.html`, `${OUT_DIR}/404.html`),
            },
        ],
    }),
);
