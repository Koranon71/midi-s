#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Build the player catalogue from tracks.yaml. YAML is the sole source of truth."""

from __future__ import annotations

import argparse
import json
import sys
import unicodedata
from pathlib import Path
from urllib.parse import quote

import yaml

ROOT = Path(__file__).resolve().parent.parent
AUDIO_EXTENSIONS = {".mid", ".midi"}


def norm(value: str) -> str:
    return unicodedata.normalize("NFC", str(value)).casefold().strip()


def audio_files(folder: Path, recursive: bool) -> list[Path]:
    iterator = folder.rglob("*") if recursive else folder.iterdir()
    return sorted(
        (path for path in iterator if path.is_file() and path.suffix.lower() in AUDIO_EXTENSIONS),
        key=lambda path: path.as_posix().casefold(),
    )


def flatten_tracks(container: dict) -> list[tuple[str, str]]:
    data = container.get("tracks") or {}
    result: list[tuple[str, str]] = []
    if "groups" not in data and "singles" not in data:
        if isinstance(data, dict):
            return [(str(title), str(credit or "Не указан")) for title, credit in data.items()]
        raise ValueError("tracks должен содержать groups/singles или словарь названий")
    for group in data.get("groups") or []:
        if not isinstance(group, dict):
            raise ValueError("Некорректная группа в tracks.yaml")
        credit = str(group.get("credit") or "Не указан")
        for item in group.get("tracks") or []:
            if not isinstance(item, dict) or not item.get("title"):
                raise ValueError("У композиции в группе отсутствует title")
            result.append((str(item["title"]), str(item.get("credit") or credit)))
    for item in data.get("singles") or []:
        if not isinstance(item, dict) or not item.get("title"):
            raise ValueError("У одиночной композиции отсутствует title")
        result.append((str(item["title"]), str(item.get("credit") or "Не указан")))
    return result


def build_catalog() -> list[dict[str, str]]:
    with (ROOT / "tracks.yaml").open(encoding="utf-8-sig") as stream:
        source = yaml.safe_load(stream) or {}
    if not isinstance(source, dict):
        raise ValueError("Корень tracks.yaml должен быть словарём")

    entries: list[dict[str, str]] = []
    used: set[str] = set()
    locations = [(str(name), ROOT / str(name), data) for name, data in (source.get("categories") or {}).items()]
    if source.get("root"):
        locations.append(("", ROOT, source["root"]))

    for category, folder, data in locations:
        if not folder.is_dir():
            raise ValueError(f"Не найдена папка категории: {folder}")
        files = audio_files(folder, recursive=bool(category))
        by_stem: dict[str, list[Path]] = {}
        for path in files:
            by_stem.setdefault(norm(path.stem), []).append(path)

        matched: set[str] = set()
        unique_tracks: dict[str, tuple[str, str]] = {}
        for title, credit in flatten_tracks(data):
            key = norm(title)
            if key in unique_tracks:
                previous_title, previous_credit = unique_tracks[key]
                previous_known = previous_credit.strip() not in {"", "???", "Не указан"}
                current_known = credit.strip() not in {"", "???", "Не указан"}
                if previous_known and current_known and previous_credit.strip() != credit.strip():
                    raise ValueError(f"[{category or 'корень'}] конфликт авторов для повторной записи {title!r}: {previous_credit!r} / {credit!r}")
                if current_known and not previous_known:
                    unique_tracks[key] = (title, credit)
                print(f"[WARN] Дубликат записи в YAML объединён: [{category or 'корень'}] {title}")
                continue
            unique_tracks[key] = (title, credit)

        for title, credit in unique_tracks.values():
            candidates = by_stem.get(norm(title), [])
            if len(candidates) != 1:
                detail = ", ".join(p.relative_to(ROOT).as_posix() for p in candidates) or "файл не найден"
                raise ValueError(f"[{category or 'корень'}] {title!r}: ожидался один MIDI-файл, найдено {len(candidates)} ({detail})")
            path = candidates[0]
            relative = path.relative_to(ROOT).as_posix()
            if relative in used:
                raise ValueError(f"MIDI-файл назначен более одного раза: {relative}")
            used.add(relative)
            matched.add(relative)
            encoded = quote(relative, safe="")
            artist = credit.strip() if credit and credit.strip() not in {"???", "Не указан"} else "Не указан"
            entries.append({"id": encoded, "title": title, "artist": artist, "url": encoded})

        missing = [p.relative_to(ROOT).as_posix() for p in files if p.relative_to(ROOT).as_posix() not in matched]
        if missing:
            raise ValueError(f"[{category or 'корень'}] MIDI-файлы отсутствуют в tracks.yaml ({len(missing)}): {', '.join(missing[:12])}")

    ids = [item["id"] for item in entries]
    if len(ids) != len(set(ids)):
        raise ValueError("В результате генерации обнаружены повторяющиеся ID")
    return sorted(entries, key=lambda item: (item["title"].casefold(), item["id"]))


def main() -> int:
    parser = argparse.ArgumentParser(description="Генерация tracks.json из tracks.yaml.")
    parser.add_argument("--write", action="store_true", help="Записать сгенерированный tracks.json.")
    args = parser.parse_args()
    output = json.dumps(build_catalog(), ensure_ascii=False, indent=2) + "\n"
    target = ROOT / "tracks.json"
    if args.write:
        target.write_text(output, encoding="utf-8", newline="\n")
        print(f"[OK] Создан tracks.json: {len(json.loads(output))} композиций")
        return 0
    current = target.read_text(encoding="utf-8") if target.exists() else ""
    if current != output:
        print("[ОШИБКА] tracks.json устарел. Выполните: python tools/build_catalog.py --write", file=sys.stderr)
        return 1
    print(f"[OK] tracks.json синхронизирован: {len(json.loads(output))} композиций")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (OSError, ValueError, yaml.YAMLError) as error:
        print(f"[ОШИБКА] {error}", file=sys.stderr)
        raise SystemExit(1)
