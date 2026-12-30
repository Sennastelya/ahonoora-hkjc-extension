#!/usr/bin/env python3
import argparse
import concurrent.futures
import json
import os
import re
import sys
import threading
import time
import unicodedata
from collections import Counter, defaultdict
from urllib.parse import urljoin, urlparse

import requests
from bs4 import BeautifulSoup, FeatureNotFound

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
BASE_URL = "https://ahonoora.com/"
JPN_INDEX_URL = "https://ahonoora.com/jpn_index.txt"
INTL_INDEX_URL = "https://ahonoora.com/intl_index.txt"

MAX_WORKERS = 24
REQUEST_TIMEOUT = 15
RETRIES = 2

try:
    BeautifulSoup("", "lxml")
    BS_PARSER = "lxml"
except FeatureNotFound:
    BS_PARSER = "html.parser"

KATAKANA_TOKEN_RE = re.compile(
    r"(?:[\u30A1-\u30FA\u30FC-\u30FF\uFF66-\uFF9F]+(?:[・･ー－―‐\s]*[\u30A1-\u30FA\u30FC-\u30FF\uFF66-\uFF9F]+)*)"
)
PURE_KANA_CHAR_RE = re.compile(r"[\u30A1-\u30FA\u30FD-\u30FF\uFF66-\uFF9F]")

SUBPAGE_KEYWORD_RE = re.compile(
    r"戦績|競走成績|成績|兄弟|近親|牝系|ファミリー|種牡馬|産駒|代表産駒|繁殖|母父"
)

SKIP_GENERIC_KANA = {
    "ー", "・", "･", "ダート", "コース", "タイム", "レコード", "グレード", "オープン",
    "ハンデ", "ハンデキャップ", "ステークス", "カップ", "トロフィー", "クラシック",
    "ダービー", "オークス", "ギニー", "マイル", "スプリント", "ハードル", "チェイス",
    "メニュー", "トップ", "リスト", "データ", "ページ", "リンク", "ホーム", "プロフィール",
    "ニュース", "サイト", "メール", "ブログ", "コメント", "メモ", "ランキング", "クラス",
    "レース", "シーズン", "シリーズ", "タイトル", "ファミリー", "ナンバー",
    "グループ", "リステッド", "メイドン", "アローワンス", "クレーミング", "プレート",
    "サラ", "アラ", "アラブ", "サラブレッド", "ポニー", "セン", "セ", "牡", "牝",
    "アメリカ", "イギリス", "フランス", "アイルランド", "ドイツ", "イタリア", "カナダ",
    "オーストラリア", "ニュージーランド", "ドバイ", "サウジアラビア", "シンガポール",
    "マカオ", "アルゼンチン", "ブラジル", "チリ", "ペルー", "ウルグアイ", "南アフリカ",
    "ヨーロッパ", "アジア", "オセアニア", "北米", "南米", "欧州", "ジャパン", "ホンコン",
    "メートル", "ハロン", "ポンド", "キロ", "ドル", "ユーロ", "フラン", "リラ", "マルク",
    "ペソ", "ランド", "ウォン", "バーツ", "ディルハム", "リヤル", "フリーハンデ",
    "チャンピオンスプリンター", "チャンピオンマイラー", "チャンピオンステイヤー",
    "リーディングサイアー", "リーディングブルードメアサイアー", "リーディングフレッシュマンサイアー",
    "ア", "イ", "ウ", "エ", "オ", "カ", "キ", "ク", "ケ", "コ", "サ", "シ", "ス", "セ", "ソ",
    "タ", "チ", "ツ", "テ", "ト", "ナ", "ニ", "ヌ", "ネ", "ノ", "ハ", "ヒ", "フ", "ヘ", "ホ",
    "マ", "ミ", "ム", "メ", "モ", "ヤ", "ユ", "ヨ", "ラ", "リ", "ル", "レ", "ロ", "ワ", "ン",
    "ァ", "ィ", "ゥ", "ェ", "ォ", "ッ", "ャ", "ュ", "ョ", "ヶ", "ノ",
}


