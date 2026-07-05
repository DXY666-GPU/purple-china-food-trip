#!/usr/bin/env python3
"""Validate project paths, text encodings and core dataset counts."""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TEXT_SUFFIXES = {'.html', '.css', '.js', '.py', '.json', '.md', '.txt', '.csv', '.bat', '.command'}
EXPECTED_REGIONS = 34
EXPECTED_ITEMS = 680
EXPECTED_SNACKS = 408


def is_ascii_path(path: Path) -> bool:
    return all(ord(char) < 128 for char in str(path.relative_to(ROOT)))


def main() -> int:
    errors: list[str] = []

    for path in ROOT.rglob('*'):
        if not is_ascii_path(path):
            errors.append(f'Non-ASCII path: {path.relative_to(ROOT)}')
        if path.is_file() and path.suffix.lower() in TEXT_SUFFIXES:
            try:
                path.read_text(encoding='utf-8-sig')
            except UnicodeDecodeError as exc:
                errors.append(f'Encoding error: {path.relative_to(ROOT)} ({exc})')

    data_file = ROOT / 'data' / 'china_regions.json'
    try:
        regions = json.loads(data_file.read_text(encoding='utf-8'))
        food_count = sum(len(region['foods']) for region in regions)
        attraction_count = sum(len(region['attractions']) for region in regions)
        snack_file = ROOT / 'data' / 'snack_choices_408.json'
        snacks = json.loads(snack_file.read_text(encoding='utf-8'))
        complete_file = ROOT / 'data' / 'complete_dataset_v6.json'
        complete = json.loads(complete_file.read_text(encoding='utf-8'))
        if len(regions) != EXPECTED_REGIONS:
            errors.append(f'Region count is {len(regions)}, expected {EXPECTED_REGIONS}')
        if food_count != EXPECTED_ITEMS:
            errors.append(f'Food count is {food_count}, expected {EXPECTED_ITEMS}')
        if attraction_count != EXPECTED_ITEMS:
            errors.append(f'Attraction count is {attraction_count}, expected {EXPECTED_ITEMS}')
        if len(snacks) != EXPECTED_SNACKS:
            errors.append(f'Snack choice count is {len(snacks)}, expected {EXPECTED_SNACKS}')
        if complete.get('metadata', {}).get('total_records') != EXPECTED_ITEMS * 2 + EXPECTED_SNACKS:
            errors.append('Unified dataset total_records mismatch')
        allowed_tastes = {'甜品','清淡','偏辣','爆辣','咸香','酸爽','鲜香'}
        for snack in snacks:
            if not set(snack.get('tasteTags', [])).issubset(allowed_tastes):
                errors.append(f'Bad snack taste tag: {snack.get("name")}')
            if snack.get('province') in snack.get('tasteTags', []) or snack.get('shortProvince') in snack.get('tasteTags', []):
                errors.append(f'Province leaked into tasteTags: {snack.get("name")}')
    except Exception as exc:
        errors.append(f'Dataset validation failed: {exc}')

    required = [
        'index.html', 'main.py', 'start.bat', 'assets/css/styles.css',
        'assets/js/app.js', 'assets/img/kuromi-cutout.png', 'manifest.webmanifest', 'sw.js', 'mobile.html', 'data/complete_dataset_v6.json', 'data/china_regions.json', 'data/snack_choices_408.json', 'data/snack_choices_408.csv'
    ]
    for relative in required:
        if not (ROOT / relative).exists():
            errors.append(f'Missing required file: {relative}')

    if errors:
        print('PROJECT CHECK FAILED')
        for error in errors:
            print(f' - {error}')
        return 1

    print('PROJECT CHECK PASSED')
    print(f' Root: {ROOT}')
    print(f' Regions: {EXPECTED_REGIONS}')
    print(f' Foods: {EXPECTED_ITEMS}')
    print(f' Attractions: {EXPECTED_ITEMS}')
    print(f' Snack choices: {EXPECTED_SNACKS}')
    print(' All project paths use ASCII characters.')
    print(' All checked text files are UTF-8 compatible.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
