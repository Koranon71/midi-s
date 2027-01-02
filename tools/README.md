# Инструменты MIDI-архива

## Проверка MIDI-каталога

Из корня репозитория:

```bash
python -m pip install pyyaml
python tools/scan_midi.py
```

Сканер сверяет MIDI-файлы с `tracks.yaml`: показывает новые и отсутствующие файлы, различия регистра и повторяющиеся названия между категориями.

## Единый каталог

`tracks.yaml` — единственный источник названий, исполнителей, групп и категорий. `tracks.json` — генерируемый файл для плеера и админки. После изменения YAML выполните:

```bash
python -m pip install pyyaml
python tools/build_catalog.py --write
```

GitHub Actions автоматически генерирует `tracks.json` перед проверкой и публикацией GitHub Pages. Команда `python tools/build_catalog.py` без `--write` проверяет, соответствует ли локальный JSON YAML.
