#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Сверка MIDI-файлов с tracks.yaml: поддерживает groups/singles и старый словарь."""

from __future__ import annotations

import argparse
import shutil
import sys
import unicodedata
from pathlib import Path
from typing import Any

import yaml

AUDIO_EXTS = {".mid", ".midi"}


def norm(value: str) -> str:
    return unicodedata.normalize("NFC", str(value)).casefold().strip()


def load_yaml(path: Path) -> dict[str, Any]:
    with path.open(encoding="utf-8-sig") as stream:
        data = yaml.safe_load(stream) or {}
    if not isinstance(data, dict):
        raise ValueError("Корень tracks.yaml должен быть словарём.")
    return data


def names_from_tracks(tracks: Any) -> set[str]:
    names: set[str] = set()
    if not isinstance(tracks, dict):
        return names
    if "groups" in tracks or "singles" in tracks:
        for group in tracks.get("groups") or []:
            if isinstance(group, dict):
                for item in group.get("tracks") or []:
                    if isinstance(item, dict) and item.get("title"):
                        names.add(str(item["title"]))
        for item in tracks.get("singles") or []:
            if isinstance(item, dict) and item.get("title"):
                names.add(str(item["title"]))
    else:
        names.update(map(str, tracks.keys()))
    return names


def yaml_categories(data: dict[str, Any]) -> dict[str, set[str]]:
    result = {
        str(key): names_from_tracks(value.get("tracks"))
        for key, value in (data.get("categories") or {}).items()
        if isinstance(value, dict)
    }
    root = data.get("root") or {}
    if isinstance(root, dict):
        result[""] = names_from_tracks(root.get("tracks"))
    return result


def scan_disk(root: Path, categories: set[str]) -> dict[str, set[str]]:
    result: dict[str, set[str]] = {}
    for category in sorted(categories - {""}):
        folder = root / category
        result[category] = {
            f.stem for f in folder.rglob("*")
            if folder.is_dir() and f.is_file() and f.suffix.lower() in AUDIO_EXTS
        } if folder.is_dir() else set()
    result[""] = {
        f.stem for f in root.iterdir()
        if f.is_file() and f.suffix.lower() in AUDIO_EXTS
    }
    return result


def compare(disk: dict[str, set[str]], catalog: dict[str, set[str]]) -> dict[str, Any]:
    report: dict[str, Any] = {"new": {}, "missing": {}, "case": [], "duplicates": []}
    for category in sorted(set(disk) | set(catalog)):
        d = {norm(x): x for x in disk.get(category, set())}
        y = {norm(x): x for x in catalog.get(category, set())}
        new = sorted((d[k] for k in d.keys() - y.keys()), key=str.casefold)
        missing = sorted((y[k] for k in y.keys() - d.keys()), key=str.casefold)
        if new:
            report["new"][category] = new
        if missing:
            report["missing"][category] = missing
        for key in d.keys() & y.keys():
            if d[key] != y[key]:
                report["case"].append((category, y[key], d[key]))

    seen: dict[str, list[str]] = {}
    for category, tracks in catalog.items():
        for title in tracks:
            seen.setdefault(norm(title), []).append(category or "(корень)")
    report["duplicates"] = [(key, places) for key, places in seen.items() if len(places) > 1]
    return report


def print_report(report: dict[str, Any]) -> None:
    for section, heading, marker in (
        ("new", "Новые MIDI на диске", "+"),
        ("missing", "Есть в YAML, но нет на диске", "-"),
    ):
        if report[section]:
            print(f"\n=== {heading} ===")
            for category, tracks in report[section].items():
                print(f"\n[{category or 'корень'}] — {len(tracks)}")
                for title in tracks:
                    print(f"  {marker} {title}")
    if report["case"]:
        print("\n=== Отличается регистр/написание ===")
        for category, old, actual in report["case"]:
            print(f"  [{category or 'корень'}] YAML: {old!r} | диск: {actual!r}")
    if report["duplicates"]:
        print("\n=== Повторяющиеся названия в разных категориях ===")
        for title, categories in report["duplicates"]:
            print(f"  {title}: {', '.join(categories)}")
    print("\n--- ИТОГО ---")
    print(f"Новых: {sum(map(len, report['new'].values()))}")
    print(f"Отсутствуют: {sum(map(len, report['missing'].values()))}")
    print(f"Различий написания: {len(report['case'])}")
    print(f"Повторов между категориями: {len(report['duplicates'])}")


def apply_fix(path: Path, data: dict[str, Any], report: dict[str, Any], backup: bool) -> int:
    added = 0
    categories = data.setdefault("categories", {})
    for category, titles in report["new"].items():
        target = data.setdefault("root", {}) if not category else categories[category]
        tracks = target.setdefault("tracks", {})
        if "groups" in tracks or "singles" in tracks:
            singles = tracks.setdefault("singles", [])
            known = {norm(x.get("title", "")) for x in singles if isinstance(x, dict)}
            for title in titles:
                if norm(title) not in known:
                    singles.append({"title": title, "credit": "???"})
                    known.add(norm(title))
                    added += 1
        else:
            for title in titles:
                if title not in tracks:
                    tracks[title] = "???"
                    added += 1
    if added:
        if backup:
            shutil.copy2(path, path.with_suffix(path.suffix + ".bak"))
        with path.open("w", encoding="utf-8", newline="\n") as stream:
            yaml.safe_dump(data, stream, allow_unicode=True, sort_keys=False, width=120)
    return added


def main() -> int:
    parser = argparse.ArgumentParser(description="Сверка MIDI-файлов с tracks.yaml.")
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parent.parent,
                        help="Корень архива (по умолчанию — папка скрипта).")
    parser.add_argument("--fix", action="store_true",
                        help="Добавить новые MIDI в singles с credit: ???.")
    parser.add_argument("--no-backup", action="store_true",
                        help="Не создавать резервную копию YAML.")
    args = parser.parse_args()
    path = args.root / "tracks.yaml"
    if not path.is_file():
        print(f"[ОШИБКА] Не найден {path}", file=sys.stderr)
        return 1
    try:
        data = load_yaml(path)
        catalog = yaml_categories(data)
        report = compare(scan_disk(args.root, set(catalog)), catalog)
        print_report(report)
        if args.fix:
            print(f"\n[OK] Добавлено записей: {apply_fix(path, data, report, not args.no_backup)}")
    except (OSError, ValueError, yaml.YAMLError) as error:
        print(f"[ОШИБКА] {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
