(function () {
  'use strict';

  const DATA = window.AHONOORA_HKJC_DATA;
  if (!DATA || !document.body || !document.body.children || document.body.children.length === 0) return;

  const BRONZE_BG = '#ECC8A0';
  const BRONZE_TEXT = '#000000';

  const CACHE_KEY_RH2 = 'ahonoora_rh2_dict_v2';
  const CACHE_KEY_URL = 'ahonoora_url_en_v4';
  const RH2_TTL_MS = 7 * 24 * 60 * 60 * 1000;
  const MAX_CONCURRENCY = 4;
  const CONFLICT = '\0';

  const JP_COURSES = new Set(DATA.JP_COURSES);
  const HKJC_COURSE_MAP = DATA.HKJC_COURSE_MAP;
  const FALLBACK_EN_COURSE_MAP = DATA.FALLBACK_EN_COURSE_MAP || {};
  const HKJC_RACE_BY_EN = DATA.HKJC_RACE_BY_EN;
  const HKJC_RACE_BY_JP = DATA.HKJC_RACE_BY_JP;
  const FALLBACK_EN_RACE_BY_JP = DATA.FALLBACK_EN_RACE_BY_JP || {};

  const JP_CHAR_RE = /[\u3040-\u30ff\u4e00-\u9faf]/;
  const KATAKANA_RE = /[\u30A1-\u30FA\u30FD-\u30FF]/;
  const KANJI_KATA_PARTICLE_RE = /([\u4e00-\u9faf])[ケヶノ](?=[\u4e00-\u9faf])/g;
  const FULLWIDTH_TEST_RE = /[！-～　]/;
  const FULLWIDTH_RE = /[！-～]/g;
  const WS_RE = /\s+/g;
  const LATIN_TITLE_RE = /^[A-Za-z0-9\s'’&.,\-()\/ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩéèêëàâäôöûüçñÉÈÊËÀÂÄÔÖÛÜÇÑ]+$/;
  const IGNORE_EN_RE = /^(TOP|RACE HISTORY|YouTube|Facebook|Special Data|Since |unofficial source|Mailto|HKD|USD|EUR|GBP|AUD|JPY)/i;
  const HORSE_DIR_PAGE_RE = /\/(?:horses|geneki|birthlist|jockeys|trainers|hyousyou|sitemap|help|about)\.html$/i;
  const RACE_BACK_NAV_RE = /(?:名鑑|一覧|TOP|ページ|メニュー)へ戻る$|^TOP$/i;

  const NON_RACE_PROFILE_ROW_RE = /^(?:馬名|競走馬名|生年月日|生年|生産地|産地|生産者|生産牧場|性別|性|毛色|調教師|馬主|所有|競走成績|通算成績|戦績|獲得賞金|総賞金|父|母|母父|ファミリー|牝系|近親|備考|プロフィール|血統|主な産駒|代表産駒|主な兄弟|種牡馬|繁殖|受賞|表彰)$/;
  const NON_RACE_HEADER_RE = /^(?:優勝馬|勝馬|勝ち馬|馬名|競走馬|1着[（(]2着[）)]馬|2着[（(]3着[）)]馬|1着馬|2着馬|3着馬|2着|3着|主な産駒|代表産駒|主な兄弟|主な勝馬|産駒|騎手|調教師|馬主|生産者|生産|産地|生産地|父|母|母父|生年|生年月日|性|性別|毛色|受賞馬|選出馬|表彰馬|代表馬|種牡馬|繁殖|血統|ファミリー|競馬場|開催|開催場|着順|人気|馬場|馬場状態|距離|コース|タイム|着差|動画|備考|プロフィール)$/;
  const SKIP_OVERVIEW_HEADER_RE = /馬名|競走馬|優勝馬|勝ち馬|勝馬|1着|2着|3着|産駒|兄弟|騎手|調教師|馬主|生産|産地|父|母|血統|受賞|表彰|代表馬|種牡馬|繁殖|ファミリー|備考|生年|性別|毛色|競馬場|開催/;
  const RACE_HEADER_RE = /^(?:レース名?|主なレース|競走名?|主な競走|歴代勝ち馬(?:一覧)?|重賞名?|重賞競走|大会名?|主な勝(?:ち)?鞍(?:等)?|勝利重賞|勝鞍)$/;
  const COURSE_HEADER_RE = /^(?:競馬場|開催|開催場)$/;

  const PATHNAME = location.pathname || '';
  const IS_RH2_PAGE = /\/rh2\.html$/i.test(PATHNAME);
  const IS_HORSE_DIR_PAGE = HORSE_DIR_PAGE_RE.test(PATHNAME);

  function toHalfWidth(str) {
    if (!str || !FULLWIDTH_TEST_RE.test(str)) return str;
    return str
      .replace(FULLWIDTH_RE, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
      .replace(/　/g, ' ');
  }

  function hasKatakana(str) {
    if (!str || !KATAKANA_RE.test(str)) return false;
    if (str.indexOf('ケ') === -1 && str.indexOf('ヶ') === -1 && str.indexOf('ノ') === -1) return true;
    return KATAKANA_RE.test(str.replace(KANJI_KATA_PARTICLE_RE, '$1'));
  }

  // Zero-DOMParser recursive text extractor (fast path for single text node)
  function getTextWithoutRuby(el) {
    if (!el) return '';
    const first = el.firstChild;
    if (!first) return '';
    if (!first.nextSibling && first.nodeType === 3) {
      const v = first.nodeValue;
      return v ? (v.indexOf('\n') === -1 && v.indexOf('  ') === -1 ? v.trim() : v.replace(WS_RE, ' ').trim()) : '';
    }
    let out = '';
    const stack = [el];
    while (stack.length > 0) {
      const cur = stack.pop();
      const nt = cur.nodeType;
      if (nt === 3) {
        out += cur.nodeValue;
      } else if (nt === 1) {
        const tag = cur.tagName;
        if (tag === 'RT' || tag === 'RP' || tag === 'SCRIPT' || tag === 'STYLE') continue;
        const ch = cur.childNodes;
        for (let i = ch.length - 1; i >= 0; i--) stack.push(ch[i]);
      }
    }
    return out ? out.replace(WS_RE, ' ').trim() : '';
  }

  function extractLinesWithoutRuby(el) {
    if (!el) return [];
    const lines = [];
    let buf = '';
    const stack = [el];
    while (stack.length > 0) {
      const cur = stack.pop();
      const nt = cur.nodeType;
      if (nt === 3) {
        buf += cur.nodeValue;
      } else if (nt === 1) {
        const tag = cur.tagName;
        if (tag === 'RT' || tag === 'RP' || tag === 'SCRIPT' || tag === 'STYLE') continue;
        if (tag === 'BR' || tag === 'P' || tag === 'DIV' || tag === 'TR' || tag === 'TD' || tag === 'TH' || tag === 'LI' || /^H[1-6]$/.test(tag)) {
          if (buf) {
            const t = buf.replace(WS_RE, ' ').trim();
            if (t) lines.push(t);
            buf = '';
          }
          if (tag === 'BR') continue;
        }
        const ch = cur.childNodes;
        for (let i = ch.length - 1; i >= 0; i--) stack.push(ch[i]);
      }
    }
    if (buf) {
      const t = buf.replace(WS_RE, ' ').trim();
      if (t) lines.push(t);
    }
    return lines;
  }

  const KANA_ORTHO_MAP = {
    'ヴァ': 'バ', 'ヴィ': 'ビ', 'ヴェ': 'ベ', 'ヴォ': 'ボ', 'ヴ': 'ブ',
    'ウィ': 'ウイ', 'ウェ': 'ウエ', 'ウォ': 'ウオ',
    'クィ': 'クイ', 'クェ': 'クエ', 'クォ': 'クオ', 'クァ': 'クア',
    'グィ': 'グイ', 'グェ': 'グエ', 'グァ': 'グア',
    'ファ': 'フア', 'フィ': 'フイ', 'フェ': 'フエ', 'フォ': 'フオ',
    'シェ': 'シエ', 'ジェ': 'ジエ', 'チェ': 'チエ',
    'ティ': 'テイ', 'デュ': 'デユ', 'テュ': 'テユ',
    'ツァ': 'ツア', 'ツィ': 'ツイ', 'ツェ': 'ツエ', 'ツォ': 'ツオ'
  };
  const KANA_ORTHO_RE = /ヴァ|ヴィ|ヴェ|ヴォ|ヴ|ウィ|ウェ|ウォ|クィ|クェ|クォ|クァ|グィ|グェ|グァ|ファ|フィ|フェ|フォ|シェ|ジェ|チェ|ティ|デュ|テュ|ツァ|ツィ|ツェ|ツォ/g;
  const KANA_ORTHO_QUICK_RE = /[ヴィェォァュ]/;

  function normalizeKanaOrthography(str) {
    if (!KANA_ORTHO_QUICK_RE.test(str)) return str;
    return str.replace(KANA_ORTHO_RE, (m) => KANA_ORTHO_MAP[m]);
  }

  const ROMAN_NUM_MAP = {
    'Ⅰ': '1', 'Ⅱ': '2', 'Ⅲ': '3', 'Ⅳ': '4', 'Ⅴ': '5',
    'Ⅵ': '6', 'Ⅶ': '7', 'Ⅷ': '8', 'Ⅸ': '9', 'Ⅹ': '10'
  };
  const ROMAN_NUM_RE = /[Ⅰ-Ⅹ]/g;
  const ASCII_ROMAN_MAP = { VIII: '8', VII: '7', VI: '6', IV: '4', III: '3', II: '2' };
  const ASCII_ROMAN_RE = /(?<![A-Za-z])(VIII|VII|VI|IV|III|II)(?![A-Za-z])/g;
  const PUNCT_STRIP_TEST_RE = /[\s・･＝='’]/;
  const PUNCT_STRIP_RE = /[\s・･＝='’]/g;
  const DASH_TEST_RE = /[―－—‐]/;
  const DASH_RE = /[―－—‐]/g;
  const BC_RE = /ブリーダーズ(?:カップ|C)/gi;
  const SUFFIX_S_RE = /ステ[ーイ]クス$/i;
  const SUFFIX_C_RE = /カップ$/i;
  const SUFFIX_H_RE = /ハン(?:ディ|デ)(?:キャップ)?$/i;
  const SUFFIX_T_RE = /トロフィー$/i;
  const GOLD_CUP_RE = /(.+)金[杯盃]$/;
  const SILVER_CUP_RE = /(.+)銀[杯盃]$/;
  const JUVENILE_RE = /ジュ[ブベ]ナイル/g;
  const ERA_RE = /(\d+)世/g;
  const FUZZY_DASH_RE = /[ーッ]/g;
  const FUZZY_EI_RE = /([エケゲセゼテデネヘベペメレ])イ/g;
  const FUZZY_OU_RE = /([オコゴソゾトドノホボポモヨロ])ウ/g;

  function normalizeJpRaceKey(name) {
    let out = '';
    let changed = false;
    let hasSpecial = false;
    const len = name.length;
    for (let i = 0; i < len; i++) {
      let c = name.charCodeAt(i);
      if (c >= 0xff01 && c <= 0xff5e) {
        c -= 0xfee0;
        changed = true;
      } else if (c === 0x3000) {
        changed = true;
        continue;
      }
      if (c <= 0x20 || c === 0x30fb || c === 0xff65 || c === 0x3d || c === 0x27 || c === 0x2019) {
        changed = true;
        continue;
      }
      if (c === 0x2015 || c === 0x2014 || c === 0x2010 || c === 0x2013 || c === 0x2212) {
        c = 0x30fc;
        changed = true;
      } else if (c >= 0x61 && c <= 0x7a) {
        c -= 32;
        changed = true;
      } else if (c >= 0x2160 && c <= 0x2169) {
        out += ROMAN_NUM_MAP[name[i]];
        changed = true;
        continue;
      } else if (c === 0x30f4 || c === 0x30a3 || c === 0x30a7 || c === 0x30a9 || c === 0x30a1 || c === 0x30e5) {
        hasSpecial = true;
      }
      out += String.fromCharCode(c);
    }
    let s = changed ? out : name;
    const sl = s.length;
    if (sl > 0) {
      const last = s.charCodeAt(sl - 1);
      if (last === 0x30b9) { // ス
        if (s.endsWith('ステークス') || s.endsWith('ステイクス')) s = `${s.slice(0, -5)}S`;
        else if (s.endsWith('チャンピオンシップス')) s = s.slice(0, -1);
      } else if (last === 0x30ba) { // ズ
        if (s.endsWith('ギニーズ')) s = s.slice(0, -1);
      } else if (last === 0x30d7) { // プ
        if (s.endsWith('カップ')) s = `${s.slice(0, -3)}C`;
        else if (s.endsWith('ハンデキャップ')) s = `${s.slice(0, -7)}H`;
        else if (s.endsWith('ハンディキャップ')) s = `${s.slice(0, -8)}H`;
      } else if (last === 0x30fc && s.endsWith('トロフィー')) { // ー
        s = `${s.slice(0, -5)}T`;
      } else if (last === 0x30c7 && s.endsWith('ハンデ')) { // デ
        s = `${s.slice(0, -3)}H`;
      } else if (last === 0x30a3 && s.endsWith('ハンディ')) { // ィ
        s = `${s.slice(0, -4)}H`;
      } else if (last === 0x676f || last === 0x76c3) { // 杯 or 盃
        if (s.indexOf('金') !== -1) s = s.replace(GOLD_CUP_RE, '$1ゴールドC');
        else if (s.indexOf('銀') !== -1) s = s.replace(SILVER_CUP_RE, '$1シルバーC');
      }
    }
    if (hasSpecial) s = s.replace(KANA_ORTHO_RE, (m) => KANA_ORTHO_MAP[m]);
    if (s.indexOf('ブリーダーズ') !== -1) s = s.replace(BC_RE, 'BC');
    if (s.indexOf('メモリアル') !== -1) s = s.replace(/メモリアル/g, '記念');
    if (s.indexOf('ジュ') !== -1) s = s.replace(JUVENILE_RE, 'ジュベナイル');
    if (s.indexOf('I') !== -1) s = s.replace(ASCII_ROMAN_RE, (m) => ASCII_ROMAN_MAP[m]);
    if (s.indexOf('世') !== -1) s = s.replace(ERA_RE, '$1');
    if (s.indexOf('盃') !== -1) s = s.replace(/盃/g, '杯');
    return s;
  }

  function toFuzzyKey(normKey) {
    let s = normKey;
    if (s.indexOf('ー') !== -1 || s.indexOf('ッ') !== -1) s = s.replace(FUZZY_DASH_RE, '');
    if (s.indexOf('イ') !== -1) s = s.replace(FUZZY_EI_RE, '$1');
    if (s.indexOf('ウ') !== -1) s = s.replace(FUZZY_OU_RE, '$1');
    return s;
  }

  function normalizeEnRaceKey(name) {
    return toHalfWidth(name)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[Ⅰ-Ⅶ]/g, (m) => ({ 'Ⅰ': 'i', 'Ⅱ': 'ii', 'Ⅲ': 'iii', 'Ⅳ': 'iv', 'Ⅴ': 'v', 'Ⅵ': 'vi', 'Ⅶ': 'vii' }[m]))
      .toLowerCase()
      .replace(/['’&.,\-()\/]/g, ' ')
      .replace(WS_RE, ' ')
      .trim();
  }

  function normalizeCourseKey(name) {
    let s = toHalfWidth(name);
    if (PUNCT_STRIP_TEST_RE.test(s)) s = s.replace(PUNCT_STRIP_RE, '');
    if (DASH_TEST_RE.test(s)) s = s.replace(DASH_RE, 'ー');
    s = normalizeKanaOrthography(s);
    return s.endsWith('競馬場') ? s.slice(0, -3) : s;
  }

  function titleCase(str) {
    return str.replace(/\b([a-z])/g, (m, c) => c.toUpperCase());
  }

  function putUnique(map, key, val) {
    const prev = map[key];
    if (prev === undefined) map[key] = val;
    else if (prev !== val) map[key] = CONFLICT;
  }

  let courseIndexCache = null;
  function getCourseIndexes() {
    if (courseIndexCache) return courseIndexCache;
    const hkjcNorm = Object.create(null);
    const fbNorm = Object.create(null);
    const hkjcFuzzyRaw = Object.create(null);
    const fbFuzzyRaw = Object.create(null);
    const courseNormSet = new Set();

    for (const k in HKJC_COURSE_MAP) {
      const v = HKJC_COURSE_MAP[k];
      const nk = normalizeCourseKey(k);
      hkjcNorm[k] = v;
      hkjcNorm[nk] = v;
      courseNormSet.add(nk.toUpperCase());
      putUnique(hkjcFuzzyRaw, toFuzzyKey(nk), v);
    }
    for (const k in FALLBACK_EN_COURSE_MAP) {
      const v = FALLBACK_EN_COURSE_MAP[k];
      const nk = normalizeCourseKey(k);
      fbNorm[k] = v;
      fbNorm[nk] = v;
      courseNormSet.add(nk.toUpperCase());
      putUnique(fbFuzzyRaw, toFuzzyKey(nk), v);
    }

    const hkjcFuzzy = Object.create(null);
    for (const fk in hkjcFuzzyRaw) {
      const v = hkjcFuzzyRaw[fk];
      if (v !== CONFLICT && fbFuzzyRaw[fk] === undefined) hkjcFuzzy[fk] = v;
    }
    const fbFuzzy = Object.create(null);
    for (const fk in fbFuzzyRaw) {
      const v = fbFuzzyRaw[fk];
      if (v !== CONFLICT && hkjcFuzzyRaw[fk] === undefined) fbFuzzy[fk] = v;
    }

    courseIndexCache = { hkjcNorm, fbNorm, hkjcFuzzy, fbFuzzy, courseNormSet };
    return courseIndexCache;
  }

  const BARE_REGION_RE = /^(?:アメリカ|イギリス|フランス|ドイツ|イタリア|オーストラリア|カナダ|アイルランド|ニュージーランド|ドバイ|サウジ|シンガポール|ジャパン|ホンコン|マカオ|アルゼンチン|ブラジル|チリ|ペルー|ウルグアイ|南アフリカ|ヨーロッパ|ケンタッキー|ニューヨーク|カリフォルニア|フロリダ|エクリプス)$/;
  const STEM_RE = /^(.+?)(S|H|大賞)$/;

  // Separate lightweight HKJC-only norm index (2k entries, lazy) vs full FB+fuzzy+stem index (10k entries, lazy)
  let hkjcRaceIndexCache = null;
  function getHkjcRaceIndex() {
    if (hkjcRaceIndexCache) return hkjcRaceIndexCache;
    const hkjcNorm = Object.create(null);
    const hkjcFuzzyRaw = Object.create(null);
    const stemRaw = Object.create(null);
    for (const jp in HKJC_RACE_BY_JP) {
      const hkjc = HKJC_RACE_BY_JP[jp];
      const nk = normalizeJpRaceKey(jp);
      if (nk !== jp) hkjcNorm[nk] = hkjc;
      putUnique(hkjcFuzzyRaw, toFuzzyKey(nk), hkjc);
      const sl = nk.length;
      if (sl >= 5) {
        const last = nk.charCodeAt(sl - 1);
        let stem = '';
        if (last === 0x53 || last === 0x48) stem = nk.slice(0, -1); // S or H
        else if (sl >= 6 && nk.endsWith('大賞')) stem = nk.slice(0, -2);
        if (stem && !BARE_REGION_RE.test(stem)) putUnique(stemRaw, stem, hkjc);
      }
    }
    hkjcRaceIndexCache = { hkjcNorm, hkjcFuzzyRaw, stemRaw };
    return hkjcRaceIndexCache;
  }

  let fullRaceIndexCache = null;
  function getRaceIndexes() {
    if (fullRaceIndexCache) return fullRaceIndexCache;
    const { hkjcNorm, hkjcFuzzyRaw, stemRaw } = getHkjcRaceIndex();
    const { courseNormSet } = getCourseIndexes();
    const fbNorm = Object.create(null);
    const fbFuzzyRaw = Object.create(null);
    const fbStemSet = new Set();

    for (const jp in FALLBACK_EN_RACE_BY_JP) {
      const en = FALLBACK_EN_RACE_BY_JP[jp];
      const nk = normalizeJpRaceKey(jp);
      if (nk !== jp) fbNorm[nk] = en;
      putUnique(fbFuzzyRaw, toFuzzyKey(nk), en);
      const sl = nk.length;
      if (sl >= 5) {
        const last = nk.charCodeAt(sl - 1);
        if (last === 0x53 || last === 0x48) fbStemSet.add(nk.slice(0, -1));
        else if (sl >= 6 && nk.endsWith('大賞')) fbStemSet.add(nk.slice(0, -2));
      }
    }

    const hkjcFuzzy = Object.create(null);
    for (const fk in hkjcFuzzyRaw) {
      const v = hkjcFuzzyRaw[fk];
      if (v !== CONFLICT && fbFuzzyRaw[fk] === undefined) hkjcFuzzy[fk] = v;
    }
    const fbFuzzy = Object.create(null);
    for (const fk in fbFuzzyRaw) {
      const v = fbFuzzyRaw[fk];
      if (v !== CONFLICT && hkjcFuzzyRaw[fk] === undefined) fbFuzzy[fk] = v;
    }
    const uniqueStemHkjc = Object.create(null);
    for (const stem in stemRaw) {
      const v = stemRaw[stem];
      if (v !== CONFLICT && !fbStemSet.has(stem) && !courseNormSet.has(stem)) {
        uniqueStemHkjc[stem] = v;
      }
    }

    fullRaceIndexCache = { hkjcNorm, fbNorm, hkjcFuzzy, fbFuzzy, uniqueStemHkjc };
    return fullRaceIndexCache;
  }

  function lookupInRaceDict(jpName, norm, rawMap, normMap, fuzzyMap, swapEnSuffix) {
    const direct = rawMap[jpName] || normMap[norm] || rawMap[norm];
    if (direct) return direct;
    const canSwap = norm.length >= 5;
    if (canSwap) {
      if (norm.endsWith('H')) {
        const sk = `${norm.slice(0, -1)}S`;
        const swapS = normMap[sk] || rawMap[sk];
        if (swapS) return swapEnSuffix ? swapS.replace(/\bStakes$/, 'Handicap') : swapS;
      } else if (norm.endsWith('S')) {
        const hk = `${norm.slice(0, -1)}H`;
        const swapH = normMap[hk] || rawMap[hk];
        if (swapH) return swapEnSuffix ? swapH.replace(/\bHandicap$/, 'Stakes') : swapH;
      }
    }
    const fuzzy = toFuzzyKey(norm);
    const fuzzyHit = fuzzyMap[fuzzy];
    if (fuzzyHit) return fuzzyHit;
    if (canSwap && fuzzy.length >= 5) {
      if (fuzzy.endsWith('H')) {
        const swapS = fuzzyMap[`${fuzzy.slice(0, -1)}S`];
        if (swapS) return swapEnSuffix ? swapS.replace(/\bStakes$/, 'Handicap') : swapS;
      } else if (fuzzy.endsWith('S')) {
        const swapH = fuzzyMap[`${fuzzy.slice(0, -1)}H`];
        if (swapH) return swapEnSuffix ? swapH.replace(/\bHandicap$/, 'Stakes') : swapH;
      }
    }
    return '';
  }

  const COUNTRY_PAREN_RE = /^(?:米|英|仏|愛|独|伊|豪|加|南ア|SA|ＳＡ|NZ|ＮＺ)$/;

  const COMMON_NON_RACE_DICT_RE = /^(?:未勝利|新馬|障害|障害オープン|特別|500万下|1000万下|1600万下|1勝クラス|2勝クラス|3勝クラス|オープン|オープン特別|クラス\d+[SHCT]?|未勝利[SＳ])$/;

  function lookupHkjcByJp(jpName, allowStem) {
    if (!jpName) return '';
    // Fast O(1) exact and half-width paths (avoids building 12k-entry index on common pages)
    const exact = HKJC_RACE_BY_JP[jpName];
    if (exact) return exact;
    const hw = toHalfWidth(jpName);
    if (hw !== jpName && HKJC_RACE_BY_JP[hw]) return HKJC_RACE_BY_JP[hw];
    if (FALLBACK_EN_RACE_BY_JP[jpName] || (hw !== jpName && FALLBACK_EN_RACE_BY_JP[hw])) {
      return '';
    }
    if (COMMON_NON_RACE_DICT_RE.test(hw)) return '';

    const divMatch = jpName.match(/^(.+?)[（(]分割(\d+)[）)]$/);
    if (divMatch) {
      const baseRes = lookupHkjcByJp(divMatch[1].trim(), allowStem);
      if (baseRes) return `${baseRes} (Div. ${divMatch[2]})`;
    }

    // Fast path: check lightweight HKJC norm index before touching the 10k FB dict
    const norm = normalizeJpRaceKey(jpName);
    const { hkjcNorm } = getHkjcRaceIndex();
    const hkjcHit = hkjcNorm[norm] || HKJC_RACE_BY_JP[norm];
    if (hkjcHit) return hkjcHit;

    const { fbNorm, hkjcFuzzy, uniqueStemHkjc } = getRaceIndexes();
    if (fbNorm[norm] || FALLBACK_EN_RACE_BY_JP[norm]) return '';

    const hit = lookupInRaceDict(jpName, norm, HKJC_RACE_BY_JP, hkjcNorm, hkjcFuzzy, false);
    if (hit) return hit;

    // Only allow bare stem stripping inside confirmed race-name columns (never on horse/general links)
    if (allowStem && !/[SHCT賞杯盃記念特別]$/.test(norm) && uniqueStemHkjc[norm]) {
      return uniqueStemHkjc[norm];
    }

    const parenMatch = jpName.match(/^([^（(]+)[（(]([^）)]+)[）)]$/);
    if (parenMatch && !COUNTRY_PAREN_RE.test(parenMatch[2].trim())) {
      const outer = parenMatch[1].trim();
      const inner = parenMatch[2].trim();
      if (outer && outer !== '天皇賞') {
        const oNorm = normalizeJpRaceKey(outer);
        const hitOuter = HKJC_RACE_BY_JP[outer] || hkjcNorm[oNorm] || HKJC_RACE_BY_JP[oNorm] || hkjcFuzzy[toFuzzyKey(oNorm)];
        if (hitOuter) return hitOuter;
      }
      if (inner) {
        const iNorm = normalizeJpRaceKey(inner);
        const hitInner = HKJC_RACE_BY_JP[inner] || hkjcNorm[iNorm] || HKJC_RACE_BY_JP[iNorm] || hkjcFuzzy[toFuzzyKey(iNorm)];
        if (hitInner) return hitInner;
      }
    }
    return '';
  }

  function lookupFallbackEnByJp(jpName) {
    if (!jpName) return '';
    const exact = FALLBACK_EN_RACE_BY_JP[jpName];
    if (exact) return exact;
    const hw = toHalfWidth(jpName);
    if (hw !== jpName && FALLBACK_EN_RACE_BY_JP[hw]) return FALLBACK_EN_RACE_BY_JP[hw];
    if (COMMON_NON_RACE_DICT_RE.test(hw)) return '';

    const divMatch = jpName.match(/^(.+?)[（(]分割(\d+)[）)]$/);
    if (divMatch) {
      const baseRes = lookupFallbackEnByJp(divMatch[1].trim());
      if (baseRes) return `${baseRes} (Div. ${divMatch[2]})`;
    }
    const { fbNorm, fbFuzzy } = getRaceIndexes();
    const norm = normalizeJpRaceKey(jpName);
    return lookupInRaceDict(jpName, norm, FALLBACK_EN_RACE_BY_JP, fbNorm, fbFuzzy, true);
  }

  function resolveGenericClassRaceName(jpName) {
    if (!jpName) return '';
    const divMatch = jpName.match(/^(.+?)\s*[（(]分割(\d+)[）)]$/);
    if (divMatch) {
      const baseRes = resolveGenericClassRaceName(divMatch[1].trim());
      if (baseRes) return `${baseRes} (Div. ${divMatch[2]})`;
    }
    const hw = toHalfWidth(jpName).replace(WS_RE, '');
    if (/^未勝利(?:S|ステークス)$/i.test(hw)) return 'Maiden Stakes';
    if (!hasKatakana(jpName)) return '';
    if (hw === 'オープン') return '公開賽';
    if (hw === 'オープン特別') return '公開特別賽';
    if (hw === 'サラオープン特別') return '純血公開特別賽';
    if (/^オープン(?:H|ハンデキャップ|ハンデ)$/i.test(hw)) return 'Open Handicap';
    if (/^オープン(?:S|ステークス)$/i.test(hw)) return 'Open Stakes';
    const agePlate = hw.match(/^(\d+)歳(以上)?プレート$/);
    if (agePlate) return `${agePlate[1]}YO${agePlate[2] ? '+' : ''} Plate`;
    const ageH = hw.match(/^(\d+)歳(以上)?(?:H|ハンデキャップ|ハンデ)$/i);
    if (ageH) return `${ageH[1]}YO${ageH[2] ? '+' : ''} Handicap`;
    const ageM = hw.match(/^(\d+)歳(以上)?メイドン$/);
    if (ageM) return `${ageM[1]}YO${ageM[2] ? '+' : ''} Maiden`;
    const winCls = hw.match(/^([1-3])勝クラス$/);
    if (winCls) return `${winCls[1]}勝級`;
    const openNamed = hw.match(/^(.+?)オープン$/);
    if (openNamed && !hasKatakana(openNamed[1])) return `${openNamed[1]}公開賽`;
    const clsMatch = hw.match(/^クラス(\d+)(?:([SHCT]|ステークス|ハンデキャップ|ハンデ|カップ|トロフィー|ハードル))?$/i);
    if (clsMatch) {
      const num = clsMatch[1];
      const suf = (clsMatch[2] || '').toUpperCase();
      if (suf === 'S' || suf === 'ステークス') return `Class ${num} Stakes`;
      if (suf === 'H' || suf === 'ハンデ' || suf === 'ハンデキャップ') return `Class ${num} Handicap`;
      if (suf === 'C' || suf === 'カップ') return `Class ${num} Cup`;
      if (suf === 'T' || suf === 'トロフィー') return `Class ${num} Trophy`;
      if (suf === 'ハードル') return `Class ${num} Hurdle`;
      return `Class ${num}`;
    }
    if (/^メイドン(?:S|ステークス)?$/i.test(hw)) return 'Maiden Stakes';
    if (/^未勝利プレート$/i.test(hw)) return 'Maiden Plate';
    if (/^未勝利(?:S|ステークス)$/i.test(hw)) return 'Maiden Stakes';
    if (/^未勝利クレーミング$/i.test(hw)) return 'Maiden Claiming';
    if (/^未勝利ハードル$/i.test(hw)) return 'Maiden Hurdle';
    if (/^(?:ノーヴィス|ノビス)(?:S|ステークス)?$/i.test(hw)) return 'Novice Stakes';
    if (/^(?:ノーヴィス|ノビス)プレート$/i.test(hw)) return 'Novice Plate';
    if (/^(?:ノーヴィス|ノビス)ハードル(?:S|ステークス)?$/i.test(hw)) return 'Novice Hurdle';
    if (/^クレーミングハードル$/i.test(hw)) return 'Claiming Hurdle';
    if (/^アローワンス(?:S|ステークス|競走)?$/i.test(hw)) return 'Allowance';
    if (/^クレーミング(?:S|ステークス|競走)?$/i.test(hw)) return 'Claiming';
    if (/^ハンデ[ィ]?キャッ?プハードル$/i.test(hw)) return 'Handicap Hurdle';
    if (/^ハンデ[ィ]?(?:キャッ?プ)?(?:般)?(?:競走)?$/i.test(hw)) return 'Handicap';
    if (/^ナーサリー(?:H|ハンデキャップ|ハンデ)?$/i.test(hw)) return 'Nursery Handicap';
    if (/^マッチレース$/i.test(hw)) return 'Match Race';
    if (/^ナショナルハント平地競走$/i.test(hw)) return 'National Hunt Flat Race';
    if (/^ハードル競走$/i.test(hw)) return 'Hurdle Race';
    if (hw.indexOf('アラブ') !== -1) {
      const arab = hw
        .replace(/アラブ系/g, '阿拉伯馬')
        .replace(/アラブ/g, '阿拉伯')
        .replace(/オープン$/g, '公開賽');
      if (!hasKatakana(arab)) return arab;
    }
    if (/^(?:サラ|アラ)(?=[0-9一二三四五六七八九十A-D])/i.test(hw) || /^(?:\d+歳|[A-D]\d?)[アイウロハニ]/.test(hw) || /^\d+歳[A-D]\d?[イロハニ]/.test(hw)) {
      let nar = hw
        .replace(/^サラ/, '純血')
        .replace(/^アラ/, '阿拉伯')
        .replace(/歳/g, '歲')
        .replace(/選抜/g, '選拔');
      nar = nar
        .replace(/([0-9一二三四五六七八九十]+歲)イ・ロ/g, '$1甲・乙')
        .replace(/([0-9一二三四五六七八九十]+歲)ア/g, '$1甲')
        .replace(/([0-9一二三四五六七八九十]+歲)イ/g, '$1乙')
        .replace(/([0-9一二三四五六七八九十]+歲)ウ/g, '$1丙')
        .replace(/([A-D]\d?)イ/g, '$1甲')
        .replace(/([A-D]\d?)ロ/g, '$1乙')
        .replace(/([A-D]\d?)ハ/g, '$1丙')
        .replace(/([A-D]\d?)ニ/g, '$1丁');
      if (!hasKatakana(nar)) return nar;
    }
    const ageAbMatch = hw.match(/^(\d+)歳アイ$/);
    if (ageAbMatch) return `${ageAbMatch[1]}歲甲乙`;
    return '';
  }

  let hkjcRaceByEnNormCache = null;
  function getHkjcRaceByEnNorm() {
    if (hkjcRaceByEnNormCache) return hkjcRaceByEnNormCache;
    const map = Object.create(null);
    for (const en in HKJC_RACE_BY_EN) {
      const hkjc = HKJC_RACE_BY_EN[en];
      map[en] = hkjc;
      map[normalizeEnRaceKey(en)] = hkjc;
    }
    hkjcRaceByEnNormCache = map;
    return map;
  }

  function lookupHkjcByEn(enName) {
    if (!enName) return '';
    if (HKJC_RACE_BY_EN[enName]) return HKJC_RACE_BY_EN[enName];
    const enNormMap = getHkjcRaceByEnNorm();
    const key = normalizeEnRaceKey(enName);
    if (enNormMap[key]) return enNormMap[key];

    const noThe = key.replace(/^the\s+/, '');
    if (noThe !== key && enNormMap[noThe]) return enNormMap[noThe];

    const trimmed = noThe.replace(/\s+(stakes|handicap|invitational stakes|invitational|s)$/, '');
    if (enNormMap[trimmed]) return enNormMap[trimmed];

    const noPrix = key.replace(/^(prix\s+(du|de\s+la|de\s+l|des|de|d)\s+|prix\s+)/, '');
    if (enNormMap[noPrix]) return enNormMap[noPrix];

    return '';
  }

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJson(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch {
    }
  }

  async function fetchHtmlDoc(url) {
    try {
      const res = await fetch(url, { credentials: 'same-origin' });
      if (!res.ok) return null;
      const buf = await res.arrayBuffer();
      const ct = res.headers.get('content-type') || '';
      let charset = (ct.match(/charset=([^\s;]+)/i) || [])[1];
      if (!charset) {
        const head = new TextDecoder('latin1').decode(buf.slice(0, 2048));
        const m = head.match(/charset=["']?([a-zA-Z0-9_\-]+)/i);
        charset = m ? m[1] : (document.characterSet || 'utf-8');
      }
      let html;
      try {
        html = new TextDecoder(charset).decode(buf);
      } catch {
        html = new TextDecoder('utf-8').decode(buf);
      }
      return new DOMParser().parseFromString(html, 'text/html');
    } catch {
      return null;
    }
  }

  const COURSE_DISAMBIG_RULES = (() => {
    const map = new Map();
    function add(courses, resolver) {
      for (const c of courses) map.set(normalizeCourseKey(c), resolver);
    }
    add(['沙田', 'シャティン', '跑馬地', 'ハッピーバレー', 'ハッピーヴァレー'], (rNorm) => {
      if (rNorm === 'スプリントC') return '短途錦標';
      if (rNorm === 'クラシックマイル') return '香港經典一哩賽';
      if (rNorm === 'クラシックC') return '香港經典盃';
      if (rNorm === 'スチュワーズC') return '董事盃';
      if (rNorm === 'チャンピオンズマイル') return '冠軍一哩賽';
      return '';
    });
    add(['フレミントン', '費明頓'], (rNorm, eNorm, curText) => {
      if (rNorm === 'チャンピオンズマイル' || rNorm === 'ケネディチャンピオンズマイル' || eNorm === 'champions mile' || curText === '冠軍一哩賽') return '澳洲冠軍一哩錦標';
      if (rNorm === 'チャンピオンズスプリント' || rNorm === 'チャンピオンズスプリントS' || eNorm === 'champions sprint' || curText === '英國冠軍短途錦標' || curText === '冠軍短途錦標') return '澳洲冠軍短途錦標';
      if (rNorm === 'チャンピオンズS' || eNorm === 'champions stakes') return '澳洲冠軍錦標';
      if (rNorm === 'オークス' || curText === '日本橡樹大賽') return '維多利亞賽馬會橡樹大賽';
      return '';
    });
    add(['アスコット', '雅士谷'], (rNorm, eNorm, curText) => {
      if (rNorm === 'チャンピオンズスプリント' || rNorm === 'チャンピオンズスプリントS' || curText === 'VRC冠軍短途錦標' || curText === '冠軍短途錦標') return '英國冠軍短途錦標';
      if (rNorm === 'チャンピオンS') return '英國冠軍錦標';
      if (rNorm === 'ゴールドC' || eNorm === 'gold cup') return '雅士谷金盃';
      if (rNorm === 'キングチャールズ3S') return '英皇查理斯三世錦標';
      return '';
    });
    add(['ランドウィック', '蘭域'], (rNorm, eNorm, curText) =>
      (rNorm === 'キングチャールズ3S' || curText === '英皇查理斯三世錦標') ? '英皇查理斯三世錦標（澳）' : ''
    );
    add(['レパーズタウン', '李奧帕'], (rNorm, eNorm, curText) =>
      (rNorm === 'チャンピオンS' || curText === '英國冠軍錦標') ? '愛爾蘭冠軍錦標' : ''
    );
    add(['カラ', '卻拉'], (rNorm, eNorm, curText) => {
      if (rNorm === 'インターナショナルS' || curText === '國際錦標') return '愛爾蘭國際錦標';
      if (rNorm === 'サフアイヤS' || rNorm === 'サフアイアS') return '青玉錦標';
      return '';
    });
    add(['サンイシドロ', '聖伊西德羅'], (rNorm) =>
      (rNorm === 'アルゼンチンJCC' || rNorm === 'アルゼンチンジョッキークラブC') ? 'Gran Premio Jockey Club (Argentina)' : ''
    );
    add(['グッドウッド', '古活'], (rNorm, eNorm, curText) =>
      (rNorm === 'スチュワーズC' || curText === '董事盃') ? '董事盃（英）' : ''
    );
    add(['サラトガ', '沙拉托加'], (rNorm, eNorm, curText) =>
      (rNorm === 'ホープフルS' || rNorm === 'ホップフルS' || curText === '希望錦標') ? '希望錦標（美）' : ''
    );
    add(['キーンランド', '堅蘭'], (rNorm, eNorm, curText) =>
      (rNorm === 'フェニックスS' || curText === '鳳凰錦標') ? '鳳凰錦標（美）' : ''
    );
    add(['オークローンパーク', '奧克朗園'], (rNorm, eNorm, curText) =>
      (rNorm === 'ファンタジーS' || curText === '幻想錦標') ? '幻想錦標（美）' : ''
    );
    add(['グレイヴィル', 'グレイビル', '基維爾'], (rNorm, eNorm, curText) =>
      (rNorm === 'ゴールデンスリッパー' || curText === '金拖鞋大賽') ? 'Golden Slipper (SA)' : ''
    );
    add(['ケニルワース', '凱尼沃斯'], (rNorm, eNorm) => {
      if (rNorm === 'クイーンズプレート' || eNorm === 'queen s plate' || eNorm === 'queens plate') return '女皇碟';
      if (rNorm === 'キングスプレート' || eNorm === 'king s plate' || eNorm === 'kings plate') return '國王碟';
      return '';
    });
    add(['サンクルー', '聖格盧', 'シャンティイ', 'シャンティ', '尚蒂伊', 'メゾンラフィット', '拉菲特廣場', '邁松拉菲特', 'ドーヴィル', '多維爾'], (rNorm, eNorm) =>
      (rNorm === 'エクリプス賞' || eNorm === 'prix eclipse') ? '日蝕錦標' : ''
    );
    return map;
  })();

  // Single-pass DOM table metadata cache (eliminates repeated querySelectorAll('table') & O(N^2) nav checks)
  const ALL_TABLES = Array.from(document.querySelectorAll('table'));
  const navTables = new WeakSet();
  const pedigreeTables = new WeakSet();
  const recordTableMeta = new WeakMap();
  const nonRaceColCache = new WeakMap();
  let pageIsHorseProfile = null;
  let pageHasUpdateLabels = null;
  let pageIsHorseRecord = null;

  for (let i = 0; i < ALL_TABLES.length; i++) {
    const tbl = ALL_TABLES[i];
    const rows = tbl.rows;
    if (!rows || rows.length === 0) continue;

    // Nav table detection (computed once)
    if (rows.length <= 3) {
      const txt = tbl.textContent;
      if (txt && txt.indexOf('優駿達の蹄跡TOP') !== -1) {
        navTables.add(tbl);
        continue;
      }
    }

    // Pedigree table detection (computed once — skip tables that nest other tables)
    if (rows.length >= 4 && rows.length <= 20 && !tbl.querySelector('table')) {
      const rsCells = tbl.querySelectorAll('td[rowspan], th[rowspan]');
      for (let j = 0; j < rsCells.length; j++) {
        if (rsCells[j].rowSpan >= 4) {
          pedigreeTables.add(tbl);
          break;
        }
      }
    }

    // Horse record table detection (computed once)
    if (rows.length >= 2 && !tbl.querySelector('table')) {
      const headerText = rows[0].textContent || '';
      if (
        headerText.indexOf('着順') !== -1 &&
        headerText.indexOf('馬名') === -1 &&
        headerText.indexOf('馬番') === -1
      ) {
        recordTableMeta.set(tbl, true);
      }
    }
  }

  function isNavMenuElement(el) {
    if (!el || !el.closest) return false;
    const tbl = el.closest('table');
    return !!(tbl && navTables.has(tbl));
  }

  function isHorseRecordTable(table) {
    return !!recordTableMeta.get(table);
  }

  function isPedigreeTable(table) {
    return pedigreeTables.has(table);
  }

  function isHorseProfileDoc(doc) {
    const tables = doc === document ? ALL_TABLES : doc.querySelectorAll('table');
    for (let i = 0; i < tables.length; i++) {
      const table = tables[i];
      if (doc === document ? isPedigreeTable(table) : (() => {
        if (table.rows.length < 4 || table.rows.length > 20 || table.querySelector('table')) return false;
        const rs = table.querySelectorAll('td[rowspan], th[rowspan]');
        for (let j = 0; j < rs.length; j++) if (rs[j].rowSpan >= 4) return true;
        return false;
      })()) {
        return true;
      }
      const maxR = Math.min(table.rows.length, 4);
      for (let r = 0; r < maxR; r++) {
        const row = table.rows[r];
        if (row && row.cells.length === 2) {
          const lbl = getTextWithoutRuby(row.cells[0]).replace(WS_RE, '');
          if (lbl === '馬名' || lbl === '生年月日') return true;
        }
      }
    }
    return false;
  }

  function isHorseProfilePage() {
    if (pageIsHorseProfile === null) pageIsHorseProfile = isHorseProfileDoc(document);
    return pageIsHorseProfile;
  }

  function isHorseRecordPage() {
    if (pageIsHorseRecord === null) {
      pageIsHorseRecord = !IS_HORSE_DIR_PAGE && !(document.body.textContent.indexOf('馬名をクリックすると') !== -1);
    }
    return pageIsHorseRecord;
  }

  function hasUpdateHistoryLabels() {
    if (pageHasUpdateLabels === null) {
      const bt = document.body.textContent || '';
      pageHasUpdateLabels = bt.indexOf('レース結果') !== -1 || bt.indexOf('歴代勝ち馬') !== -1;
    }
    return pageHasUpdateLabels;
  }

  // Computes colSpan/rowSpan-aware visual column index map for a table's first header rows (cached)
  function getTableColInfo(table) {
    let info = nonRaceColCache.get(table);
    if (info) return info;

    const nonRaceCols = new Set();
    const raceCols = new Set();
    const headerRowCount = Math.min(table.rows.length, 4);
    const activeSpans = []; // remaining rowSpan count per visual column

    for (let r = 0; r < headerRowCount; r++) {
      const row = table.rows[r];
      if (!row) continue;
      const cells = row.cells;
      let col = 0;
      for (let c = 0; c < cells.length; c++) {
        while (activeSpans[col] > 0) col++;
        const cell = cells[c];
        const cs = cell.colSpan || 1;
        const rs = cell.rowSpan || 1;
        if (rs > 1) {
          for (let k = 0; k < cs; k++) activeSpans[col + k] = (activeSpans[col + k] || 0) + rs;
        }
        if (cs === 1) {
          const hText = getTextWithoutRuby(cell).replace(WS_RE, '').trim();
          if (RACE_HEADER_RE.test(hText)) {
            raceCols.add(col);
          } else if (NON_RACE_HEADER_RE.test(hText)) {
            nonRaceCols.add(col);
          }
        }
        col += cs;
      }
      for (let k = 0; k < activeSpans.length; k++) {
        if (activeSpans[k] > 0) activeSpans[k]--;
      }
    }

    info = { nonRaceCols, raceCols };
    nonRaceColCache.set(table, info);
    return info;
  }

  function getCellVisualCol(tr, td) {
    // Fast path: check if preceding cells have colSpan === 1
    let col = 0;
    const cells = tr.cells;
    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i];
      if (cell === td) return col;
      col += cell.colSpan || 1;
    }
    return td.cellIndex;
  }

  function ensureRecordTableStyle() {
    if (document.getElementById('ahonoora-hkjc-record-style')) return;
    const style = document.createElement('style');
    style.id = 'ahonoora-hkjc-record-style';
    style.textContent = [
      'table[data-hkjc-record-table="1"] { border-spacing: 1px; width: auto !important; table-layout: auto !important; }',
      'table[data-hkjc-record-table="1"] td, table[data-hkjc-record-table="1"] th { padding: 2px 3px !important; height: 32px; line-height: 1.25; vertical-align: middle !important; box-sizing: border-box; }',
      'table[data-hkjc-record-table="1"] ruby { ruby-position: over; line-height: 1.2; }',
      'table[data-hkjc-record-table="1"] rt { font-size: 0.65em; line-height: 1.05; }',
      'table[data-hkjc-record-table="1"] img { vertical-align: middle; }',
      `td.hkjc-bronze { background-color: ${BRONZE_BG} !important; color: ${BRONZE_TEXT} !important; }`,
      '.hkjc-nw, .hkjc-nw a, .hkjc-nw ruby, .hkjc-nw b, .hkjc-nw strong, .hkjc-nw font { white-space: nowrap !important; width: auto !important; }'
    ].join('\n');
    (document.head || document.documentElement).appendChild(style);
  }

  function highlightThirdPlace() {
    if (!isHorseRecordPage()) return;
    let addedBronze = false;

    for (let t = 0; t < ALL_TABLES.length; t++) {
      const table = ALL_TABLES[t];
      if (!isHorseRecordTable(table)) continue;
      const rows = table.rows;
      let rankCol = -1;
      const headerCells = rows[0].cells;
      for (let c = 0; c < headerCells.length; c++) {
        if (getTextWithoutRuby(headerCells[c]).replace(WS_RE, '') === '着順') {
          rankCol = c;
          break;
        }
      }
      for (let r = 1; r < rows.length; r++) {
        const row = rows[r];
        if (rankCol >= 0) {
          const td = row.cells[rankCol];
          if (td && toHalfWidth(td.textContent.trim()) === '3着') {
            td.classList.add('hkjc-bronze');
            addedBronze = true;
          }
        } else {
          for (let c = 1; c < row.cells.length; c++) {
            const td = row.cells[c];
            if (toHalfWidth(td.textContent.trim()) === '3着') {
              td.classList.add('hkjc-bronze');
              addedBronze = true;
            }
          }
        }
      }
    }
    if (addedBronze) ensureRecordTableStyle();
  }

  function resolveInlineTextTarget(container) {
    let el = container;
    while (el && el.children && el.children.length === 1) {
      const child = el.children[0];
      const tag = child.tagName;
      if (tag !== 'A' && tag !== 'B' && tag !== 'STRONG' && tag !== 'FONT' && tag !== 'SPAN') break;
      let hasDirectText = false;
      for (let n = el.firstChild; n; n = n.nextSibling) {
        if (n.nodeType === 3 && n.nodeValue.trim()) {
          hasDirectText = true;
          break;
        }
      }
      if (hasDirectText) break;
      el = child;
    }
    return el;
  }

  function stripBrNodes(el) {
    const brs = el.getElementsByTagName('br');
    if (brs.length === 0) return;
    while (brs.length > 0) {
      brs[0].replaceWith(document.createTextNode(' '));
    }
  }

  function normalizeDateCell(td) {
    const target = resolveInlineTextTarget(td.querySelector('a') || td);
    stripBrNodes(target);
    const raw = toHalfWidth(target.textContent).replace(WS_RE, ' ').trim();
    const m = raw.match(/^(\d{4})\.\s*(\d{1,2})\.\s*(\d{1,2})$/);
    if (m) {
      const mm = m[2].length === 1 ? ` ${m[2]}` : m[2];
      const dd = m[3].length === 1 ? ` ${m[3]}` : m[3];
      const next = `${m[1]}.${mm}.${dd}`;
      if (target.textContent !== next) target.textContent = next;
    } else if (raw && target.textContent !== raw) {
      target.textContent = raw;
    }
    td.classList.add('hkjc-nw');
  }

  function normalizeTableDateAndNames() {
    let needStyle = false;
    for (let t = 0; t < ALL_TABLES.length; t++) {
      const table = ALL_TABLES[t];
      if (navTables.has(table) || pedigreeTables.has(table)) continue;
      const isRecordTbl = isHorseRecordTable(table);
      const rows = table.rows;
      let dateCols = [];
      let personCols = [];
      let compactCols = [];
      let tableMarkedAuto = false;

      for (let r = 0; r < rows.length; r++) {
        const row = rows[r];
        const cells = row.cells;
        const rowDateCols = [];
        const rowPersonCols = [];
        const rowCompactCols = [];

        // Only scan cells as potential headers when row is header-ish (row 0, th, silver bg, or non-data)
        const maybeHeader =
          r === 0 ||
          (cells[0] && (cells[0].tagName === 'TH' || row.bgColor === 'silver' || row.getAttribute('bgcolor') === 'silver')) ||
          (dateCols.length === 0 && personCols.length === 0 && compactCols.length === 0);

        if (maybeHeader) {
          for (let idx = 0; idx < cells.length; idx++) {
            const cell = cells[idx];
            if (cell.colSpan > 1) continue;
            const raw = getTextWithoutRuby(cell);
            if (!raw || raw.length > 16) continue;
            const tClean = raw.replace(/[\s<>]+/g, '');
            if (/^(施行年|年月日|開催日|日付|月日)$/.test(tClean)) {
              rowDateCols.push(idx);
            }
            if (tClean.indexOf('騎手') !== -1 || tClean.indexOf('調教師') !== -1) {
              rowPersonCols.push(idx);
            }
            if (
              /^(競馬場|開催|開催場|着順|馬場|馬場状態|頭数|馬番|枠|枠番|枠順|人気|斤量|距離|コース|タイム|着差|格|グレード|性齢|動画)$/.test(tClean) ||
              (isRecordTbl && /^(?:レース名?|競走名?|1着[（(]2着[）)]馬|2着馬|勝馬|勝ち馬)$/.test(tClean))
            ) {
              rowCompactCols.push(idx);
            }
          }
        }

        if (rowDateCols.length > 0 || rowPersonCols.length > 0 || rowCompactCols.length > 0) {
          dateCols = rowDateCols;
          personCols = rowPersonCols;
          compactCols = rowCompactCols;
          needStyle = true;
          if (!tableMarkedAuto) {
            tableMarkedAuto = true;
            table.style.setProperty('table-layout', 'auto', 'important');
            if (isRecordTbl) {
              table.dataset.hkjcRecordTable = '1';
              const outerTbl = table.parentElement && table.parentElement.closest('table');
              if (outerTbl && outerTbl.rows.length === 1 && outerTbl.rows[0].cells.length === 1) {
                outerTbl.style.setProperty('width', 'auto', 'important');
              }
            }
          }
          for (let i = 0; i < rowDateCols.length; i++) cells[rowDateCols[i]].classList.add('hkjc-nw');
          for (let i = 0; i < rowPersonCols.length; i++) cells[rowPersonCols[i]].classList.add('hkjc-nw');
          for (let i = 0; i < rowCompactCols.length; i++) cells[rowCompactCols[i]].classList.add('hkjc-nw');
          continue;
        }

        if (dateCols.length === 0 && personCols.length === 0 && compactCols.length === 0) continue;

        for (let i = 0; i < dateCols.length; i++) {
          const td = cells[dateCols[i]];
          if (td && td.colSpan === 1) normalizeDateCell(td);
        }
        for (let i = 0; i < personCols.length; i++) {
          const td = cells[personCols[i]];
          if (td && td.colSpan === 1) {
            stripBrNodes(td);
            td.classList.add('hkjc-nw');
          }
        }
        for (let i = 0; i < compactCols.length; i++) {
          const td = cells[compactCols[i]];
          if (td && td.colSpan === 1) td.classList.add('hkjc-nw');
        }
      }
    }
    if (needStyle) ensureRecordTableStyle();
  }

  function resolveCourseName(td, jpText) {
    if (!hasKatakana(jpText)) return '';
    // Fast O(1) exact and half-width paths
    if (HKJC_COURSE_MAP[jpText]) return HKJC_COURSE_MAP[jpText];
    if (FALLBACK_EN_COURSE_MAP[jpText]) return FALLBACK_EN_COURSE_MAP[jpText];

    const { hkjcNorm, fbNorm, hkjcFuzzy, fbFuzzy } = getCourseIndexes();
    const key = normalizeCourseKey(jpText);
    if (hkjcNorm[key]) return hkjcNorm[key];
    if (fbNorm[key]) return fbNorm[key];
    const fk = toFuzzyKey(key);
    if (hkjcFuzzy[fk]) return hkjcFuzzy[fk];
    if (fbFuzzy[fk]) return fbFuzzy[fk];

    if (td && td.querySelectorAll) {
      const rtNodes = td.querySelectorAll('ruby rt');
      if (rtNodes.length > 0) {
        const rts = [];
        for (let i = 0; i < rtNodes.length; i++) {
          const t = rtNodes[i].textContent.replace(WS_RE, ' ').trim();
          if (t && /[A-Za-z]{2,}/.test(t) && !JP_CHAR_RE.test(t)) rts.push(t);
        }
        if (rts.length > 0) return titleCase(rts.join(' '));
      }
    }
    return '';
  }

  const MARGIN_MAP = {
    'アタマ': '頭差',
    'クビ': '頸差',
    'ハナ': '鼻差'
  };

  const SEX_HEADER_RE = /^(?:性齢|性別|性)$/;
  const GELDING_VAL_RE = /^セン(\d*)$/;

  function replaceMarginsAndSex() {
    for (let t = 0; t < ALL_TABLES.length; t++) {
      const table = ALL_TABLES[t];
      if (navTables.has(table) || pedigreeTables.has(table)) continue;
      const rows = table.rows;
      let marginCols = [];
      let sexCols = [];

      for (let r = 0; r < rows.length; r++) {
        const row = rows[r];
        const cells = row.cells;

        // 2-column horse profile row: 性別 | セン
        if (cells.length === 2) {
          const lbl = getTextWithoutRuby(cells[0]).replace(WS_RE, '');
          if (lbl === '性別' || lbl === '性') {
            const valTd = cells[1];
            const valTxt = toHalfWidth(getTextWithoutRuby(valTd)).replace(WS_RE, '');
            const gm = valTxt.match(GELDING_VAL_RE);
            if (gm) {
              const target = resolveInlineTextTarget(valTd);
              target.textContent = `骟${gm[1]}`;
              if (!target.title) target.title = `原日文：${valTxt}`;
            }
            continue;
          }
        }

        const maybeHeader =
          r === 0 ||
          (cells[0] && (cells[0].tagName === 'TH' || row.bgColor === 'silver' || row.getAttribute('bgcolor') === 'silver')) ||
          (marginCols.length === 0 && sexCols.length === 0);

        if (maybeHeader) {
          const rowMarginCols = [];
          const rowSexCols = [];
          let col = 0;
          for (let idx = 0; idx < cells.length; idx++) {
            const cell = cells[idx];
            const cs = cell.colSpan || 1;
            if (cs === 1) {
              const raw = getTextWithoutRuby(cell);
              if (raw && raw.length <= 12) {
                const tClean = raw.replace(/[\s<>]+/g, '');
                if (tClean.indexOf('着差') !== -1) rowMarginCols.push(col);
                if (SEX_HEADER_RE.test(tClean)) rowSexCols.push(col);
              }
            }
            col += cs;
          }
          if (rowMarginCols.length > 0 || rowSexCols.length > 0) {
            if (rowMarginCols.length > 0) marginCols = rowMarginCols;
            if (rowSexCols.length > 0) sexCols = rowSexCols;
            continue;
          }
        }

        if (marginCols.length === 0 && sexCols.length === 0) continue;

        for (let i = 0; i < marginCols.length; i++) {
          const td = cells[marginCols[i]];
          if (!td || td.colSpan > 1) continue;
          const txt = getTextWithoutRuby(td);
          const mapped = MARGIN_MAP[txt];
          if (mapped) {
            const target = resolveInlineTextTarget(td);
            target.textContent = mapped;
            if (!target.title) target.title = `原日文着差：${txt}`;
          }
        }

        for (let i = 0; i < sexCols.length; i++) {
          const td = cells[sexCols[i]];
          if (!td || td.colSpan > 1) continue;
          const rawTxt = getTextWithoutRuby(td);
          const normTxt = toHalfWidth(rawTxt).replace(WS_RE, '');
          const gm = normTxt.match(GELDING_VAL_RE);
          if (gm) {
            const target = resolveInlineTextTarget(td);
            target.textContent = `骟${gm[1]}`;
            if (!target.title) target.title = `原日文：${rawTxt}`;
          }
        }
      }
    }
  }

  function replaceRacecourses() {
    for (let t = 0; t < ALL_TABLES.length; t++) {
      const table = ALL_TABLES[t];
      if (navTables.has(table) || pedigreeTables.has(table)) continue;
      const rows = table.rows;
      let courseCols = [];

      for (let r = 0; r < rows.length; r++) {
        const row = rows[r];
        const cells = row.cells;
        const maybeHeader =
          r === 0 ||
          (cells[0] && (cells[0].tagName === 'TH' || row.bgColor === 'silver' || row.getAttribute('bgcolor') === 'silver')) ||
          courseCols.length === 0;

        if (maybeHeader) {
          const rowCourseCols = [];
          let col = 0;
          for (let idx = 0; idx < cells.length; idx++) {
            const cell = cells[idx];
            const cs = cell.colSpan || 1;
            if (cs === 1) {
              const raw = getTextWithoutRuby(cell);
              if (raw && raw.length <= 10) {
                const tClean = raw.replace(/[\s<>]+/g, '');
                if (COURSE_HEADER_RE.test(tClean) || tClean.indexOf('競馬場') !== -1) {
                  rowCourseCols.push(col);
                }
              }
            }
            col += cs;
          }
          if (rowCourseCols.length > 0) {
            courseCols = rowCourseCols;
            continue;
          }
        }

        if (courseCols.length === 0) continue;

        for (let i = 0; i < courseCols.length; i++) {
          const td = cells[courseCols[i]];
          if (!td || td.colSpan > 1) continue;
          const target = td.querySelector('a') || td;
          const jpText = getTextWithoutRuby(target);
          if (!jpText || !JP_CHAR_RE.test(jpText)) continue;

          td.dataset.origCourse = normalizeCourseKey(jpText);
          const replaced = resolveCourseName(td, jpText);
          if (replaced) {
            target.textContent = replaced;
            if (!target.title) target.title = `原日文马场：${jpText}`;
          }
        }
      }
    }
  }

  function getCachedRh2() {
    const cached = loadJson(CACHE_KEY_RH2, null);
    if (!cached || !cached.map) return { map: null, fresh: false };
    const fresh = !!(cached.ts && (Date.now() - cached.ts < RH2_TTL_MS));
    return { map: cached.map, fresh };
  }

  async function fetchRh2Dictionary() {
    const doc = await fetchHtmlDoc(`${location.origin}/rh2.html`);
    if (!doc) return null;

    const map = {};
    const cells = doc.querySelectorAll('td');
    for (let i = 0; i < cells.length; i++) {
      const lines = extractLinesWithoutRuby(cells[i]);
      if (lines.length < 2) continue;

      let jpLine = '';
      let enLine = '';
      for (let j = 0; j < lines.length; j++) {
        const line = lines[j];
        if (!jpLine && JP_CHAR_RE.test(line)) {
          jpLine = line;
        } else if (!enLine && !JP_CHAR_RE.test(line) && /[A-Za-z]{3,}/.test(line) && LATIN_TITLE_RE.test(line)) {
          enLine = line;
        }
        if (jpLine && enLine) break;
      }

      if (jpLine && enLine && !IGNORE_EN_RE.test(enLine)) {
        map[jpLine] = enLine;
        map[normalizeJpRaceKey(jpLine)] = enLine;
      }
    }

    saveJson(CACHE_KEY_RH2, { ts: Date.now(), map });
    return map;
  }

  function extractEnglishTitleFromRacePage(doc, isLiveDocument) {
    if (!doc || !doc.body) return '';
    // Never extract a horse page's English name as a race title
    if (isHorseProfileDoc(doc)) return '';
    try {
      let root = doc.body;
      if (isLiveDocument) {
        // Clone only top header area (before big data tables) instead of re-parsing full innerHTML
        const container = document.createElement('div');
        for (let n = doc.body.firstChild; n; n = n.nextSibling) {
          if (n.nodeType === 1) {
            const tag = n.tagName;
            if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'FORM' || tag === 'IFRAME' || tag === 'IMG') continue;
            if (tag === 'TABLE') {
              const txt = n.textContent || '';
              if (
                txt.indexOf('優駿達の蹄跡TOP') !== -1 ||
                txt.indexOf('着順') !== -1 ||
                txt.indexOf('馬番') !== -1 ||
                txt.indexOf('馬名') !== -1 ||
                txt.indexOf('騎手') !== -1 ||
                txt.indexOf('調教師') !== -1 ||
                txt.indexOf('優勝馬') !== -1 ||
                txt.indexOf('施行年') !== -1 ||
                n.rows.length > 4
              ) {
                continue;
              }
            }
          }
          container.appendChild(n.cloneNode(true));
          if (container.childNodes.length >= 24) break;
        }
        root = container;
      } else {
        // Detached fetched document — mutate directly (zero extra DOMParser calls!)
        root.querySelectorAll('script, style, form, iframe, img, object, embed, rt, rp').forEach((n) => n.remove());
        const tbls = Array.from(root.querySelectorAll('table'));
        for (let i = 0; i < tbls.length; i++) {
          const tbl = tbls[i];
          const txt = tbl.textContent || '';
          if (
            txt.indexOf('優駿達の蹄跡TOP') !== -1 ||
            txt.indexOf('着順') !== -1 ||
            txt.indexOf('馬番') !== -1 ||
            txt.indexOf('馬名') !== -1 ||
            txt.indexOf('騎手') !== -1 ||
            txt.indexOf('調教師') !== -1 ||
            txt.indexOf('優勝馬') !== -1 ||
            txt.indexOf('施行年') !== -1 ||
            tbl.rows.length > 4
          ) {
            tbl.remove();
          }
        }
      }

      const lines = extractLinesWithoutRuby(root).slice(0, 12);
      const STOP_LINE_RE = /\d{4}\/\d{1,2}\/\d{1,2}|賞金|馬名をクリック|着順|馬番|枠順|優勝馬|施行年|頭数|動画/;
      const CELL_NOISE_RE = /^(?:\d+(?:着|番|頭|人)|[牡牝セ]\d+|\d+(?:\.\d+)?)$/;
      const GRADE_ONLY_RE = /^[\(（\s]*(?:(?:Jpn|J\.?G|G)[I123ⅠⅡⅢ]+|Listed|L|PrH)[\)）\s]*$/i;

      for (let i = 0; i < Math.min(lines.length, 6); i++) {
        const line = lines[i];
        if (STOP_LINE_RE.test(line)) break;
        if (GRADE_ONLY_RE.test(line)) continue;
        if (
          line.length >= 4 &&
          line.length <= 95 &&
          !JP_CHAR_RE.test(line) &&
          /[A-Za-z]{3,}/.test(line) &&
          LATIN_TITLE_RE.test(line) &&
          !IGNORE_EN_RE.test(line)
        ) {
          const nextLine = lines[i + 1] || '';
          const prevLine = lines[i - 1] || '';
          const validNext = JP_CHAR_RE.test(nextLine) && !CELL_NOISE_RE.test(nextLine);
          const validPrev = JP_CHAR_RE.test(prevLine) && !CELL_NOISE_RE.test(prevLine);
          if (validNext || validPrev) return line;
        }
      }
      return '';
    } catch {
      return '';
    }
  }

  function extractRubyEnglishHint(td) {
    const rtNodes = td.querySelectorAll('ruby rt');
    if (rtNodes.length === 0) return '';
    const rts = [];
    for (let i = 0; i < rtNodes.length; i++) {
      const t = rtNodes[i].textContent.replace(WS_RE, ' ').trim();
      if (t && /[A-Za-z]{2,}/.test(t) && !JP_CHAR_RE.test(t) && !/^class$/i.test(t)) rts.push(t);
    }
    return rts.join(' ').trim();
  }

  function buildEnNameFromRuby(td) {
    if (!td.querySelector('ruby')) return '';
    const clone = td.cloneNode(true);
    let hasEnglishRt = false;
    clone.querySelectorAll('ruby').forEach((ruby) => {
      const rt = ruby.querySelector('rt');
      const rtText = rt ? rt.textContent.trim() : '';
      if (rtText && /[A-Za-z]{2,}/.test(rtText) && !JP_CHAR_RE.test(rtText) && !/^class$/i.test(rtText)) {
        hasEnglishRt = true;
        ruby.replaceWith(document.createTextNode(` ${rtText} `));
      } else {
        ruby.querySelectorAll('rt, rp').forEach((n) => n.remove());
      }
    });
    if (!hasEnglishRt) return '';

    let text = toHalfWidth(clone.textContent).replace(WS_RE, ' ').trim();
    const prefixRules = [
      [/^香港\s*/, 'Hong Kong '],
      [/^英\s*/, 'British '],
      [/^仏\s*/, 'French '],
      [/^愛\s*/, 'Irish '],
      [/^独\s*/, 'German '],
      [/^伊\s*/, 'Italian '],
      [/^豪\s*/, 'Australian '],
      [/^米\s*/, 'American '],
      [/^ドバイ\s*/, 'Dubai '],
      [/^サウジ\s*/, 'Saudi ']
    ];
    for (let i = 0; i < prefixRules.length; i++) {
      if (prefixRules[i][0].test(text)) {
        text = text.replace(prefixRules[i][0], prefixRules[i][1]);
        break;
      }
    }

    if (/賞$/.test(text) && !/大賞$/.test(text)) {
      text = `Prix ${text.replace(/\s*賞$/, '')}`;
    } else {
      text = text
        .replace(/ステークス$/i, ' Stakes')
        .replace(/カップ$/i, ' Cup')
        .replace(/ハンデキャップ$/i, ' Handicap')
        .replace(/ハンデ$/i, ' Handicap')
        .replace(/トロフィー$/i, ' Trophy')
        .replace(/ダービー$/i, ' Derby')
        .replace(/オークス$/i, ' Oaks')
        .replace(/ギニー$/i, ' Guineas')
        .replace(/マイル$/i, ' Mile')
        .replace(/スプリント$/i, ' Sprint')
        .replace(/クラシック$/i, ' Classic')
        .replace(/プレート$/i, ' Plate')
        .replace(/チャレンジ$/i, ' Challenge')
        .replace(/メモリアル$/i, ' Memorial')
        .replace(/インターナショナル$/i, ' International')
        .replace(/ターフ$/i, ' Turf')
        .replace(/ダート$/i, ' Dirt')
        .replace(/大賞$/, ' Grand Prix')
        .replace(/\s*C$/i, ' Cup')
        .replace(/\s*S$/i, ' Stakes')
        .replace(/\s*H$/i, ' Handicap')
        .replace(/\s*T$/i, ' Trophy');
    }

    text = text.replace(WS_RE, ' ').trim();
    if (JP_CHAR_RE.test(text)) return '';
    return titleCase(text);
  }

  function applyRaceName(targetEl, originalJp, finalName, enHint) {
    if (!finalName || !targetEl) return;
    const displayName = finalName.indexOf('杯') !== -1 ? finalName.replace(/杯/g, '盃') : finalName;
    if (!targetEl.dataset.origJp) targetEl.dataset.origJp = originalJp;
    if (targetEl.textContent !== displayName) targetEl.textContent = displayName;
    if (!targetEl.title) {
      targetEl.title = enHint && enHint !== displayName
        ? `原日文名：${originalJp} / 英文：${enHint}`
        : `原日文名：${originalJp}`;
    }
  }

  const JP_TO_TRAD_MAP = {
    '杯': '盃', '歳': '歲', '竜': '龍', '栄': '榮', '浜': '濱', '沢': '澤', '桜': '櫻',
    '黒': '黑', '宝': '寶', '万': '萬', '国': '國', '広': '廣', '鉄': '鐵', '湾': '灣',
    '総': '總', '経': '經', '産': '產', '県': '縣', '区': '區', '辺': '邊', '厳': '嚴',
    '騨': '驒', '豊': '豐', '斎': '齋', '峡': '峽', '麦': '麥', '両': '兩', '戸': '戶',
    '穂': '穗', '営': '營', '彦': '彥', '弥': '彌', '学': '學', '寿': '壽', '剣': '劍',
    '奥': '奧', '摂': '攝', '芸': '藝', '実': '實', '証': '證', '変': '變', '戦': '戰',
    '覇': '霸', '奨': '獎', '励': '勵', '歓': '歡', '会': '會', '団': '團', '体': '體',
    '庁': '廳', '渓': '溪', '滝': '瀧', '温': '溫', '駅': '驛', '郷': '鄉', '湿': '濕',
    '塩': '鹽', '蔵': '藏', '浅': '淺', '瀬': '瀨', '狭': '狹', '軽': '輕', '亀': '龜',
    '桧': '檜', '芦': '蘆', '蛍': '螢', '讃': '讚', '壱': '壹', '対': '對', '隠': '隱',
    '参': '參', '関': '關', '観': '觀', '図': '圖', '聴': '聽', '声': '聲', '昼': '晝',
    '暁': '曉', '暦': '曆', '条': '條', '来': '來', '楽': '樂', '帰': '歸', '気': '氣',
    '浄': '淨', '満': '滿', '済': '濟', '灯': '燈', '焼': '燒', '独': '獨', '獣': '獸',
    '画': '畫', '発': '發', '礼': '禮', '禅': '禪', '稲': '稻', '絵': '繪', '続': '續',
    '緑': '綠', '縁': '緣', '縄': '繩', '脳': '腦', '薬': '藥', '虫': '蟲', '装': '裝',
    '覧': '覽', '訳': '譯', '読': '讀', '賛': '贊', '転': '轉', '酔': '醉', '釈': '釋',
    '雑': '雜', '霊': '靈', '静': '靜', '顕': '顯', '騒': '騷', '髪': '髮', '闘': '鬥',
    '黄': '黃', '黙': '默'
  };

  function toTradJpKanji(str) {
    return str.replace(/./g, (ch) => JP_TO_TRAD_MAP[ch] || ch);
  }

  function resolveJpKanjiRaceFallback(jpName) {
    if (!jpName || jpName.length > 22) return '';
    if (!/[\u4e00-\u9faf]/.test(jpName)) return '';
    const hw = toHalfWidth(jpName).replace(WS_RE, '').trim();
    if (/^(?:米|英|仏|愛|独|伊|豪|加|新|南ア|香港|澳門|マカオ|ドバイ|サウジ|カタール|韓国|シンガポール|チリ|ブラジル|アルゼンチン|ペルー|ウルグアイ|欧州|北米|南米)/.test(hw)) {
      return '';
    }
    const suffixMatch = hw.match(/^(.+?)(ステークス|カップ|ハンデキャップ|ハンデ|トロフィー|オープン|記念|杯|盃|特別|賞|大賞典|優駿|王冠|S|C|H|T|OP)$/);
    if (!suffixMatch) return '';
    const stem = suffixMatch[1];
    const suffix = suffixMatch[2];
    if (!stem || !/[\u4e00-\u9faf]/.test(stem)) return '';
    const stemCheck = stem
      .replace(KANJI_KATA_PARTICLE_RE, '$1')
      .replace(/(?:テレビ|ラジオ|スポーツ|ニッカン|サンケイ|デイリー|報知|日経|日刊|ダービー|オークス|スプリント|マイル|ジュニア|クラシック|チャレンジ|ステップ|トライアル|ジャンプ|サマー|スプリング|オータム|ウィンター|ホース|ターフ|ダート)/g, '');
    if (KATAKANA_RE.test(stemCheck)) return '';
    if (!/^[\u4e00-\u9faf0-9の]+$/.test(stemCheck)) return '';

    const suffixMap = {
      S: '錦標', ステークス: '錦標', C: '盃', カップ: '盃',
      H: '讓賽', ハンデ: '讓賽', ハンデキャップ: '讓賽',
      T: '錦標', トロフィー: '錦標', OP: '公開賽', オープン: '公開賽',
      杯: '盃', 盃: '盃', 記念: '紀念', 特別: '特別', 賞: '賞',
      大賞典: '大賞典', 優駿: '優駿', 王冠: '王冠'
    };
    const mappedSuffix = suffixMap[suffix] || suffix;
    let tradStem = stem
      .replace(/テレビ/g, '電視台')
      .replace(/ラジオ/g, '電台')
      .replace(/スポーツ/g, '體育')
      .replace(/ニッカン/g, '日刊')
      .replace(/サンケイ/g, '產經')
      .replace(/デイリー/g, '每日')
      .replace(/ダービー/g, '打吡')
      .replace(/オークス/g, '橡樹')
      .replace(/スプリント/g, '短途')
      .replace(/マイル/g, '一哩')
      .replace(/ジュニア/g, '新馬')
      .replace(/クラシック/g, '經典')
      .replace(/チャレンジ/g, '挑戰')
      .replace(/トライアル/g, '預賽')
      .replace(/ジャンプ/g, '跳欄')
      .replace(/サマー/g, '夏季')
      .replace(/スプリング/g, '春季')
      .replace(/オータム/g, '秋季')
      .replace(/ウィンター/g, '冬季')
      .replace(/ターフ/g, '草地')
      .replace(/ダート/g, '泥地')
      .replace(/2歳/g, '兩歲')
      .replace(/3歳/g, '三歲')
      .replace(/4歳/g, '四歲')
      .replace(/の/g, '之');
    tradStem = toTradJpKanji(tradStem);
    const result = `${tradStem}${mappedSuffix}`;
    return result !== jpName ? result : '';
  }

  function resolveFinalRaceName(jpText, enName) {
    const hkjcFromEn = lookupHkjcByEn(enName);
    if (hkjcFromEn) return hkjcFromEn;
    if (!hasKatakana(jpText)) return '';
    return enName || '';
  }

  const LEAD_AFFIX_RE = /^(?:\d{4}年?\s*|(?:G[I123ⅠⅡⅢ]+|Jpn[I123ⅠⅡⅢ]+)[・\s]+)/;
  const TRAIL_AFFIX_RE = /(?:\s*[\(（](?:(?:米|英|仏|愛|独|伊|豪|加|新|南ア|香|日|亜|伯|智|秘|宇|SA|NZ|UAE)?\s*(?:G[I123ⅠⅡⅢ]+|Jpn[I123ⅠⅡⅢ]+|L|PrH|NHF|障碍|障害|芝|ダート|ダ)|\d+回|\d+連覇|連覇|\d+勝|廃止|休止)[\)）]|\s*(?:18|19|20)\d{2}年?|\s*['’]\d{2}|\s*\d+回|\s*\d+連覇|\s*連覇|\s*\d+勝|\s*\d+着|\s*×\d+|\s*優勝|\s*制覇|\s*など|\s*ほか|\s*他|\s*等)$/;
  const COUNTRY_LABELS = {
    米: { zh: '美', en: 'USA', zhRe: /美國|北美|USA/ },
    英: { zh: '英', en: 'GB', zhRe: /英國|英皇|葉森|雅士谷|古活|GB|UK/ },
    仏: { zh: '法', en: 'FR', zhRe: /法國|FR/ },
    愛: { zh: '愛', en: 'IRE', zhRe: /愛爾蘭|IRE/ },
    独: { zh: '德', en: 'GER', zhRe: /德國|GER/ },
    伊: { zh: '意', en: 'ITY', zhRe: /意大利|義大利|ITY/ },
    豪: { zh: '澳', en: 'AUS', zhRe: /澳洲|澳大利亞|維多利亞|悉尼|墨爾本|AUS/ },
    加: { zh: '加', en: 'CAN', zhRe: /加拿大|CAN/ },
    南ア: { zh: '南非', en: 'SAF', zhRe: /南非|SAF/ },
    SA: { zh: '南非', en: 'SAF', zhRe: /南非|SAF/ },
    ＳＡ: { zh: '南非', en: 'SAF', zhRe: /南非|SAF/ },
    NZ: { zh: '紐', en: 'NZ', zhRe: /紐西蘭|新西蘭|NZ/ },
    ＮＺ: { zh: '紐', en: 'NZ', zhRe: /紐西蘭|新西蘭|NZ/ }
  };

  function translateRaceTextWithAffixes(rawText, enHint, rh2Map, allowStem) {
    if (!rawText || !JP_CHAR_RE.test(rawText)) return '';
    const trimmed = rawText.trim();
    const directHit = lookupHkjcByJp(trimmed, allowStem) || lookupFallbackEnByJp(trimmed);
    if (directHit && directHit !== trimmed) return directHit;

    const outerParen = trimmed.match(/^(.+?)([（(])([^）)]+)([）)])$/);
    if (outerParen && /[、，,/／]/.test(outerParen[3])) {
      const innerParts = outerParen[3].split(/([、，,/／]+)/);
      let innerChanged = false;
      const innerMapped = innerParts.map((seg, idx) => {
        if (idx % 2 === 1) return seg;
        const c = seg.trim();
        if (!c || !JP_CHAR_RE.test(c)) return seg;
        const r = translateRaceTextWithAffixes(c, '', rh2Map, allowStem);
        if (r && r !== c) {
          innerChanged = true;
          return seg.replace(c, r);
        }
        return seg;
      });
      if (innerChanged) {
        return `${outerParen[1]}${outerParen[2]}${innerMapped.join('')}${outerParen[4]}`;
      }
    }

    let prefix = '';
    let core = trimmed;
    let suffix = '';
    for (let i = 0; i < 4; i++) {
      const lm = core.match(LEAD_AFFIX_RE);
      if (!lm) break;
      prefix += lm[0];
      core = core.slice(lm[0].length).trim();
    }
    for (let i = 0; i < 4; i++) {
      const tm = core.match(TRAIL_AFFIX_RE);
      if (!tm) break;
      suffix = tm[0] + suffix;
      core = core.slice(0, core.length - tm[0].length).trim();
    }
    if (!core || !JP_CHAR_RE.test(core)) return '';

    let resolved =
      lookupHkjcByJp(core, allowStem) ||
      lookupFallbackEnByJp(core) ||
      resolveGenericClassRaceName(core);
    if (!resolved && core === 'エクリプス賞' && !/年度|最優秀|特別|功労|受賞/.test(trimmed) && !/\/(?:hyousyou|eclipse_a)/i.test(PATHNAME)) {
      resolved = '日蝕錦標';
    }
    if (!resolved && enHint) {
      resolved = resolveFinalRaceName(core, enHint);
    }
    if (!resolved && rh2Map) {
      const rh2En = rh2Map[core] || rh2Map[normalizeJpRaceKey(core)];
      if (rh2En) resolved = resolveFinalRaceName(core, rh2En);
    }
    if (!resolved) {
      const countryPrefixMatch = core.match(/^(米|英|仏|愛|独|伊|豪|加|南ア|SA|ＳＡ|NZ|ＮＺ)([ァ-ヶー0-9A-Za-z].+)$/);
      const countrySuffixMatch = !countryPrefixMatch
        ? core.match(/^(.+?)[（(](米|英|仏|愛|独|伊|豪|加|南ア|SA|ＳＡ|NZ|ＮＺ)[）)]$/)
        : null;
      if (countryPrefixMatch || countrySuffixMatch) {
        const cKey = countryPrefixMatch ? countryPrefixMatch[1] : countrySuffixMatch[2];
        const baseCore = (countryPrefixMatch ? countryPrefixMatch[2] : countrySuffixMatch[1]).trim();
        const rh2BaseEn = rh2Map ? (rh2Map[baseCore] || rh2Map[normalizeJpRaceKey(baseCore)]) : '';
        const baseResolved =
          lookupHkjcByJp(baseCore, allowStem) ||
          lookupFallbackEnByJp(baseCore) ||
          resolveGenericClassRaceName(baseCore) ||
          (rh2BaseEn ? resolveFinalRaceName(baseCore, rh2BaseEn) : '');
        if (baseResolved && baseResolved !== baseCore) {
          const meta = COUNTRY_LABELS[cKey];
          if (meta && !meta.zhRe.test(baseResolved)) {
            resolved = /[\u4e00-\u9fff]/.test(baseResolved)
              ? `${baseResolved}（${meta.zh}）`
              : `${baseResolved} (${meta.en})`;
          } else {
            resolved = baseResolved;
          }
        }
      }
    }
    if (!resolved) {
      resolved = resolveJpKanjiRaceFallback(core);
    }
    if (!resolved || resolved === core) return '';
    const sepSuffix = suffix && /^\d{4}/.test(suffix.trim()) && !/^\s/.test(suffix) ? ` ${suffix}` : suffix;
    return `${prefix}${resolved}${sepSuffix}`.trim();
  }

  function replaceLinkWithLineBreaks(a, rh2Map) {
    if (!a.querySelector('br')) return false;
    const lines = extractLinesWithoutRuby(a);
    if (lines.length === 0) return false;

    const jpLines = [];
    let enLine = '';
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (JP_CHAR_RE.test(l)) {
        jpLines.push(l);
      } else if (!enLine && /[A-Za-z]{3,}/.test(l) && LATIN_TITLE_RE.test(l) && !IGNORE_EN_RE.test(l)) {
        enLine = l;
      }
    }
    if (jpLines.length === 0) return false;

    const jpJoined = jpLines.join('');
    const hkjc =
      lookupHkjcByJp(jpJoined, false) ||
      lookupHkjcByJp(jpLines[0], false) ||
      lookupHkjcByEn(enLine);

    if (hkjc) {
      if (enLine) {
        a.textContent = '';
        a.appendChild(document.createTextNode(hkjc));
        a.appendChild(document.createElement('br'));
        a.appendChild(document.createTextNode(enLine));
      } else {
        a.textContent = hkjc;
      }
      if (!a.title) a.title = enLine ? `原日文名：${jpJoined} / 英文：${enLine}` : `原日文名：${jpJoined}`;
      a.dataset.hkjcDone = '1';
      return true;
    }

    const fallbackEn =
      lookupFallbackEnByJp(jpJoined) ||
      lookupFallbackEnByJp(jpLines[0]) ||
      resolveGenericClassRaceName(jpJoined) ||
      (hasKatakana(jpJoined) && enLine ? enLine : '');

    if (fallbackEn) {
      a.textContent = fallbackEn;
      if (!a.title) a.title = `原日文名：${jpJoined}`;
      a.dataset.hkjcDone = '1';
      return true;
    }

    if (rh2Map) {
      const rh2En = rh2Map[jpJoined] || rh2Map[normalizeJpRaceKey(jpJoined)];
      if (rh2En) {
        const finalName = resolveFinalRaceName(jpJoined, rh2En);
        if (finalName) {
          a.textContent = finalName;
          if (!a.title) a.title = `原日文名：${jpJoined} / 英文：${rh2En}`;
          a.dataset.hkjcDone = '1';
          return true;
        }
      }
    }
    return false;
  }

  function resolveCourseDisambig(origCourse, isJpCourse, rawJp, curText) {
    if (!origCourse && !isJpCourse) return '';
    const rNorm = normalizeJpRaceKey(rawJp);
    const eNorm = normalizeEnRaceKey(curText || '');
    if (origCourse) {
      const disambigFn = COURSE_DISAMBIG_RULES.get(origCourse);
      if (disambigFn) {
        const hit = disambigFn(rNorm, eNorm, curText || '');
        if (hit) return hit;
      }
    }
    if (isJpCourse && (rNorm === 'ペガサスS' || eNorm === 'pegasus stakes')) {
      return '飛馬錦標';
    }
    if (isJpCourse && (rNorm === 'サフアイヤS' || rNorm === 'サフアイアS')) {
      return '藍寶石錦標';
    }
    if (isJpCourse && (rNorm === 'アルゼンチンJCC' || rNorm === 'アルゼンチンジョッキークラブC')) {
      return '阿根廷賽馬會盃';
    }
    return '';
  }

  function detectPageCourseContext() {
    if (/\/rh1\.html$/i.test(PATHNAME)) {
      return { pageCourse: '', isJpPage: true };
    }
    let courseKeys = null;
    for (let i = 0; i < ALL_TABLES.length; i++) {
      const tbl = ALL_TABLES[i];
      if (navTables.has(tbl) || tbl.rows.length > 3) continue;
      const txt = getTextWithoutRuby(tbl);
      if (!txt || txt.indexOf('着順') !== -1) continue;
      for (const jpC of JP_COURSES) {
        if (txt.indexOf(`${jpC}競馬場`) !== -1 || new RegExp(`${jpC}\\d+R`).test(txt)) {
          return { pageCourse: normalizeCourseKey(jpC), isJpPage: true };
        }
      }
      if (txt.indexOf('競馬場') !== -1 || /\d+R/.test(txt)) {
        if (!courseKeys) {
          courseKeys = [...Object.keys(HKJC_COURSE_MAP), ...Object.keys(FALLBACK_EN_COURSE_MAP)]
            .filter((k) => k.length >= 2 && k !== 'ダービー');
        }
        for (let k = 0; k < courseKeys.length; k++) {
          const jpCourse = courseKeys[k];
          if (txt.indexOf(`${jpCourse}競馬場`) !== -1 || (txt.indexOf(jpCourse) !== -1 && new RegExp(`${jpCourse}\\d+R`).test(txt))) {
            return { pageCourse: normalizeCourseKey(jpCourse), isJpPage: false };
          }
        }
      }
      if (/本賞金.*万円/.test(txt)) {
        return { pageCourse: '', isJpPage: true };
      }
    }
    return { pageCourse: '', isJpPage: false };
  }

  function translateRaceWithPageContext(rawText, enHint, rh2Map, pageCtx, allowStem) {
    const base = translateRaceTextWithAffixes(rawText, enHint, rh2Map, allowStem);
    if (!pageCtx || (!pageCtx.pageCourse && !pageCtx.isJpPage)) return base;
    const trimmed = (rawText || '').trim();
    const trailM = trimmed.match(/(\s*[\(（](?:廃止|休止|\d+回|G[I123ⅠⅡⅢ]+|Jpn[I123ⅠⅡⅢ]+|L)[\)）]|\s*(?:18|19|20)\d{2}年?)$/);
    const core = trailM ? trimmed.slice(0, trimmed.length - trailM[0].length).trim() : trimmed;
    const disambig = resolveCourseDisambig(pageCtx.pageCourse, pageCtx.isJpPage, core, base || core);
    if (disambig) {
      const suffix = trailM ? trailM[0] : '';
      const sepSuffix = suffix && /^\d{4}/.test(suffix.trim()) && !/^\s/.test(suffix) ? ` ${suffix}` : suffix;
      return `${disambig}${sepSuffix}`.trim();
    }
    return base;
  }

  function stripDuplicatePrefixBeforeEl(el, translated) {
    if (!el || !translated) return;
    const prev = el.previousSibling;
    if (!prev || prev.nodeType !== 3 || !prev.nodeValue) return;
    const m = prev.nodeValue.match(/^(.*?)([^\s　]+)(\s*)$/);
    if (!m || m[2].length < 2) return;
    const tradToken = toTradJpKanji(m[2]);
    if (tradToken === translated || translated.startsWith(tradToken)) {
      prev.nodeValue = m[1];
    }
  }

  function replaceRacePageHeaderAndTitle(rh2Map, pageCtx) {
    if (IS_RH2_PAGE || IS_HORSE_DIR_PAGE || isHorseProfilePage()) return;

    const pageEnTitle = extractEnglishTitleFromRacePage(document, true);
    const pageHkjcFromEn = lookupHkjcByEn(pageEnTitle);

    const headerBigs = document.querySelectorAll('table big, h1, h2, h3');
    for (let i = 0; i < headerBigs.length; i++) {
      const el = headerBigs[i];
      if (isNavMenuElement(el) || el.dataset.hkjcDone === '1') continue;
      const tbl = el.closest('table');
      if (tbl && (tbl.rows.length > 3 || tbl.textContent.indexOf('着順') !== -1)) continue;

      const leadNodes = [];
      let leadText = '';
      for (let child = el.firstChild; child; child = child.nextSibling) {
        if (child.nodeType === 3) {
          leadNodes.push(child);
          leadText += child.nodeValue;
        } else if (child.nodeType === 1 && child.tagName === 'BR') {
          leadNodes.push(child);
        } else {
          break;
        }
      }
      while (leadNodes.length > 0 && leadNodes[leadNodes.length - 1].nodeType === 1 && leadNodes[leadNodes.length - 1].tagName === 'BR') {
        leadNodes.pop();
      }
      const combined = leadText.replace(WS_RE, '').trim();
      if (combined && JP_CHAR_RE.test(combined)) {
        const translated = translateRaceWithPageContext(combined, pageEnTitle, rh2Map, pageCtx, false);
        if (translated && translated !== combined) {
          for (let j = 0; j < leadNodes.length; j++) leadNodes[j].remove();
          el.insertBefore(document.createTextNode(`${translated} `), el.firstChild);
          stripDuplicatePrefixBeforeEl(el, translated);
          if (!el.title) el.title = `原日文名：${combined}`;
          el.dataset.hkjcDone = '1';
        }
      }
    }

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let courseEntries = null;
    let appliedPageHkjc = false;
    let node;
    const headerNodes = [];
    while ((node = walker.nextNode())) {
      const parent = node.parentElement;
      if (!parent) continue;
      const tag = parent.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'RT' || tag === 'RP') continue;
      if (isNavMenuElement(parent)) continue;
      const val = node.nodeValue;
      if (!val || !JP_CHAR_RE.test(val)) continue;
      if (parent.closest('[data-hkjc-done="1"]')) continue;
      const parentTable = parent.closest('table');
      const inHeadingOrHeaderBox =
        tag === 'H1' || tag === 'H2' || tag === 'H3' ||
        parent.closest('h1, h2, h3') ||
        (parentTable && parentTable.rows.length <= 3 && parentTable.textContent.indexOf('着順') === -1);
      if (inHeadingOrHeaderBox) headerNodes.push(node);
    }

    for (let i = 0; i < headerNodes.length; i++) {
      const tn = headerNodes[i];
      const trimmed = tn.nodeValue.trim();
      if (!trimmed) continue;

      const m = trimmed.match(/^(.+?)(\s*[\(（](?:G[I123ⅠⅡⅢ]+|Jpn[I123ⅠⅡⅢ]+|L|PrH)[\)）])?$/);
      if (m) {
        const baseJp = m[1].trim();
        const directHit = lookupHkjcByJp(baseJp, false) || lookupFallbackEnByJp(baseJp);
        const canUsePageFallback =
          !directHit &&
          !appliedPageHkjc &&
          pageHkjcFromEn &&
          baseJp.length >= 3 &&
          baseJp.length <= 40 &&
          !/着|賞金|歳|米|m|R|USD|HKD|EUR|GBP|AUD|JPY|万|円|ドル|ポンド|ユーロ|頭|芝|ダート|左|右|直|[/]|\d{4}/.test(baseJp);
        const hkjc = directHit || (canUsePageFallback ? pageHkjcFromEn : '');
        if (hkjc && hkjc !== baseJp) {
          tn.nodeValue = tn.nodeValue.replace(baseJp, hkjc);
          if (canUsePageFallback) appliedPageHkjc = true;
          continue;
        }
      }

      if (hasKatakana(trimmed)) {
        const box = tn.parentElement && tn.parentElement.closest('td, p, div, center, h1, h2, h3');
        const boxText = box ? box.textContent : trimmed;
        const isCourseContext =
          boxText.indexOf('競馬場') !== -1 ||
          /\d{4}[./]\s*\d{1,2}[./]\s*\d{1,2}|R\s|ダート|ハロン/.test(boxText);

        if (isCourseContext) {
          // Case 1: "<ruby>デルマー<rt>Del Mar</rt></ruby>競馬場" (when another extension wraps course in <ruby>)
          if (tn.parentElement && tn.parentElement.tagName === 'RUBY') {
            const ruby = tn.parentElement;
            const mappedRuby = resolveCourseName(null, trimmed);
            if (mappedRuby && mappedRuby !== trimmed) {
              ruby.replaceWith(document.createTextNode(mappedRuby));
              continue;
            }
          }

          // Case 2: "<katakana>競馬場" (e.g. "米・サンタアニタパーク競馬場", "デルマー競馬場")
          let updated = tn.nodeValue.replace(/([・･]?)([\u30A1-\u30FA\u30FC・･]+)競馬場/g, (full, leadDot, kana) => {
            const mapped = resolveCourseName(null, kana);
            return mapped ? `${leadDot}${mapped}競馬場` : full;
          });

          // Case 3: Date/race-number header lines with course names not followed by 競馬場
          if (updated === tn.nodeValue && /\d{4}[./]\s*\d{1,2}[./]\s*\d{1,2}|R\s/.test(trimmed)) {
            if (!courseEntries) {
              courseEntries = Object.entries({ ...FALLBACK_EN_COURSE_MAP, ...HKJC_COURSE_MAP })
                .filter(([k]) => k.length >= 2 && k !== 'ダービー')
                .sort((a, b) => b[0].length - a[0].length);
            }
            for (let j = 0; j < courseEntries.length; j++) {
              const [jpCourse, mappedCourse] = courseEntries[j];
              if (updated.indexOf(jpCourse) !== -1) {
                updated = updated.split(jpCourse).join(mappedCourse);
              }
            }
          }

          if (updated !== tn.nodeValue) tn.nodeValue = updated;
        }
      }
    }

    if (document.title) {
      const titleClean = document.title.trim();
      const translatedTitle =
        translateRaceWithPageContext(titleClean, pageEnTitle, rh2Map, pageCtx, false) ||
        pageHkjcFromEn ||
        (hasKatakana(titleClean) ? pageEnTitle : '');
      if (translatedTitle && translatedTitle !== titleClean) {
        document.title = translatedTitle;
      }
    }
  }

  function isInNonRaceColumn(el) {
    const td = el && el.closest ? el.closest('td, th') : null;
    if (!td) return false;
    const tr = td.parentElement;
    const table = td.closest('table');
    if (!tr || !table) return false;
    if (pedigreeTables.has(table)) return true;

    const colIdx = getCellVisualCol(tr, td);
    if (tr.cells.length >= 2 && colIdx >= 1) {
      const rowLabel = getTextWithoutRuby(tr.cells[0]).replace(WS_RE, '');
      if (NON_RACE_PROFILE_ROW_RE.test(rowLabel)) return true;
    }

    const { nonRaceCols, raceCols } = getTableColInfo(table);
    if (nonRaceCols.has(colIdx)) return true;
    // Inside a horse record table, only translate links located inside confirmed race-name columns
    if (isHorseRecordTable(table) && raceCols.size > 0 && !raceCols.has(colIdx)) return true;
    return false;
  }

  function enqueueRaceUrlFetch(href, el, jpText, origTitleText, suffix, urlCache, pendingFetches) {
    if (!href || !urlCache || !pendingFetches) return false;
    let urlObj;
    try {
      urlObj = new URL(href, location.href);
    } catch {
      return false;
    }
    if (urlObj.origin !== location.origin || !/\.html?$/i.test(urlObj.pathname)) return false;
    if (HORSE_DIR_PAGE_RE.test(urlObj.pathname)) return false;
    const cacheKey = urlObj.pathname;
    if (Object.prototype.hasOwnProperty.call(urlCache, cacheKey)) {
      const cachedEn = urlCache[cacheKey];
      const finalName = resolveFinalRaceName(jpText, cachedEn);
      if (finalName) {
        const display = suffix ? `${finalName}${suffix}` : finalName;
        if (suffix) {
          el.textContent = display;
          if (!el.title) el.title = `原日文：${origTitleText}`;
        } else {
          applyRaceName(el, jpText, display, cachedEn);
        }
        el.dataset.hkjcDone = '1';
      }
      return true;
    }
    let list = pendingFetches.get(cacheKey);
    if (!list) {
      list = [];
      pendingFetches.set(cacheKey, list);
    }
    list.push({ el, jpText, fullUrl: urlObj.href, suffix });
    return true;
  }

  function replaceStandaloneRaceLinks(rh2Map, urlCache, pendingFetches, pageCtx, unresolvedItems, rh2Fresh) {
    if (IS_RH2_PAGE || IS_HORSE_DIR_PAGE) return;

    const links = document.querySelectorAll('a[href]');
    for (let i = 0; i < links.length; i++) {
      const a = links[i];
      if (a.dataset.hkjcDone === '1') continue;
      if (isNavMenuElement(a) || isInNonRaceColumn(a)) continue;

      if (a.querySelector('br') && replaceLinkWithLineBreaks(a, rh2Map)) {
        continue;
      }

      const jpText = getTextWithoutRuby(a);
      if (!jpText || !JP_CHAR_RE.test(jpText)) continue;

      const backMatch = jpText.match(/^(.+?)(歴代勝ち馬一覧へ戻る)$/);
      if (backMatch) {
        const racePart = backMatch[1].trim();
        const suffix = backMatch[2];
        const rh2En = rh2Map ? (rh2Map[racePart] || rh2Map[normalizeJpRaceKey(racePart)] || '') : '';
        const disambig = pageCtx ? resolveCourseDisambig(pageCtx.pageCourse, pageCtx.isJpPage, racePart, '') : '';
        const resolved = disambig || lookupHkjcByJp(racePart, false) || lookupFallbackEnByJp(racePart) || resolveFinalRaceName(racePart, rh2En);
        if (resolved) {
          a.textContent = `${resolved}${suffix}`;
          a.dataset.hkjcDone = '1';
          if (!a.title) a.title = `原日文：${jpText}`;
          continue;
        }
        if (hasKatakana(racePart)) {
          if (unresolvedItems && !rh2Fresh) {
            unresolvedItems.push({ kind: 'backLink', a, racePart, jpText, suffix, href: a.getAttribute('href') });
          } else {
            enqueueRaceUrlFetch(a.getAttribute('href'), a, racePart, jpText, suffix, urlCache, pendingFetches);
          }
        }
        continue;
      }

      if (RACE_BACK_NAV_RE.test(jpText)) continue;

      const directTranslated = translateRaceWithPageContext(jpText, '', rh2Map, pageCtx, false);
      if (directTranslated) {
        const target = resolveInlineTextTarget(a);
        applyRaceName(target, jpText, directTranslated, '');
        a.dataset.hkjcDone = '1';
        target.dataset.hkjcDone = '1';
      }
    }
  }

  function replaceOnRh2Page() {
    const links = document.querySelectorAll('td a[href]');
    for (let i = 0; i < links.length; i++) {
      const a = links[i];
      if (a.dataset.hkjcDone === '1' || isNavMenuElement(a)) continue;
      if (a.querySelector('br') && replaceLinkWithLineBreaks(a, null)) continue;
      const jpText = getTextWithoutRuby(a);
      if (!jpText || !JP_CHAR_RE.test(jpText)) continue;
      const translated = translateRaceTextWithAffixes(jpText, '', null, true);
      if (translated) {
        applyRaceName(a, jpText, translated, '');
        a.dataset.hkjcDone = '1';
      }
    }
  }

  function translateRaceListText(raw, rh2Map) {
    if (!raw || !JP_CHAR_RE.test(raw)) return { changed: false, text: raw };
    const trimmedRaw = raw.trim();
    if (/[/／]/.test(trimmedRaw) && !/[、。，,\n]/.test(trimmedRaw)) {
      const fullHit = translateRaceTextWithAffixes(trimmedRaw, '', rh2Map, false);
      if (fullHit && fullHit !== trimmedRaw) {
        const lead = raw.match(/^\s*/)[0];
        const trail = raw.match(/\s*$/)[0];
        return { changed: true, text: `${lead}${fullHit}${trail}` };
      }
    }
    let changed = false;
    const withParens = raw.replace(/([（(])([^（）()]+)([）)])/g, (full, open, inner, close) => {
      if (!JP_CHAR_RE.test(inner)) return full;
      if (/^(?:(?:米|英|仏|愛|独|伊|豪|加|新|南ア|香|日|亜|伯|智|秘|宇|SA|NZ|UAE)?\s*(?:G[I123ⅠⅡⅢ]+|Jpn[I123ⅠⅡⅢ]+|L|PrH|NHF|障碍|障害|芝|ダート|ダ)|\d+回|\d+連覇|連覇|\d+勝|分割\d+|米|英|仏|愛|独|伊|豪|加|南ア|SA|ＳＡ|NZ|ＮＺ)$/.test(inner.trim())) {
        return full;
      }
      const sub = translateRaceListText(inner, rh2Map);
      if (sub.changed) {
        changed = true;
        return `${open}${sub.text}${close}`;
      }
      return full;
    });
    const segs = withParens.split(/([、。，,\n]+)/);
    const mapped = segs.map((seg, idx) => {
      if (idx % 2 === 1) return seg;
      const lead = seg.match(/^\s*/)[0];
      const trail = seg.match(/\s*$/)[0];
      const core = seg.trim();
      if (!core || !JP_CHAR_RE.test(core)) return seg;
      const res = translateRaceTextWithAffixes(core, '', rh2Map, false);
      if (res && res !== core) {
        changed = true;
        return `${lead}${res}${trail}`;
      }
      if (/(?<!\d)[/／](?!\d)/.test(core)) {
        const subSegs = core.split(/((?<!\d)[/／](?!\d))/);
        let subChanged = false;
        const subMapped = subSegs.map((s, si) => {
          if (si % 2 === 1) return s;
          const sc = s.trim();
          if (!sc || !JP_CHAR_RE.test(sc)) return s;
          const sr = translateRaceTextWithAffixes(sc, '', rh2Map, false);
          if (sr && sr !== sc) {
            subChanged = true;
            return s.replace(sc, sr);
          }
          return s;
        });
        if (subChanged) {
          changed = true;
          return `${lead}${subMapped.join('')}${trail}`;
        }
      }
      return seg;
    });
    return { changed, text: mapped.join('') };
  }

  function replaceOverviewPlainRaceCells(rh2Map) {
    if (IS_HORSE_DIR_PAGE) return;

    for (let t = 0; t < ALL_TABLES.length; t++) {
      const table = ALL_TABLES[t];
      if (navTables.has(table) || isHorseRecordTable(table) || pedigreeTables.has(table)) continue;
      if (table.rows.length <= 3 && table.querySelector('big, center')) continue;

      const skipCols = new Set();
      const raceCols = new Set();
      const maxHr = Math.min(table.rows.length, 3);
      for (let hr = 0; hr < maxHr; hr++) {
        const hRow = table.rows[hr];
        if (!hRow) continue;
        // Only treat rows after row 0 as header rows if they look like actual headers (TH / silver bg)
        if (hr > 0) {
          const firstCell = hRow.cells[0];
          const isHeaderRow =
            (firstCell && firstCell.tagName === 'TH') ||
            hRow.bgColor === 'silver' ||
            hRow.getAttribute('bgcolor') === 'silver';
          if (!isHeaderRow) break;
        }
        let col = 0;
        for (let idx = 0; idx < hRow.cells.length; idx++) {
          const cell = hRow.cells[idx];
          const cs = cell.colSpan || 1;
          if (cs === 1) {
            const hText = getTextWithoutRuby(cell).replace(WS_RE, '');
            if (RACE_HEADER_RE.test(hText)) {
              raceCols.add(col);
              skipCols.delete(col);
            } else if (!raceCols.has(col) && SKIP_OVERVIEW_HEADER_RE.test(hText)) {
              skipCols.add(col);
            }
          }
          col += cs;
        }
      }

      const rows = table.rows;
      for (let r = 0; r < rows.length; r++) {
        const row = rows[r];
        const cells = row.cells;
        if (cells.length >= 2) {
          const rowLabel = getTextWithoutRuby(cells[0]).replace(WS_RE, '');
          if (NON_RACE_PROFILE_ROW_RE.test(rowLabel)) continue;
        }
        let col = 0;
        for (let c = 0; c < cells.length; c++) {
          const td = cells[c];
          const cs = td.colSpan || 1;
          const curCol = col;
          col += cs;
          if (skipCols.has(curCol) || td.dataset.hkjcDone === '1') continue;
          if (td.querySelector('table')) continue;

          if (td.querySelector('a[href], big, small, font, b, center, strong, em, h1, h2, h3, h4')) {
            const walker = document.createTreeWalker(td, NodeFilter.SHOW_TEXT);
            const tnodes = [];
            let n;
            while ((n = walker.nextNode())) {
              const p = n.parentElement;
              if (!p || p.closest('a[href], rt, rp, [data-hkjc-done="1"]')) continue;
              if (n.nodeValue && JP_CHAR_RE.test(n.nodeValue)) tnodes.push(n);
            }
            for (let k = 0; k < tnodes.length; k++) {
              const tn = tnodes[k];
              if (tn.nodeValue.length > 2000) continue;
              const out = translateRaceListText(tn.nodeValue, rh2Map);
              if (out.changed) tn.nodeValue = out.text;
            }
            continue;
          }

          const hasBr = !!td.querySelector('br');
          const jpText = hasBr
            ? extractLinesWithoutRuby(td).join('\n')
            : getTextWithoutRuby(td);
          const hasSep = /[、。，,\n\/／]/.test(jpText);
          const maxLen = hasSep ? 2000 : 90;
          if (!jpText || !JP_CHAR_RE.test(jpText) || jpText.length > maxLen) continue;

          const single = !hasSep ? translateRaceTextWithAffixes(jpText, '', rh2Map, false) : '';
          if (single) {
            applyRaceName(td, jpText, single, '');
            td.dataset.hkjcDone = '1';
            continue;
          }

          if (hasSep) {
            const out = translateRaceListText(jpText, rh2Map);
            if (out.changed) {
              if (hasBr) {
                const lines = out.text.split('\n');
                td.textContent = '';
                for (let li = 0; li < lines.length; li++) {
                  if (li > 0) td.appendChild(document.createElement('br'));
                  td.appendChild(document.createTextNode(lines[li]));
                }
                if (!td.title) td.title = `原日文名：${jpText}`;
              } else {
                applyRaceName(td, jpText, out.text, '');
              }
              td.dataset.hkjcDone = '1';
            }
          }
        }
      }
    }
  }

  function replaceStallionProgenyAndNotes(rh2Map) {
    if (IS_RH2_PAGE || IS_HORSE_DIR_PAGE) return;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const tnodes = [];
    let node;
    while ((node = walker.nextNode())) {
      const p = node.parentElement;
      if (!p) continue;
      const tag = p.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'RT' || tag === 'RP' || tag === 'TITLE' || tag === 'TEXTAREA') continue;
      const val = node.nodeValue;
      if (!val || val.length > 2000 || !hasKatakana(val)) continue;
      if (p.closest('a[href], table, [data-hkjc-done="1"]')) continue;
      tnodes.push(node);
    }
    for (let i = 0; i < tnodes.length; i++) {
      const out = translateRaceListText(tnodes[i].nodeValue, rh2Map);
      if (out.changed) tnodes[i].nodeValue = out.text;
    }
  }

  function replaceUpdateHistoryRaces(rh2Map) {
    if (!hasUpdateHistoryLabels()) return;
    const LABEL_RE = /(?:レース結果|歴代勝ち馬(?:一覧)?)[：:]/;
    const BLOCK_TAGS = new Set(['BR', 'P', 'DIV', 'TABLE', 'HR', 'UL', 'OL', 'LI']);

    function nodeCleanText(node) {
      if (node.nodeType === 3) return node.nodeValue || '';
      if (node.nodeType === 1) {
        const tag = node.tagName;
        if (tag === 'RT' || tag === 'RP' || tag === 'SCRIPT' || tag === 'STYLE') return '';
        return getTextWithoutRuby(node);
      }
      return '';
    }

    function replaceInlineChunkRange(chunkNodes, startOffset, originalText, translatedText) {
      let cursor = 0;
      const toRemove = [];
      let anchorParent = null;
      let insertBeforeNode = null;

      for (let i = 0; i < chunkNodes.length; i++) {
        const node = chunkNodes[i];
        const txt = nodeCleanText(node);
        const nodeStart = cursor;
        const nodeEnd = cursor + txt.length;
        cursor = nodeEnd;

        if (nodeEnd <= startOffset) continue;
        if (!anchorParent) anchorParent = node.parentNode;

        if (node.nodeType === 3 && nodeStart < startOffset) {
          node.nodeValue = node.nodeValue.slice(0, startOffset - nodeStart);
          insertBeforeNode = node.nextSibling;
        } else {
          insertBeforeNode = node.nextSibling;
          toRemove.push(node);
        }
      }

      if (!anchorParent) return;
      const span = document.createElement('span');
      span.textContent = translatedText;
      span.title = `原日文名：${originalText}`;
      span.dataset.hkjcDone = '1';
      anchorParent.insertBefore(span, insertBeforeNode);
      for (let i = 0; i < toRemove.length; i++) toRemove[i].remove();
    }

    function processContainer(container) {
      const children = Array.from(container.childNodes);
      const lines = [];
      let currentLine = [];
      for (let i = 0; i < children.length; i++) {
        const child = children[i];
        if (child.nodeType === 1 && BLOCK_TAGS.has(child.tagName)) {
          if (currentLine.length > 0) {
            lines.push(currentLine);
            currentLine = [];
          }
        } else {
          currentLine.push(child);
        }
      }
      if (currentLine.length > 0) lines.push(currentLine);

      for (let li = 0; li < lines.length; li++) {
        const lineNodes = lines[li];
        const lineText = lineNodes.map(nodeCleanText).join('');
        if (!LABEL_RE.test(lineText)) continue;

        const chunks = [];
        let curChunk = [];
        for (let i = 0; i < lineNodes.length; i++) {
          const node = lineNodes[i];
          if (node.nodeType === 1 && node.tagName === 'A') {
            if (curChunk.length > 0) {
              chunks.push(curChunk);
              curChunk = [];
            }
          } else {
            curChunk.push(node);
          }
        }
        if (curChunk.length > 0) chunks.push(curChunk);

        for (let ci = 0; ci < chunks.length; ci++) {
          const chunk = chunks[ci];
          if (chunk.some((n) => n.nodeType === 1 && n.dataset && n.dataset.hkjcDone === '1')) continue;
          const fullText = chunk.map(nodeCleanText).join('');
          if (!fullText || !JP_CHAR_RE.test(fullText)) continue;

          let candidateStart = 0;
          const colonMatch = fullText.match(/^.*[：:]\s*/);
          if (colonMatch) {
            candidateStart = colonMatch[0].length;
          } else {
            const sepMatch = fullText.match(/^[\s、,]+/);
            if (sepMatch) candidateStart = sepMatch[0].length;
          }

          const candidateRaw = fullText.slice(candidateStart);
          const candidate = candidateRaw.trim();
          if (!candidate || !JP_CHAR_RE.test(candidate)) continue;

          let translated = translateRaceTextWithAffixes(candidate, '', rh2Map, false);
          if (!translated) {
            const listOut = translateRaceListText(candidate, rh2Map);
            if (listOut.changed) translated = listOut.text;
          }

          if (translated && translated !== candidate) {
            const leadingWs = candidateRaw.match(/^\s*/)[0].length;
            replaceInlineChunkRange(chunk, candidateStart + leadingWs, candidate, translated);
          }
        }
      }
    }

    const candidates = document.querySelectorAll('td, p, div');
    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      if (el.querySelector('table')) continue;
      const tbl = el.closest('table');
      if (tbl && (navTables.has(tbl) || isHorseRecordTable(tbl))) continue;
      const rawTxt = el.textContent;
      if (!rawTxt || (rawTxt.indexOf('レース結果') === -1 && rawTxt.indexOf('歴代勝ち馬') === -1)) continue;
      if (!LABEL_RE.test(getTextWithoutRuby(el))) continue;
      processContainer(el);
    }
  }

  function processRaceTableCells(rh2Map, urlCache, pendingFetches, unresolvedCells, rh2Fresh) {
    for (let t = 0; t < ALL_TABLES.length; t++) {
      const table = ALL_TABLES[t];
      if (navTables.has(table) || pedigreeTables.has(table)) continue;
      const rows = table.rows;
      let raceColIdx = -1;
      let courseColIdx = -1;

      for (let r = 0; r < rows.length; r++) {
        const row = rows[r];
        const cells = row.cells;
        const maybeHeader =
          r === 0 ||
          (cells[0] && (cells[0].tagName === 'TH' || row.bgColor === 'silver' || row.getAttribute('bgcolor') === 'silver')) ||
          raceColIdx === -1;

        if (maybeHeader) {
          let rowRaceCol = -1;
          let rowCourseCol = -1;
          let col = 0;
          for (let idx = 0; idx < cells.length; idx++) {
            const cell = cells[idx];
            const cs = cell.colSpan || 1;
            if (cs === 1) {
              const raw = getTextWithoutRuby(cell);
              if (raw && raw.length <= 14) {
                const tClean = raw.replace(/[\s<>]+/g, '');
                if (rowRaceCol === -1 && RACE_HEADER_RE.test(tClean)) rowRaceCol = col;
                if (rowCourseCol === -1 && COURSE_HEADER_RE.test(tClean)) rowCourseCol = col;
              }
            }
            col += cs;
          }
          if (rowRaceCol !== -1) {
            raceColIdx = rowRaceCol;
            courseColIdx = rowCourseCol;
            continue;
          }
        }

        if (raceColIdx === -1) continue;
        const td = cells[raceColIdx];
        if (!td || td.colSpan > 1) continue;

        const courseCell = courseColIdx >= 0 ? cells[courseColIdx] : null;
        const origCourse = courseCell
          ? (courseCell.dataset.origCourse || normalizeCourseKey(getTextWithoutRuby(courseCell)))
          : '';
        const isJpCourse = origCourse && JP_COURSES.has(origCourse);

        const link = td.querySelector('a[href]');
        const targetEl = resolveInlineTextTarget(link || td);
        const curText = getTextWithoutRuby(targetEl);
        const rawJp = targetEl.dataset.origJp || (link && link.dataset.origJp) || curText;

        if (origCourse || isJpCourse) {
          const disambig = resolveCourseDisambig(origCourse, isJpCourse, rawJp, curText);
          if (disambig) {
            applyRaceName(targetEl, rawJp, disambig, '');
            targetEl.dataset.hkjcDone = '1';
            if (link) link.dataset.hkjcDone = '1';
            continue;
          }
        }

        if (targetEl.dataset.hkjcDone === '1' || (link && link.dataset.hkjcDone === '1')) continue;

        const jpText = curText;
        if (!jpText || !JP_CHAR_RE.test(jpText)) continue;

        // Inside confirmed race columns, allowStem=true is safe (course names already excluded)
        const directHkjc = lookupHkjcByJp(jpText, true);
        if (directHkjc) {
          applyRaceName(targetEl, jpText, directHkjc, '');
          targetEl.dataset.hkjcDone = '1';
          if (link) link.dataset.hkjcDone = '1';
          continue;
        }
        const directFallbackEn = lookupFallbackEnByJp(jpText);
        if (directFallbackEn) {
          applyRaceName(targetEl, jpText, directFallbackEn, directFallbackEn);
          targetEl.dataset.hkjcDone = '1';
          if (link) link.dataset.hkjcDone = '1';
          continue;
        }
        const genericClass = resolveGenericClassRaceName(jpText);
        if (genericClass) {
          applyRaceName(targetEl, jpText, genericClass, '');
          targetEl.dataset.hkjcDone = '1';
          if (link) link.dataset.hkjcDone = '1';
          continue;
        }
        // Handle trailing/leading affixes such as "2着", "3着", "2回", "(GI)" in race/win-summary columns
        const affixed = translateRaceTextWithAffixes(jpText, '', rh2Map, true);
        if (affixed && affixed !== jpText) {
          applyRaceName(targetEl, jpText, affixed, '');
          targetEl.dataset.hkjcDone = '1';
          if (link) link.dataset.hkjcDone = '1';
          continue;
        }

        if (isJpCourse) continue;

        if (rh2Map) {
          const rh2En = rh2Map[jpText] || rh2Map[normalizeJpRaceKey(jpText)];
          if (rh2En) {
            const finalName = resolveFinalRaceName(jpText, rh2En);
            if (finalName) {
              applyRaceName(targetEl, jpText, finalName, rh2En);
              targetEl.dataset.hkjcDone = '1';
              if (link) link.dataset.hkjcDone = '1';
            }
            continue;
          }
        }

        const rubyHint = extractRubyEnglishHint(td);
        if (rubyHint) {
          const hkjcFromHint = lookupHkjcByEn(rubyHint);
          if (hkjcFromHint) {
            applyRaceName(targetEl, jpText, hkjcFromHint, rubyHint);
            targetEl.dataset.hkjcDone = '1';
            if (link) link.dataset.hkjcDone = '1';
            continue;
          }
        }

        if (unresolvedCells && !rh2Fresh && hasKatakana(jpText)) {
          unresolvedCells.push({ td, link, targetEl, jpText });
          continue;
        }

        if (link && enqueueRaceUrlFetch(link.getAttribute('href'), targetEl, jpText, jpText, '', urlCache, pendingFetches)) {
          continue;
        }

        const rubyEn = buildEnNameFromRuby(td);
        if (rubyEn) {
          const finalName = resolveFinalRaceName(jpText, rubyEn);
          if (finalName) {
            applyRaceName(targetEl, jpText, finalName, rubyEn);
            targetEl.dataset.hkjcDone = '1';
            if (link) link.dataset.hkjcDone = '1';
          }
        }
      }
    }
  }

  async function drainPendingFetches(urlCache, pendingFetches) {
    if (pendingFetches.size === 0) return;
    const entries = Array.from(pendingFetches.entries());
    let cursor = 0;
    let cacheDirty = false;

    async function worker() {
      while (cursor < entries.length) {
        const [cacheKey, items] = entries[cursor++];
        const doc = await fetchHtmlDoc(items[0].fullUrl);
        const enName = extractEnglishTitleFromRacePage(doc, false);
        urlCache[cacheKey] = enName || '';
        cacheDirty = true;

        if (enName) {
          for (let i = 0; i < items.length; i++) {
            const item = items[i];
            const finalName = resolveFinalRaceName(item.jpText, enName);
            if (finalName) {
              const display = item.suffix ? `${finalName}${item.suffix}` : finalName;
              applyRaceName(item.el, item.jpText, display, enName);
              item.el.dataset.hkjcDone = '1';
            }
          }
        }
      }
    }

    await Promise.all(
      Array.from({ length: Math.min(MAX_CONCURRENCY, entries.length) }, () => worker())
    );

    if (cacheDirty) saveJson(CACHE_KEY_URL, urlCache);
  }

  async function replaceAllRaces() {
    if (IS_RH2_PAGE) {
      replaceOnRh2Page();
      return;
    }

    // Phase 1: Instant synchronous replacement (zero network blocking!)
    const rh2Cache = getCachedRh2();
    const rh2MapSync = rh2Cache.map;
    const pendingFetches = new Map();
    const unresolvedLinks = [];
    const unresolvedCells = [];
    const urlCache = rh2MapSync ? loadJson(CACHE_KEY_URL, {}) : null;
    const pageCtx = detectPageCourseContext();

    replaceRacePageHeaderAndTitle(rh2MapSync, pageCtx);
    replaceStandaloneRaceLinks(rh2MapSync, urlCache, pendingFetches, pageCtx, unresolvedLinks, rh2Cache.fresh);
    replaceUpdateHistoryRaces(rh2MapSync);
    replaceOverviewPlainRaceCells(rh2MapSync);
    replaceStallionProgenyAndNotes(rh2MapSync);
    processRaceTableCells(rh2MapSync, urlCache, pendingFetches, unresolvedCells, rh2Cache.fresh);

    const needsRh2 = !rh2Cache.fresh && (unresolvedLinks.length > 0 || unresolvedCells.length > 0);
    if (needsRh2) {
      // Phase 2: Lazy-fetch rh2.html ONLY when unresolved katakana items actually exist
      const fetchedRh2 = await fetchRh2Dictionary();
      const rh2Map = fetchedRh2 || rh2MapSync || {};
      const lazyUrlCache = urlCache || loadJson(CACHE_KEY_URL, {});

      for (let i = 0; i < unresolvedLinks.length; i++) {
        const u = unresolvedLinks[i];
        const rh2En = rh2Map[u.racePart] || rh2Map[normalizeJpRaceKey(u.racePart)] || '';
        const disambig = pageCtx ? resolveCourseDisambig(pageCtx.pageCourse, pageCtx.isJpPage, u.racePart, '') : '';
        const resolved = disambig || resolveFinalRaceName(u.racePart, rh2En);
        if (resolved) {
          u.a.textContent = `${resolved}${u.suffix}`;
          u.a.dataset.hkjcDone = '1';
          if (!u.a.title) u.a.title = `原日文：${u.jpText}`;
        } else {
          enqueueRaceUrlFetch(u.href, u.a, u.racePart, u.jpText, u.suffix, lazyUrlCache, pendingFetches);
        }
      }

      for (let i = 0; i < unresolvedCells.length; i++) {
        const u = unresolvedCells[i];
        if (u.targetEl.dataset.hkjcDone === '1') continue;
        const rh2En = rh2Map[u.jpText] || rh2Map[normalizeJpRaceKey(u.jpText)];
        if (rh2En) {
          const finalName = resolveFinalRaceName(u.jpText, rh2En);
          if (finalName) {
            applyRaceName(u.targetEl, u.jpText, finalName, rh2En);
            u.targetEl.dataset.hkjcDone = '1';
            if (u.link) u.link.dataset.hkjcDone = '1';
          }
          continue;
        }
        if (u.link && enqueueRaceUrlFetch(u.link.getAttribute('href'), u.targetEl, u.jpText, u.jpText, '', lazyUrlCache, pendingFetches)) {
          continue;
        }
        const rubyEn = buildEnNameFromRuby(u.td);
        if (rubyEn) {
          const finalName = resolveFinalRaceName(u.jpText, rubyEn);
          if (finalName) {
            applyRaceName(u.targetEl, u.jpText, finalName, rubyEn);
            u.targetEl.dataset.hkjcDone = '1';
            if (u.link) u.link.dataset.hkjcDone = '1';
          }
        }
      }

      await drainPendingFetches(lazyUrlCache, pendingFetches);
      return;
    }

    if (pendingFetches.size > 0) {
      await drainPendingFetches(urlCache || loadJson(CACHE_KEY_URL, {}), pendingFetches);
    }
  }

  highlightThirdPlace();
  normalizeTableDateAndNames();
  replaceRacecourses();
  replaceMarginsAndSex();
  replaceAllRaces();
})();