def to_halfwidth(s: str) -> str:
    return unicodedata.normalize("NFKC", s)


def normalize_kana_key(s: str) -> str:
    s = to_halfwidth(s)
    s = re.sub(r"\s+", "", s)
    s = re.sub(r"[・･＝='’]", "", s)
    s = re.sub(r"[―－—‐]", "ー", s)
    for a, b in [
        ("ヴァ", "バ"), ("ヴィ", "ビ"), ("ヴェ", "ベ"), ("ヴォ", "ボ"), ("ヴ", "ブ"),
        ("ウィ", "ウイ"), ("ウェ", "ウエ"), ("ウォ", "ウオ"),
        ("クィ", "クイ"), ("クェ", "クエ"), ("クォ", "クオ"), ("クァ", "クア"),
        ("グィ", "グイ"), ("グェ", "グエ"), ("グァ", "グア"),
        ("ファ", "フア"), ("フィ", "フイ"), ("フェ", "フエ"), ("フォ", "フオ"),
        ("シェ", "シエ"), ("ジェ", "ジエ"), ("チェ", "チエ"),
        ("ティ", "テイ"), ("デュ", "デユ"), ("テュ", "テユ"),
        ("ツァ", "ツア"), ("ツィ", "ツイ"), ("ツェ", "ツエ"), ("ツォ", "ツオ"),
    ]:
        s = s.replace(a, b)
    s = re.sub(r"ブリーダーズ(?:カップ|C)", "BC", s, flags=re.I)
    s = re.sub(r"ステ[ーイ]クス$", "S", s, flags=re.I)
    s = re.sub(r"カップ$", "C", s, flags=re.I)
    s = re.sub(r"ハン(?:ディ|デ)(?:キャップ)?$", "H", s, flags=re.I)
    s = re.sub(r"トロフィー$", "T", s, flags=re.I)
    s = re.sub(r"ギニーズ$", "ギニー", s)
    s = re.sub(r"(.+)金[杯盃]$", r"\1ゴールドC", s)
    s = re.sub(r"(.+)銀[杯盃]$", r"\1シルバーC", s)
    s = s.replace("メモリアル", "記念")
    s = re.sub(r"ジュ[ブベ]ナイル", "ジュベナイル", s)
    s = re.sub(r"チャンピオンシップス$", "チャンピオンシップ", s)
    s = re.sub(r"(\d+)世", r"\1", s)
    return s.upper()


def normalize_kana_fuzzy(s: str) -> str:
    s = normalize_kana_key(s)
    s = s.replace("ー", "").replace("ッ", "")
    s = re.sub(r"([エケゲセゼテデネヘベペメレ])イ", r"\1", s)
    s = re.sub(r"([オコゴソゾトドノホボポモヨロ])ウ", r"\1", s)
    return s


def load_known_katakana_keys(base_dir: str):
    """Automatically extract all translated katakana keys from all .js and .json files."""
    exact_set = set()
    norm_set = set()
    fuzzy_set = set()

    key_pat = re.compile(r"""["']([^"'\n]{2,80})["']\s*:""")
    for fn in sorted(os.listdir(base_dir)):
        if not (fn.endswith(".js") or fn.endswith(".json")):
            continue
        if (fn.startswith("katakana_") and fn.endswith(".json")) or fn == "manifest.json":
            continue
        fp = os.path.join(base_dir, fn)
        if not os.path.isfile(fp):
            continue
        with open(fp, "r", encoding="utf-8", errors="ignore") as f:
            txt = f.read()
        for m in key_pat.finditer(txt):
            k = m.group(1).strip()
            if PURE_KANA_CHAR_RE.search(k):
                exact_set.add(k)
                norm_set.add(normalize_kana_key(k))
                fuzzy_set.add(normalize_kana_fuzzy(k))
                for km in KATAKANA_TOKEN_RE.finditer(k):
                    tok = km.group(0).strip()
                    if len(tok) >= 2:
                        exact_set.add(tok)
                        norm_set.add(normalize_kana_key(tok))
                        fuzzy_set.add(normalize_kana_fuzzy(tok))

    return exact_set, norm_set, fuzzy_set


