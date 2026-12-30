#!/usr/bin/env python3
import argparse
import concurrent.futures
import json
import os
import re
import threading
import time
from collections import Counter, defaultdict
from urllib.parse import urljoin

import scan_ahonoora_katakana as base

BASE_DIR = base.BASE_DIR


def parse_index_urls_from_2001():
    urls = []
    seen = set()
    row_re = re.compile(r'\[\s*"([^"]+)"\s*,\s*"([^"]*)"\s*,\s*"(\d{4})"\s*,')
    for idx_url, label in [(base.JPN_INDEX_URL, "JPN"), (base.INTL_INDEX_URL, "INTL")]:
        txt = base.fetch_html(idx_url)
        cnt = 0
        for m in row_re.finditer(txt):
            href, name, year_str = m.group(1), m.group(2), m.group(3)
            year = int(year_str)
            if year >= 2001:
                full = urljoin(base.BASE_URL, href).split("#")[0]
                if full not in seen:
                    seen.add(full)
                    urls.append((year, full))
                    cnt += 1
        print(f"      {label}: {cnt} horses born >= 2001", flush=True)
    return urls


def main():
    parser = argparse.ArgumentParser(
        description="Scan ahonoora.com horse pages (born >= 2001) for uncovered katakana race/course names."
    )
    parser.add_argument("--base-dir", default=BASE_DIR, help="Extension project directory (default: script directory)")
    parser.add_argument("--workers", type=int, default=base.MAX_WORKERS, help=f"Concurrent threads (default: {base.MAX_WORKERS})")
    args = parser.parse_args()

    base_dir = os.path.abspath(args.base_dir)
    max_workers = max(1, args.workers)

    t0 = time.time()
    print(f"[1/4] Loading known katakana keys from {base_dir} ...", flush=True)
    exact_set, norm_set, fuzzy_set = base.load_known_katakana_keys(base_dir)
    print(f"      Loaded {len(exact_set)} exact / {len(norm_set)} norm / {len(fuzzy_set)} fuzzy keys.", flush=True)

    print("[2/4] Fetching jpn_index.txt & intl_index.txt (born >= 2001)...", flush=True)
    horse_entries = parse_index_urls_from_2001()
    print(f"      Total horse pages born >= 2001: {len(horse_entries)}", flush=True)

    visited = set()
    to_visit = [u for _, u in horse_entries]
    for u in to_visit:
        visited.add(u)

    counts = Counter()
    details = defaultdict(lambda: {"count": 0, "urls": [], "contexts": []})
    lock = threading.Lock()
    pages_done = 0
    subpages_queued = 0

    def process_url(url: str):
        html = base.fetch_html(url)
        if not html:
            return [], []
        return base.extract_uncovered_katakana_from_page(html, url, exact_set, norm_set, fuzzy_set)

    print(f"[3/4] Crawling with {max_workers} threads (main pages + linked subpages)...", flush=True)
    with concurrent.futures.ThreadPoolExecutor(max_workers=max_workers) as ex:
        futures = {ex.submit(process_url, u): u for u in to_visit}
        wave2 = []
        for fut in concurrent.futures.as_completed(futures):
            hits, subs = fut.result()
            with lock:
                pages_done += 1
                for tok, src_url, ctx in hits:
                    counts[tok] += 1
                    d = details[tok]
                    d["count"] += 1
                    if len(d["urls"]) < 10 and src_url not in d["urls"]:
                        d["urls"].append(src_url)
                    if len(d["contexts"]) < 5 and ctx not in d["contexts"]:
                        d["contexts"].append(ctx)
                for su in subs:
                    if su not in visited:
                        visited.add(su)
                        wave2.append(su)
                        subpages_queued += 1
                if pages_done % 500 == 0 or pages_done == len(to_visit):
                    print(
                        f"      Main pages: {pages_done}/{len(to_visit)}, subpages queued: {subpages_queued}, "
                        f"unique uncovered: {len(counts)} ({time.time()-t0:.1f}s)",
                        flush=True,
                    )

        if wave2:
            print(f"      Crawling {len(wave2)} linked subpages...", flush=True)
            sub_done = 0
            futures2 = {ex.submit(process_url, u): u for u in wave2}
            for fut in concurrent.futures.as_completed(futures2):
                hits, _ = fut.result()
                with lock:
                    sub_done += 1
                    for tok, src_url, ctx in hits:
                        counts[tok] += 1
                        d = details[tok]
                        d["count"] += 1
                        if len(d["urls"]) < 10 and src_url not in d["urls"]:
                            d["urls"].append(src_url)
                        if len(d["contexts"]) < 5 and ctx not in d["contexts"]:
                            d["contexts"].append(ctx)
                    if sub_done % 250 == 0 or sub_done == len(wave2):
                        print(f"      Subpages: {sub_done}/{len(wave2)} ({time.time()-t0:.1f}s)", flush=True)

    print("[4/4] Writing katakana_todo_2001plus.txt and katakana_detail_2001plus.json ...", flush=True)
    sorted_items = counts.most_common()

    todo_path = os.path.join(base_dir, "katakana_todo_2001plus.txt")
    with open(todo_path, "w", encoding="utf-8") as f:
        for tok, cnt in sorted_items:
            f.write(f"{cnt}\t{tok}\n")

    detail_path = os.path.join(base_dir, "katakana_detail_2001plus.json")
    ordered_detail = {tok: details[tok] for tok, _ in sorted_items}
    with open(detail_path, "w", encoding="utf-8") as f:
        json.dump(ordered_detail, f, ensure_ascii=False, indent=2)

    elapsed = time.time() - t0
    print(
        f"DONE in {elapsed:.1f}s! Crawled {len(visited)} total pages. "
        f"Found {len(sorted_items)} unique uncovered katakana items.",
        flush=True,
    )
    print("Top 40 uncovered items:")
    for tok, cnt in sorted_items[:40]:
        print(f"  {cnt:5d}  {tok}")


if __name__ == "__main__":
    main()
