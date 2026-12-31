# Публикация GitHub Pages

В репозитории добавлен workflow `.github/workflows/pages.yml`. После его включения GitHub Actions будет публиковать содержимое корня репозитория, включая текущий сайт и `desktop-preview/`, при каждом push в `main`.

## Однократная настройка

1. Откройте **Settings → Pages** в репозитории.
2. В разделе **Build and deployment** выберите **Source: GitHub Actions**.
3. Откройте вкладку **Actions** и проверьте запуск workflow **Deploy GitHub Pages**.

После успешного деплоя:
- основной сайт останется по прежнему адресу;
- прототип будет доступен по адресу `/desktop-preview/`.

Workflow не запускается из pull request и не публикует изменения до их попадания в `main`. Само переключение Pages на GitHub Actions требует доступа к настройкам репозитория и должно быть выполнено один раз владельцем.