def decode_bytes(raw_bytes: bytes, header_enc: str = "") -> str:
    head = raw_bytes[:4096].decode("latin1", errors="ignore")
    m = re.search(r"charset\s*=\s*[\"']?([a-zA-Z0-9_\-]+)", head, re.I)
    candidates = []
    if m:
        candidates.append(m.group(1).lower())
    if header_enc and header_enc.lower() not in ("iso-8859-1", "latin1", "latin-1", "ascii"):
        candidates.append(header_enc.lower())
    candidates.extend(["utf-8", "cp932", "euc-jp"])
    seen = set()
    for enc in candidates:
        if enc in ("shift_jis", "shift-jis", "sjis", "x-sjis"):
            enc = "cp932"
        if enc in seen:
            continue
        seen.add(enc)
        try:
            return raw_bytes.decode(enc)
        except Exception:
            continue
    return raw_bytes.decode("cp932", errors="replace")


thread_local = threading.local()


def get_session() -> requests.Session:
    if not hasattr(thread_local, "session"):
        s = requests.Session()
        s.headers.update({
            "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
        })
        thread_local.session = s
    return thread_local.session


def fetch_html(url: str) -> str:
    sess = get_session()
    for attempt in range(RETRIES + 1):
        try:
            r = sess.get(url, timeout=REQUEST_TIMEOUT)
            if r.status_code == 200:
                return decode_bytes(r.content, r.encoding or "")
            if r.status_code == 404:
                return ""
        except Exception:
            if attempt < RETRIES:
                time.sleep(0.4 * (attempt + 1))
    return ""


def parse_index_urls_upto_2000():
    """Fetch jpn_index.txt and intl_index.txt and collect all horse URLs born <= 2000."""
    urls = []
    seen = set()
    row_re = re.compile(r'\[\s*"([^"]+)"\s*,\s*"([^"]*)"\s*,\s*"(\d{4})"\s*,')
    for idx_url, label in [(JPN_INDEX_URL, "JPN"), (INTL_INDEX_URL, "INTL")]:
        txt = fetch_html(idx_url)
        cnt = 0
        for m in row_re.finditer(txt):
            href, name, year_str = m.group(1), m.group(2), m.group(3)
            year = int(year_str)
            if year <= 2000:
                full = urljoin(BASE_URL, href).split("#")[0]
                if full not in seen:
                    seen.add(full)
                    urls.append((year, full))
                    cnt += 1
        print(f"      {label}: {cnt} horses born <= 2000", flush=True)
    return urls


def extract_subpage_links(soup: BeautifulSoup, page_url: str):
    """Find linked subpages for race records, siblings, and stallion/progeny records."""
    subpages = []
    for a in soup.find_all("a", href=True):
        href = a["href"].strip()
        if not href or href.startswith("#") or href.startswith("mailto:") or href.startswith("javascript:"):
            continue
        txt = a.get_text(" ", strip=True)
        if not SUBPAGE_KEYWORD_RE.search(txt):
            continue
        full = urljoin(page_url, href).split("#")[0]
        parsed = urlparse(full)
        if parsed.netloc not in ("ahonoora.com", "www.ahonoora.com"):
            continue
        if not parsed.path.lower().endswith((".html", ".htm")):
            continue
        base_name = os.path.basename(parsed.path).lower()
        if base_name in (
            "index.html", "birthlist.html", "horses.html", "geneki.html",
            "rh1.html", "rh2.html", "year.html", "year_overseas.html",
            "hyousyou.html", "specialdata.html", "jockeys.html", "trainers.html",
            "about.html", "sitemap.html", "help.html",
        ):
            continue
        if full != page_url:
            subpages.append(full)
    return subpages


