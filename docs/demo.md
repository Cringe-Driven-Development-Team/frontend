# Демо на GitHub Pages

https://cringe-driven-development-team.github.io/frontend/ — клиент Cellestial с моковыми данными.
Работает без BFF, Go и `cellestial.ru`, поэтому остаётся доступным после отключения серверов.

Код страниц тот же, что в обычной сборке. `apps/client/vite.config.demo.ts` заменяет
`src/api/transport.ts` на `demo/transport.ts`: вместо сети отвечает `demo/mock.ts`. Обработчики мока
типизированы картой `BffPaths`, поэтому новый или изменённый маршрут BFF без правки мока не проходит
`bun run check`. В обычную сборку мок не попадает.

## Что нужно знать

- Страница открывается от имени пользователя `demo`. После выхода подходят любые логин и пароль.
- Изменения живут в памяти вкладки: обновление страницы возвращает исходные данные.
- Код не выполняется. Ячейка с исходным кодом повторяет сохранённый вывод из `demo/notebooks.json`,
  изменённая или новая показывает пояснение.
- Покупка тарифа только меняет тариф на экране.
- Нет экспорта в PDF, админки OnlineConf и PWA.

## Локальный запуск

```bash
bun run build:demo
git clone --depth 1 https://github.com/Cringe-Driven-Development-Team/static.git /tmp/cellestial-static
cp -R /tmp/cellestial-static/static apps/client/dist-demo/static   # шрифт и картинки
bun run --cwd apps/client preview:demo                             # http://localhost:4173/frontend/
bun test apps/client/demo
```

## Публикация

Workflow [Demo](../.github/workflows/pages.yml) собирает и публикует демо после push в `main` и вручную:
`Actions` → `Demo` → `Run workflow`. В настройках репозитория `Settings` → `Pages` источник —
GitHub Actions.
