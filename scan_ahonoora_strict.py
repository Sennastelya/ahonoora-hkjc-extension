#!/usr/bin/env python3
import argparse
import concurrent.futures
import json
import os
import re
import threading
import time
import unicodedata
from collections import Counter, defaultdict
from urllib.parse import urljoin

import requests
from bs4 import BeautifulSoup, FeatureNotFound

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
BASE_URL = "https://ahonoora.com/"
JPN_INDEX_URL = "https://ahonoora.com/jpn_index.txt"
INTL_INDEX_URL = "https://ahonoora.com/intl_index.txt"

MAX_WORKERS = 32
REQUEST_TIMEOUT = 15
RETRIES = 2

try:
    BeautifulSoup("", "lxml")
    BS_PARSER = "lxml"
except FeatureNotFound:
    BS_PARSER = "html.parser"

PURE_KANA_CHAR_RE = re.compile(r"[\u30A1-\u30FA\u30FD-\u30FF\uFF66-\uFF9F]")

SKIP_GENERIC = {
    "ー", "・", "･", "ダート", "コース", "タイム", "レコード", "グレード", "オープン",
    "ハンデ", "ハンデキャップ", "ステークス", "カップ", "トロフィー", "クラシック",
    "ダービー", "オークス", "ギニー", "マイル", "スプリント", "ハードル", "チェイス",
    "グループ", "リステッド", "メイドン", "アローワンス", "クレーミング", "プレート",
    "サラ", "アラ", "アラブ", "サラブレッド", "フリーハンデ", "種牡馬", "繁殖",
    "アメリカ", "イギリス", "フランス", "アイルランド", "ドイツ", "イタリア", "カナダ",
    "オーストラリア", "ニュージーランド", "ドバイ", "サウジアラビア", "シンガポール",
    "マカオ", "アルゼンチン", "ブラジル", "チリ", "ペルー", "ウルグアイ", "南アフリカ",
    "チャンピオンスプリンター", "チャンピオンマイラー", "チャンピオンステイヤー",
    "リーディングサイアー", "リーディングブルードメアサイアー", "リーディングフレッシュマンサイアー",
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
    for r_roman, r_num in [("Ⅰ","1"),("Ⅱ","2"),("Ⅲ","3"),("Ⅳ","4"),("Ⅴ","5"),("Ⅵ","6"),("Ⅶ","7"),("Ⅷ","8"),("Ⅸ","9"),("Ⅹ","10")]:
        s = s.replace(r_roman, r_num)
    s = re.sub(r"(\d+)世", r"\1", s)
    return s.upper()


def normalize_kana_fuzzy(s: str) -> str:
    s = normalize_kana_key(s)
    s = s.replace("ー", "").replace("ッ", "")
    s = re.sub(r"([エケゲセゼテデネヘベペメレ])イ", r"\1", s)
    s = re.sub(r"([オコゴソゾトドノホボポモヨロ])ウ", r"\1", s)
    return s


def load_strict_known_keys(base_dir: str):
    exact_set = set()
    norm_set = set()
    fuzzy_set = set()
    stem_hkjc = defaultdict(set)
    stem_fb = defaultdict(set)

    fp = os.path.join(base_dir, "hkjc_data.js")
    with open(fp, "r", encoding="utf-8") as f:
        txt = f.read()

    def parse_obj(const_name):
        m = re.search(rf"const\s+{const_name}\s*=\s*(\{{.*?\n\s*\}});", txt, re.S)
        if not m:
            return {}
        return json.loads(m.group(1))

    for cname in ("HKJC_COURSE_MAP", "FALLBACK_EN_COURSE_MAP", "HKJC_RACE_BY_JP", "FALLBACK_EN_RACE_BY_JP"):
        obj = parse_obj(cname)
        for k, v in obj.items():
            exact_set.add(k)
            nk = normalize_kana_key(k)
            fk = normalize_kana_fuzzy(k)
            norm_set.add(nk)
            fuzzy_set.add(fk)
            if cname in ("HKJC_RACE_BY_JP", "FALLBACK_EN_RACE_BY_JP"):
                if nk.endswith("S"):
                    norm_set.add(nk[:-1] + "H")
                elif nk.endswith("H"):
                    norm_set.add(nk[:-1] + "S")
                if fk.endswith("S"):
                    fuzzy_set.add(fk[:-1] + "H")
                elif fk.endswith("H"):
                    fuzzy_set.add(fk[:-1] + "S")
                ms = re.match(r"^(.+?)(S|H|大賞)$", nk)
                if ms and len(ms.group(1)) >= 4:
                    if cname == "HKJC_RACE_BY_JP":
                        stem_hkjc[ms.group(1)].add(v)
                    else:
                        stem_fb[ms.group(1)].add(v)

    for stem, vals in stem_hkjc.items():
        if len(vals) == 1 and not stem_fb.get(stem):
            norm_set.add(stem)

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
        s.headers.update({"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)"})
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
                time.sleep(0.3 * (attempt + 1))
    return ""


def parse_all_horse_urls():
    urls = []
    seen = set()
    row_re = re.compile(r'\[\s*"([^"]+)"\s*,\s*"([^"]*)"\s*,\s*"(\d{4})"\s*,')
    for idx_url, label in [(JPN_INDEX_URL, "JPN"), (INTL_INDEX_URL, "INTL")]:
        txt = fetch_html(idx_url)
        cnt = 0
        for m in row_re.finditer(txt):
            href = m.group(1)
            full = urljoin(BASE_URL, href).split("#")[0]
            if full not in seen:
                seen.add(full)
                urls.append(full)
                cnt += 1
        print(f"      {label}: {cnt} horses", flush=True)
    return urls


def is_generic_class(s: str) -> bool:
    hw = re.sub(r"\s+", "", to_halfwidth(s))
    if re.match(r"^(?:クラス\d+|オープン|未勝利|ノーヴィス|ノビス|メイドン|アローワンス|クレーミング|ハンデ|ナーサリー|ハードル競走|ナショナルハント平地競走|[1-3]勝クラス|\d+歳(?:以上)?(?:プレート|H|ハンデ|メイドン))", hw):
        return True
    if "アラブ" in hw or re.match(r"^(?:サラ|アラ)[0-9一二三四五六七八九十A-D]", hw):
        return True
    if re.search(r"オープン$", hw) and not PURE_KANA_CHAR_RE.search(hw[:-4]):
        return True
    if re.search(r"[\u4e00-\u9faf][ケヶノ][\u4e00-\u9faf]", hw):
        cleaned = re.sub(r"([\u4e00-\u9faf])[ケヶノ](?=[\u4e00-\u9faf])", r"\1", hw)
        if not PURE_KANA_CHAR_RE.search(cleaned):
            return True
    return False


def is_covered(token: str, exact_set, norm_set, fuzzy_set) -> bool:
    if token in exact_set or token in SKIP_GENERIC or is_generic_class(token):
        return True
    if token == "エクリプス賞":
        return True
    nk = normalize_kana_key(token)
    if nk in norm_set or nk in SKIP_GENERIC:
        return True
    fk = normalize_kana_fuzzy(token)
    if fk in fuzzy_set:
        return True
    core = re.sub(r"(?:\d+回|\d+連覇|連覇|\d+勝|\d+着|×\d+|など|他|ほか|等|優勝|制覇|勝利)$", "", token).strip()
    if core and core != token:
        if core in exact_set or normalize_kana_key(core) in norm_set or normalize_kana_fuzzy(core) in fuzzy_set:
            return True
    m_cp = re.match(r"^(?:米|英|仏|愛|独|伊|豪|加|南ア|SA|ＳＡ|NZ|ＮＺ)([ァ-ヶー0-9A-Za-z].+)$", core)
    if m_cp:
        bc = m_cp.group(1).strip()
        if bc in exact_set or normalize_kana_key(bc) in norm_set or normalize_kana_fuzzy(bc) in fuzzy_set:
            return True
    return False


def split_and_collect(text: str, url: str, exact_set, norm_set, fuzzy_set, hits: list):
    if not text or not PURE_KANA_CHAR_RE.search(text):
        return
    clean_text = re.sub(r"[\(（][^）)]*[\)）]", "", text)
    for seg in re.split(r"[、。，,\n/／;；]+", clean_text):
        seg = seg.strip()
        if not seg or not PURE_KANA_CHAR_RE.search(seg):
            continue
        seg_clean = re.sub(r"(?:\d+回|\d+連覇|連覇|\d+勝|\d+着|×\d+|など|他|ほか|等|優勝|制覇|勝利)$", "", seg).strip()
        seg_clean = re.sub(r"^(?:第\d+回|\d{4}年|\d+歳)+", "", seg_clean).strip()
        if not seg_clean or len(seg_clean) < 2 or not PURE_KANA_CHAR_RE.search(seg_clean):
            continue
        if re.match(r"^[A-Za-zＡ-Ｚ]\.?[・･]?\s*[\u30A1-\u30FA\u30FC]+$", seg_clean):
            continue
        if not is_covered(seg_clean, exact_set, norm_set, fuzzy_set):
            hits.append((seg_clean, url, text[:120]))


def get_direct_rows(table):
    rows = table.find_all("tr", recursive=False)
    if not rows:
        for child in table.find_all(["tbody", "thead", "tfoot"], recursive=False):
            rows.extend(child.find_all("tr", recursive=False))
    return rows


def extract_from_page(html: str, url: str, exact_set, norm_set, fuzzy_set):
    soup = BeautifulSoup(html, BS_PARSER)
    for tag in soup.find_all(["script", "style", "rt", "rp"]):
        tag.decompose()
    hits = []
    for table in soup.find_all("table"):
        if table.find("table") is not None:
            continue
        rows = get_direct_rows(table)
        if len(rows) < 2:
            continue
        r0 = [re.sub(r"\s+", "", c.get_text(" ", strip=True)) for c in rows[0].find_all(["th", "td"], recursive=False)]
        if "優駿達の蹄跡TOP" in "|".join(r0):
            continue
        if "レース名" in r0 or "競走名" in r0 or ("競馬場" in r0 and "着順" in r0):
            tcols = [i for i, h in enumerate(r0) if h in ("競馬場", "レース名", "競走名")]
            for tr in rows[1:]:
                tds = tr.find_all(["td", "th"], recursive=False)
                for idx in tcols:
                    if idx < len(tds):
                        split_and_collect(tds[idx].get_text(" ", strip=True), url, exact_set, norm_set, fuzzy_set, hits)
            continue
        win_cols = [i for i, h in enumerate(r0) if re.search(r"主な勝|勝ち鞍|勝鞍|主な成績|重賞", h)]
        if win_cols:
            for tr in rows[1:]:
                tds = tr.find_all(["td", "th"], recursive=False)
                for idx in win_cols:
                    if idx < len(tds):
                        split_and_collect(tds[idx].get_text(" ", strip=True), url, exact_set, norm_set, fuzzy_set, hits)
            continue
        for tr in rows:
            cells = tr.find_all(["th", "td"], recursive=False)
            if len(cells) >= 2:
                lbl = re.sub(r"\s+", "", cells[0].get_text(" ", strip=True))
                if re.search(r"主な勝|重賞勝|主な成績|主な産駒|代表産駒|種牡馬|繁殖", lbl):
                    split_and_collect(cells[1].get_text(" ", strip=True), url, exact_set, norm_set, fuzzy_set, hits)
    return hits


def main():
    parser = argparse.ArgumentParser(
        description="Strict scan of all ahonoora.com horse pages against hkjc_data.js."
    )
    parser.add_argument("--base-dir", default=BASE_DIR, help="Extension project directory (default: script directory)")
    parser.add_argument("--workers", type=int, default=MAX_WORKERS, help=f"Concurrent threads (default: {MAX_WORKERS})")
    args = parser.parse_args()

    base_dir = os.path.abspath(args.base_dir)
    max_workers = max(1, args.workers)

    t0 = time.time()
    print(f"[1/3] Loading strict keys from {os.path.join(base_dir, 'hkjc_data.js')} ...", flush=True)
    exact_set, norm_set, fuzzy_set = load_strict_known_keys(base_dir)
    print(f"      Loaded {len(exact_set)} exact / {len(norm_set)} norm / {len(fuzzy_set)} fuzzy keys.", flush=True)

    print("[2/3] Fetching all horse URLs...", flush=True)
    urls = parse_all_horse_urls()
    print(f"      Total horses: {len(urls)}", flush=True)

    counts = Counter()
    details = defaultdict(lambda: {"count": 0, "urls": [], "contexts": []})
    lock = threading.Lock()
    done = 0

    def worker(u):
        html = fetch_html(u)
        if not html:
            return []
        return extract_from_page(html, u, exact_set, norm_set, fuzzy_set)

    print(f"[3/3] Strict scanning {len(urls)} pages with {max_workers} threads...", flush=True)
    with concurrent.futures.ThreadPoolExecutor(max_workers=max_workers) as ex:
        for hits in ex.map(worker, urls):
            with lock:
                done += 1
                for tok, src_url, ctx in hits:
                    counts[tok] += 1
                    d = details[tok]
                    d["count"] += 1
                    if len(d["urls"]) < 5 and src_url not in d["urls"]:
                        d["urls"].append(src_url)
                    if len(d["contexts"]) < 3 and ctx not in d["contexts"]:
                        d["contexts"].append(ctx)
                if done % 1000 == 0 or done == len(urls):
                    print(f"      Progress: {done}/{len(urls)}, unique uncovered: {len(counts)} ({time.time()-t0:.1f}s)", flush=True)

    sorted_items = counts.most_common()
    with open(os.path.join(base_dir, "katakana_strict_todo.txt"), "w", encoding="utf-8") as f:
        for tok, cnt in sorted_items:
            f.write(f"{cnt}\t{tok}\n")
    with open(os.path.join(base_dir, "katakana_strict_detail.json"), "w", encoding="utf-8") as f:
        json.dump({tok: details[tok] for tok, _ in sorted_items}, f, ensure_ascii=False, indent=2)

    print(f"DONE in {time.time()-t0:.1f}s! Unique uncovered: {len(sorted_items)}", flush=True)
    for tok, cnt in sorted_items[:60]:
        print(f"  {cnt:5d}  {tok}")


if __name__ == "__main__":
    main()