def is_covered(token: str, exact_set, norm_set, fuzzy_set) -> bool:
    if token in exact_set or token in SKIP_GENERIC_KANA:
        return True
    nk = normalize_kana_key(token)
    if nk in norm_set or nk in SKIP_GENERIC_KANA:
        return True
    fk = normalize_kana_fuzzy(token)
    if fk in fuzzy_set:
        return True
    core = re.sub(r"(?:\d+回|\d+連覇|連覇|\d+勝|\d+着|×\d+|など|他|ほか|優勝|制覇|勝利)$", "", token).strip()
    if core and core != token:
        if core in exact_set or normalize_kana_key(core) in norm_set or normalize_kana_fuzzy(core) in fuzzy_set:
            return True
    core2 = re.sub(r"^(?:\d{4}年|\d+歳|[英仏米愛独伊豪欧加香南])+", "", core).strip()
    if core2 and len(core2) >= 2 and core2 != core:
        if core2 in exact_set or normalize_kana_key(core2) in norm_set or normalize_kana_fuzzy(core2) in fuzzy_set:
            return True
    return False


def split_and_collect(text: str, url: str, exact_set, norm_set, fuzzy_set, hits: list):
    if not text or not PURE_KANA_CHAR_RE.search(text):
        return

    chunks = [re.sub(r"[\(（][^）)]*[\)）]", "", text)]
    for pm in re.finditer(r"[\(（]([^）)]{2,120})[\)）]", text):
        inner = pm.group(1).strip()
        if PURE_KANA_CHAR_RE.search(inner):
            if not re.fullmatch(r"[A-Za-zＡ-Ｚ0-9０-９\s\-\./・･英仏米愛独伊豪欧加香南日GＪＰＮＬ回勝着歳年]+", inner):
                chunks.append(inner)

    for chunk in chunks:
        for seg in re.split(r"[、。，,\n/／;；]+", chunk):
            seg = seg.strip()
            if not seg or not PURE_KANA_CHAR_RE.search(seg):
                continue
            seg_clean = re.sub(r"(?:\d+回|\d+連覇|連覇|\d+勝|\d+着|×\d+|など|他|ほか|優勝|制覇|勝利)$", "", seg).strip()
            seg_clean = re.sub(r"^(?:第\d+回|\d{4}年|\d+歳)+", "", seg_clean).strip()
            if not seg_clean or len(seg_clean) < 2 or not PURE_KANA_CHAR_RE.search(seg_clean):
                continue
            if re.match(r"^[A-Za-zＡ-Ｚ]\.?[・･]?\s*[\u30A1-\u30FA\u30FC]+$", seg_clean):
                continue
            if not is_covered(seg_clean, exact_set, norm_set, fuzzy_set):
                hits.append((seg_clean, url, text[:140]))


def get_direct_rows(table):
    rows = table.find_all("tr", recursive=False)
    if not rows:
        for child in table.find_all(["tbody", "thead", "tfoot"], recursive=False):
            rows.extend(child.find_all("tr", recursive=False))
    return rows


