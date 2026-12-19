# Выпуск Mockups

## Подготовка

Обновите версию в `Cargo.toml`, `Cargo.lock`, `package.json`, `package-lock.json` и `manifest.json`, включая тег образа. Синхронизируйте базовые образы в Dockerfile и [настройках издателя](../distribution/release-publisher.json). Выполните проверки из README. В Linux локальную сборку можно проверить командами

```sh
docker build -t mockups:check .
sh scripts/smoke-image.sh mockups:check
```

Тест изолирован от сети. Он запускает контейнер с временным каталогом данных, проверяет пользователя сервиса, создание SQLite, статические файлы и отказ в доступе к каталогу без входа. Для проверки входа используйте отдельный дочерний Core.

## Публикация

После успешного CI на `main` процесс [Ready releases](../.github/workflows/ready-releases.yml) проверяет результат `ci-required` для этого коммита. Издатель Hosty из репозитория Solitaire фиксирует базовые образы и контекст. Нативные сборщики GitHub Actions собирают образы Linux для AMD64 и ARM64 и проверяют каждый по digest. Издатель объединяет их в индекс GHCR, проверяет происхождение, доступ без авторизации и совместимость манифеста с Core.

При первом выпуске проверьте публичность пакета [mockups в GHCR](https://github.com/users/alex-de-haas/packages/container/mockups/settings). Если доступ закрыт, откройте его для этого пакета и повторите Ready releases на том же проверенном коммите. До успешной проверки доступности публикация канала заблокирована.

Ветка `app-releases` хранит неизменяемые выпуски с манифестом `app.0.2`, иконкой, описанием, снимками экрана и навыком. Единственный канал `stable` автоматически переходит на проверенную сборку. В [feeds.json](https://raw.githubusercontent.com/alex-de-haas/mockups/app-releases/apps/haas.mockups/feeds.json) должна быть ссылка на манифест конкретного коммита. При установке Hosty использует digest, тег версии остаётся указателем на первый образ этой версии.

## Первое добавление в Marketplace

Проверьте установку по адресу канала в чистом дочернем Core. Подтвердите доступ к `apps.read`, откройте библиотеку и пример «Потеря соединения», перезапустите приложение и проверьте тот же макет.

Отправьте [entry.json](../distribution/marketplace/haas.mockups/entry.json) в [hosty-catalog](https://github.com/alex-de-haas/hosty-catalog) по пути `apps/haas.mockups/entry.json`. Проверьте `node scripts/validate.mjs`, `node scripts/vendor.test.mjs` и `npm run generate:vendor` в каталоге. После ревью и слияния проверьте запись и адреса изображений в [опубликованном каталоге](https://alex-de-haas.github.io/hosty-catalog/catalog.json). Новые версии доставляются через канал без повторной заявки.