def extract_uncovered_katakana_from_page(html: str, url: str, exact_set, norm_set, fuzzy_set):
    """Extract uncovered katakana from race records, profile main wins, siblings, and progeny tables."""
    soup = BeautifulSoup(html, BS_PARSER)
    subpages = extract_subpage_links(soup, url)

    for tag in soup.find_all(["script", "style", "rt", "rp"]):
        tag.decompose()

    hits = []

    for table in soup.find_all("table"):
        if table.find("table") is not None:
            continue
        rows = get_direct_rows(table)
        if len(rows) < 2:
            continue

        r0_cells = rows[0].find_all(["th", "td"], recursive=False)
        r0 = [re.sub(r"\s+", "", c.get_text(" ", strip=True)) for c in r0_cells]
        r0_joined = "|".join(r0)

        if "優駿達の蹄跡TOP" in r0_joined:
            continue

        # 1. Race record table (年月日 / 競馬場 / レース名)
        if "レース名" in r0 or "競走名" in r0 or ("競馬場" in r0 and "着順" in r0):
            target_cols = [i for i, h in enumerate(r0) if h in ("競馬場", "レース名", "競走名")]
            for tr in rows[1:]:
                tds = tr.find_all(["td", "th"], recursive=False)
                for idx in target_cols:
                    if idx < len(tds):
                        split_and_collect(tds[idx].get_text(" ", strip=True), url, exact_set, norm_set, fuzzy_set, hits)
            continue

        # 2. Siblings / Progeny table (主な兄弟 / 産駒 / 主な勝ち鞍等)
        win_cols = [i for i, h in enumerate(r0) if re.search(r"主な勝|勝ち鞍|勝鞍|主な成績|重賞", h)]
        if win_cols:
            for tr in rows[1:]:
                tds = tr.find_all(["td", "th"], recursive=False)
                for idx in win_cols:
                    if idx < len(tds):
                        split_and_collect(tds[idx].get_text(" ", strip=True), url, exact_set, norm_set, fuzzy_set, hits)
            continue

        # 3. Profile table: rows labeled 主な勝鞍 / 重賞勝鞍 / 代表産駒 etc.
        for tr in rows:
            cells = tr.find_all(["th", "td"], recursive=False)
            if len(cells) >= 2:
                lbl = re.sub(r"\s+", "", cells[0].get_text(" ", strip=True))
                if re.search(r"主な勝|重賞勝|主な成績|主な産駒|代表産駒|種牡馬|繁殖", lbl):
                    split_and_collect(cells[1].get_text(" ", strip=True), url, exact_set, norm_set, fuzzy_set, hits)

    return hits, subpages


def main():
    parser = argparse.ArgumentParser(
        description="Scan ahonoora.com horse pages (born <= 2000) for uncovered katakana race/course names."
    )
    parser.add_argument("--base-dir", default=BASE_DIR, help="Extension project directory (default: script directory)")
    parser.add_argument("--workers", type=int, default=MAX_WORKERS, help=f"Concurrent threads (default: {MAX_WORKERS})")
    args = parser.parse_args()

    base_dir = os.path.abspath(args.base_dir)
    max_workers = max(1, args.workers)

    t0 = time.time()
    print(f"[1/4] Loading known katakana keys from {base_dir} ...", flush=True)
    exact_set, norm_set, fuzzy_set = load_known_katakana_keys(base_dir)
    print(f"      Loaded {len(exact_set)} exact / {len(norm_set)} norm / {len(fuzzy_set)} fuzzy keys.", flush=True)

    print("[2/4] Fetching jpn_index.txt & intl_index.txt (born <= 2000)...", flush=True)
    horse_entries = parse_index_urls_upto_2000()
    print(f"      Total horse pages born <= 2000: {len(horse_entries)}", flush=True)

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
        html = fetch_html(url)
        if not html:
            return [], []
        return extract_uncovered_katakana_from_page(html, url, exact_set, norm_set, fuzzy_set)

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

    print("[4/4] Writing katakana_todo.txt and katakana_detail.json ...", flush=True)
    sorted_items = counts.most_common()

    todo_path = os.path.join(base_dir, "katakana_todo.txt")
    with open(todo_path, "w", encoding="utf-8") as f:
        for tok, cnt in sorted_items:
            f.write(f"{cnt}\t{tok}\n")

    detail_path = os.path.join(base_dir, "katakana_detail.json")
    ordered_detail = {tok: details[tok] for tok, _ in sorted_items}
    with open(detail_path, "w", encoding="utf-8") as f:
        json.dump(ordered_detail, f, ensure_ascii=False, indent=2)

    elapsed = time.time() - t0
    print(
        f"DONE in {elapsed:.1f}s! Crawled {len(visited)} total pages. "
        f"Found {len(sorted_items)} unique uncovered katakana items.",
        flush=True,
    )
    print("Top 50 uncovered items:")
    for tok, cnt in sorted_items[:50]:
        print(f"  {cnt:5d}  {tok}")


if __name__ == "__main__":
    main()
