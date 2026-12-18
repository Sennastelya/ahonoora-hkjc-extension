(function () {
  'use strict';

  const DATA = window.AHONOORA_HKJC_DATA;
  if (!DATA) return;

  const BRONZE_BG = '#ECC8A0';
  const BRONZE_TEXT = '#000000';

  const CACHE_KEY_RH2 = 'ahonoora_rh2_dict_v2';
  const CACHE_KEY_URL = 'ahonoora_url_en_v3';
  const RH2_TTL_MS = 7 * 24 * 60 * 60 * 1000;
  const MAX_CONCURRENCY = 4;

  const JP_COURSES = new Set(DATA.JP_COURSES);
  const HKJC_COURSE_MAP = DATA.HKJC_COURSE_MAP;
  const FALLBACK_EN_COURSE_MAP = DATA.FALLBACK_EN_COURSE_MAP;
  const HKJC_RACE_BY_EN = DATA.HKJC_RACE_BY_EN;

  const JP_CHAR_RE = /[\u3040-\u30ff\u4e00-\u9faf]/;
  const KATAKANA_RE = /[\u30A1-\u30FA\u30FD-\u30FF]/;
  const LATIN_TITLE_RE = /^[A-Za-z0-9\s'’&.,\-()\/ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩéèêëàâäôöûüçñÉÈÊËÀÂÄÔÖÛÜÇÑ]+$/;
  const IGNORE_EN_RE = /^(TOP|RACE HISTORY|YouTube|Facebook|Special Data|Since |unofficial source|Mailto|HKD|USD|EUR|GBP|AUD|JPY)/i;

  function toHalfWidth(str) {
    return str
      .replace(/[！-～]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
      .replace(/　/g, ' ');
  }

  function hasKatakana(str) {
    if (!str) return false;
    const cleaned = str.replace(/([\u4e00-\u9faf])[ケヶノ](?=[\u4e00-\u9faf])/g, '$1');
    return KATAKANA_RE.test(cleaned);
  }

  function getTextWithoutRuby(el) {
    if (!el) return '';
    if (!el.querySelector || !el.querySelector('rt, rp')) {
      return (el.textContent || '').replace(/\s+/g, ' ').trim();
    }
    const body = new DOMParser().parseFromString(el.innerHTML, 'text/html').body;
    if (!body) return (el.textContent || '').replace(/\s+/g, ' ').trim();
    body.querySelectorAll('rt, rp').forEach((n) => n.remove());
    return (body.textContent || '').replace(/\s+/g, ' ').trim();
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

  function normalizeKanaOrthography(str) {
    return str.replace(KANA_ORTHO_RE, (m) => KANA_ORTHO_MAP[m]);
  }

  const ROMAN_NUM_MAP = {
    'Ⅰ': '1', 'Ⅱ': '2', 'Ⅲ': '3', 'Ⅳ': '4', 'Ⅴ': '5',
    'Ⅵ': '6', 'Ⅶ': '7', 'Ⅷ': '8', 'Ⅸ': '9', 'Ⅹ': '10'
  };
  const ASCII_ROMAN_MAP = { VIII: '8', VII: '7', VI: '6', IV: '4', III: '3', II: '2' };

  function normalizeJpRaceKey(name) {
    return normalizeKanaOrthography(
      toHalfWidth(name)
        .replace(/\s+/g, '')
        .replace(/[・･＝='’]/g, '')
        .replace(/[―－—‐]/g, 'ー')
        .replace(/ブリーダーズ(?:カップ|C)/gi, 'BC')
        .replace(/ステ[ーイ]クス$/i, 'S')
        .replace(/カップ$/i, 'C')
        .replace(/ハン(?:ディ|デ)(?:キャップ)?$/i, 'H')
        .replace(/トロフィー$/i, 'T')
        .replace(/ギニーズ$/i, 'ギニー')
    )
      .replace(/(.+)金[杯盃]$/g, '$1ゴールドC')
      .replace(/(.+)銀[杯盃]$/g, '$1シルバーC')
      .replace(/メモリアル/g, '記念')
      .replace(/ジュ[ブベ]ナイル/g, 'ジュベナイル')
      .replace(/チャンピオンシップス$/g, 'チャンピオンシップ')
      .replace(/[Ⅰ-Ⅹ]/g, (m) => ROMAN_NUM_MAP[m])
      .replace(/(?<![A-Za-z])(VIII|VII|VI|IV|III|II)(?![A-Za-z])/g, (m) => ASCII_ROMAN_MAP[m])
      .replace(/(\d+)世/g, '$1')
      .toUpperCase();
  }

  function toFuzzyKey(normKey) {
    return normKey
      .replace(/[ーッ]/g, '')
      .replace(/([エケゲセゼテデネヘベペメレ])イ/g, '$1')
      .replace(/([オコゴソゾトドノホボポモヨロ])ウ/g, '$1');
  }

  function normalizeJpRaceFuzzy(name) {
    return toFuzzyKey(normalizeJpRaceKey(name));
  }

  function normalizeEnRaceKey(name) {
    return toHalfWidth(name)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[Ⅰ-Ⅶ]/g, (m) => ({ 'Ⅰ': 'i', 'Ⅱ': 'ii', 'Ⅲ': 'iii', 'Ⅳ': 'iv', 'Ⅴ': 'v', 'Ⅵ': 'vi', 'Ⅶ': 'vii' }[m]))
      .toLowerCase()
      .replace(/['’&.,\-()\/]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function normalizeCourseKey(name) {
    return normalizeKanaOrthography(
      toHalfWidth(name)
        .replace(/\s+/g, '')
        .replace(/[・･＝='’]/g, '')
        .replace(/[―－—‐]/g, 'ー')
    ).replace(/競馬場$/, '');
  }

  function normalizeCourseFuzzy(name) {
    return toFuzzyKey(normalizeCourseKey(name));
  }

  function titleCase(str) {
    return str.replace(/\b([a-z])/g, (m, c) => c.toUpperCase());
  }

  function buildExclusiveFuzzyMaps(hkjcEntries, fallbackEntries) {
    const all = Object.create(null);
    for (const [normKey, val] of hkjcEntries) {
      const fk = toFuzzyKey(normKey);
      let info = all[fk];
      if (!info) info = all[fk] = { h: new Set(), f: new Set() };
      info.h.add(val);
    }
    for (const [normKey, val] of fallbackEntries) {
      const fk = toFuzzyKey(normKey);
      let info = all[fk];
      if (!info) info = all[fk] = { h: new Set(), f: new Set() };
      info.f.add(val);
    }
    const hkjcFuzzy = Object.create(null);
    const fbFuzzy = Object.create(null);
    for (const [fk, info] of Object.entries(all)) {
      if (info.h.size === 1 && info.f.size === 0) {
        hkjcFuzzy[fk] = info.h.values().next().value;
      } else if (info.h.size === 0 && info.f.size === 1) {
        fbFuzzy[fk] = info.f.values().next().value;
      }
    }
    return { hkjcFuzzy, fbFuzzy };
  }

  let courseIndexCache = null;
  function getCourseIndexes() {
    if (courseIndexCache) return courseIndexCache;
    const hkjcNorm = Object.create(null);
    const fbNorm = Object.create(null);
    const hkjcPairs = [];
    const fbPairs = [];
    for (const [k, v] of Object.entries(HKJC_COURSE_MAP)) {
      const nk = normalizeCourseKey(k);
      hkjcNorm[k] = v;
      hkjcNorm[nk] = v;
      hkjcPairs.push([nk, v]);
    }
    for (const [k, v] of Object.entries(FALLBACK_EN_COURSE_MAP)) {
      const nk = normalizeCourseKey(k);
      fbNorm[k] = v;
      fbNorm[nk] = v;
      fbPairs.push([nk, v]);
    }
    const { hkjcFuzzy, fbFuzzy } = buildExclusiveFuzzyMaps(hkjcPairs, fbPairs);
    courseIndexCache = { hkjcNorm, fbNorm, hkjcFuzzy, fbFuzzy };
    return courseIndexCache;
  }

  let raceIndexCache = null;
  function getRaceIndexes() {
    if (raceIndexCache) return raceIndexCache;
    const BARE_REGION_RE = /^(?:アメリカ|イギリス|フランス|ドイツ|イタリア|オーストラリア|カナダ|アイルランド|ニュージーランド|ドバイ|サウジ|シンガポール|ジャパン|ホンコン|マカオ|アルゼンチン|ブラジル|チリ|ペルー|ウルグアイ|南アフリカ|ヨーロッパ|ケンタッキー|ニューヨーク|カリフォルニア|フロリダ|エクリプス)$/;
    const hkjcNorm = Object.create(null);
    const fbNorm = Object.create(null);
    const hkjcPairs = [];
    const fbPairs = [];
    const stemAll = Object.create(null);

    function registerStem(nk, val, isHkjc) {
      const m = nk.match(/^(.+?)(S|H|大賞)$/);
      if (!m) return;
      const stem = m[1];
      if (stem.length < 4 || BARE_REGION_RE.test(stem)) return;
      let info = stemAll[stem];
      if (!info) info = stemAll[stem] = { hkjc: new Set(), fb: new Set() };
      if (isHkjc) info.hkjc.add(val);
      else info.fb.add(val);
    }

    for (const [jp, hkjc] of Object.entries(DATA.HKJC_RACE_BY_JP)) {
      const nk = normalizeJpRaceKey(jp);
      hkjcNorm[jp] = hkjc;
      hkjcNorm[nk] = hkjc;
      hkjcPairs.push([nk, hkjc]);
      registerStem(nk, hkjc, true);
    }
    for (const [jp, en] of Object.entries(DATA.FALLBACK_EN_RACE_BY_JP || {})) {
      const nk = normalizeJpRaceKey(jp);
      fbNorm[jp] = en;
      fbNorm[nk] = en;
      fbPairs.push([nk, en]);
      registerStem(nk, en, false);
    }

    const { hkjcFuzzy, fbFuzzy } = buildExclusiveFuzzyMaps(hkjcPairs, fbPairs);
    const uniqueStemHkjc = Object.create(null);
    for (const [stem, info] of Object.entries(stemAll)) {
      if (info.hkjc.size === 1 && info.fb.size === 0) {
        uniqueStemHkjc[stem] = info.hkjc.values().next().value;
      }
    }
    raceIndexCache = { hkjcNorm, fbNorm, hkjcFuzzy, fbFuzzy, uniqueStemHkjc };
    return raceIndexCache;
  }

  function lookupInRaceDict(jpName, norm, normMap, fuzzyMap, swapEnSuffix) {
    const direct = normMap[jpName] || normMap[norm];
    if (direct) return direct;
    if (norm.endsWith('H')) {
      const swapS = normMap[`${norm.slice(0, -1)}S`];
      if (swapS) return swapEnSuffix ? swapS.replace(/\bStakes$/, 'Handicap') : swapS;
    } else if (norm.endsWith('S')) {
      const swapH = normMap[`${norm.slice(0, -1)}H`];
      if (swapH) return swapEnSuffix ? swapH.replace(/\bHandicap$/, 'Stakes') : swapH;
    }
    const fuzzy = toFuzzyKey(norm);
    const fuzzyHit = fuzzyMap[fuzzy];
    if (fuzzyHit) return fuzzyHit;
    if (fuzzy.endsWith('H')) {
      const swapS = fuzzyMap[`${fuzzy.slice(0, -1)}S`];
      if (swapS) return swapEnSuffix ? swapS.replace(/\bStakes$/, 'Handicap') : swapS;
    } else if (fuzzy.endsWith('S')) {
      const swapH = fuzzyMap[`${fuzzy.slice(0, -1)}H`];
      if (swapH) return swapEnSuffix ? swapH.replace(/\bHandicap$/, 'Stakes') : swapH;
    }
    return '';
  }

  function lookupHkjcByJp(jpName) {
    if (!jpName) return '';
    if (DATA.HKJC_RACE_BY_JP[jpName]) return DATA.HKJC_RACE_BY_JP[jpName];
    const divMatch = jpName.match(/^(.+?)[（(]分割(\d+)[）)]$/);
    if (divMatch) {
      const baseRes = lookupHkjcByJp(divMatch[1].trim());
      if (baseRes) return `${baseRes} (Div. ${divMatch[2]})`;
    }
    const { hkjcNorm, hkjcFuzzy, uniqueStemHkjc } = getRaceIndexes();
    const norm = normalizeJpRaceKey(jpName);
    const hit = lookupInRaceDict(jpName, norm, hkjcNorm, hkjcFuzzy, false);
    if (hit) return hit;

    if (!/[SHCT賞杯盃記念特別]$/.test(norm) && uniqueStemHkjc[norm]) {
      return uniqueStemHkjc[norm];
    }

    const parenMatch = jpName.match(/^([^（(]+)[（(]([^）)]+)[）)]$/);
    if (parenMatch && !/^(?:米|英|仏|愛|独|伊|豪|加|南ア|SA|ＳＡ|NZ|ＮＺ)$/.test(parenMatch[2].trim())) {
      const outer = parenMatch[1].trim();
      const inner = parenMatch[2].trim();
      if (outer && outer !== '天皇賞') {
        const oNorm = normalizeJpRaceKey(outer);
        const hitOuter = hkjcNorm[outer] || hkjcNorm[oNorm] || hkjcFuzzy[toFuzzyKey(oNorm)];
        if (hitOuter) return hitOuter;
      }
      if (inner) {
        const iNorm = normalizeJpRaceKey(inner);
        const hitInner = hkjcNorm[inner] || hkjcNorm[iNorm] || hkjcFuzzy[toFuzzyKey(iNorm)];
        if (hitInner) return hitInner;
      }
    }
    return '';
  }

  function lookupFallbackEnByJp(jpName) {
    if (!jpName) return '';
    if (DATA.FALLBACK_EN_RACE_BY_JP && DATA.FALLBACK_EN_RACE_BY_JP[jpName]) {
      return DATA.FALLBACK_EN_RACE_BY_JP[jpName];
    }
    const divMatch = jpName.match(/^(.+?)[（(]分割(\d+)[）)]$/);
    if (divMatch) {
      const baseRes = lookupFallbackEnByJp(divMatch[1].trim());
      if (baseRes) return `${baseRes} (Div. ${divMatch[2]})`;
    }
    const { fbNorm, fbFuzzy } = getRaceIndexes();
    const norm = normalizeJpRaceKey(jpName);
    return lookupInRaceDict(jpName, norm, fbNorm, fbFuzzy, true);
  }

  function resolveGenericClassRaceName(jpName) {
    if (!jpName || !hasKatakana(jpName)) return '';
    const divMatch = jpName.match(/^(.+?)\s*[（(]分割(\d+)[）)]$/);
    if (divMatch) {
      const baseRes = resolveGenericClassRaceName(divMatch[1].trim());
      if (baseRes) return `${baseRes} (Div. ${divMatch[2]})`;
    }
    const hw = toHalfWidth(jpName).replace(/\s+/g, '');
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
    if (hw.includes('アラブ')) {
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
    for (const [en, hkjc] of Object.entries(HKJC_RACE_BY_EN)) {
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

  function isHorseRecordPage() {
    if (document.body && document.body.textContent.includes('馬名をクリックすると')) {
      return false;
    }
    return true;
  }

  function isHorseRecordTable(table) {
    if (!table || !table.rows || table.rows.length < 2) return false;
    if (table.querySelector('table')) return false;
    const firstRow = table.rows[0];
    if (!firstRow) return false;
    const headerText = firstRow.textContent;
    return (
      headerText.includes('着順') &&
      !headerText.includes('馬名') &&
      !headerText.includes('馬番')
    );
  }

  function isNavMenuElement(el) {
    const table = el.closest('table');
    return !!(table && table.textContent.includes('優駿達の蹄跡TOP') && table.rows.length <= 3);
  }

  function highlightThirdPlace() {
    if (!isHorseRecordPage()) return;

    const tables = document.querySelectorAll('table');
    for (const table of tables) {
      if (!isHorseRecordTable(table)) continue;

      const cells = table.querySelectorAll('td');
      for (const td of cells) {
        if (td.cellIndex === 0) continue;
        const text = toHalfWidth(td.textContent.trim());
        if (text === '3着') {
          td.style.setProperty('background-color', BRONZE_BG, 'important');
          td.style.setProperty('color', BRONZE_TEXT, 'important');
        }
      }
    }
  }

  function resolveInlineTextTarget(container) {
    let el = container;
    while (el && el.children && el.children.length === 1) {
      const child = el.children[0];
      if (!/^(A|B|STRONG|FONT|SPAN)$/i.test(child.tagName)) break;
      let hasDirectText = false;
      for (const n of el.childNodes) {
        if (n.nodeType === Node.TEXT_NODE && n.nodeValue.trim()) {
          hasDirectText = true;
          break;
        }
      }
      if (hasDirectText) break;
      el = child;
    }
    return el;
  }

  function normalizeDateCell(td) {
    const target = resolveInlineTextTarget(td.querySelector('a') || td);
    target.querySelectorAll('br').forEach((br) => br.replaceWith(document.createTextNode(' ')));
    const raw = toHalfWidth(target.textContent).replace(/\s+/g, ' ').trim();

    const m = raw.match(/^(\d{4})\.\s*(\d{1,2})\.\s*(\d{1,2})$/);
    if (m) {
      const [, year, month, day] = m;
      const mm = month.length === 1 ? ` ${month}` : month;
      const dd = day.length === 1 ? ` ${day}` : day;
      target.textContent = `${year}.${mm}.${dd}`;
    } else if (raw) {
      target.textContent = raw;
    }

    td.style.setProperty('white-space', 'nowrap', 'important');
    td.style.setProperty('width', 'auto', 'important');
    if (target !== td) {
      target.style.setProperty('white-space', 'nowrap', 'important');
    }
  }

  function normalizePersonCell(td) {
    td.querySelectorAll('br').forEach((br) => br.replaceWith(document.createTextNode(' ')));
    td.style.setProperty('white-space', 'nowrap', 'important');
    td.style.setProperty('width', 'auto', 'important');
    td.querySelectorAll('a, ruby').forEach((el) => {
      el.style.setProperty('white-space', 'nowrap', 'important');
    });
  }

  function normalizeCompactCell(td) {
    td.style.setProperty('white-space', 'nowrap', 'important');
    td.style.setProperty('width', 'auto', 'important');
    td.querySelectorAll('a, ruby, b, strong, font').forEach((el) => {
      el.style.setProperty('white-space', 'nowrap', 'important');
    });
  }

  function ensureTypographyStyle() {
    if (document.getElementById('ahonoora-hkjc-typography-style')) return;
    const style = document.createElement('style');
    style.id = 'ahonoora-hkjc-typography-style';
    style.textContent = [
      'body, table, td, th, a, p, div, span, li, input, button, b, strong, big, small, font, h1, h2, h3, h4 {',
      '  font-weight: 400 !important;',
      '  font-synthesis: none !important;',
      '}'
    ].join('\n');
    (document.head || document.documentElement).appendChild(style);
  }

  function ensureRecordTableStyle() {
    if (document.getElementById('ahonoora-hkjc-record-style')) return;
    const style = document.createElement('style');
    style.id = 'ahonoora-hkjc-record-style';
    style.textContent = [
      'table[data-hkjc-record-table="1"] {',
      '  border-spacing: 1px;',
      '}',
      'table[data-hkjc-record-table="1"] td,',
      'table[data-hkjc-record-table="1"] th {',
      '  padding: 2px 3px !important;',
      '  height: 32px;',
      '  line-height: 1.25;',
      '  vertical-align: middle !important;',
      '  box-sizing: border-box;',
      '}',
      'table[data-hkjc-record-table="1"] ruby {',
      '  ruby-position: over;',
      '  line-height: 1.2;',
      '}',
      'table[data-hkjc-record-table="1"] rt {',
      '  font-size: 0.65em;',
      '  line-height: 1.05;',
      '}',
      'table[data-hkjc-record-table="1"] img {',
      '  vertical-align: middle;',
      '}'
    ].join('\n');
    (document.head || document.documentElement).appendChild(style);
  }

  function normalizeTableDateAndNames() {
    const tables = document.querySelectorAll('table');
    for (const table of tables) {
      const isRecordTbl = isHorseRecordTable(table);
      let dateCols = [];
      let personCols = [];
      let compactCols = [];

      for (let r = 0; r < table.rows.length; r++) {
        const row = table.rows[r];
        const rowDateCols = [];
        const rowPersonCols = [];
        const rowCompactCols = [];

        Array.from(row.cells).forEach((cell, idx) => {
          const t = getTextWithoutRuby(cell).replace(/\s+/g, '');
          if (/^(施行年|年月日|開催日|日付|月日)$/.test(t)) {
            rowDateCols.push(idx);
          }
          if (t.includes('騎手') || t.includes('調教師')) {
            rowPersonCols.push(idx);
          }
          if (
            /^(競馬場|開催|開催場|着順|馬場|馬場状態|頭数|馬番|枠|枠番|枠順|人気|斤量|距離|コース|タイム|着差|格|グレード|性齢|動画)$/.test(t) ||
            (isRecordTbl && /^(?:レース名?|競走名?|1着[（(]2着[）)]馬|2着馬|勝馬|勝ち馬)$/.test(t))
          ) {
            rowCompactCols.push(idx);
          }
        });

        if (rowDateCols.length > 0 || rowPersonCols.length > 0 || rowCompactCols.length > 0) {
          dateCols = rowDateCols;
          personCols = rowPersonCols;
          compactCols = rowCompactCols;
          table.style.setProperty('table-layout', 'auto', 'important');
          if (isRecordTbl) {
            table.dataset.hkjcRecordTable = '1';
            ensureRecordTableStyle();
            table.style.setProperty('width', 'auto', 'important');
            const outerTbl = table.parentElement && table.parentElement.closest('table');
            if (outerTbl && outerTbl.rows.length === 1 && outerTbl.rows[0].cells.length === 1) {
              outerTbl.style.setProperty('width', 'auto', 'important');
            }
          }
          rowDateCols.forEach((i) => row.cells[i]?.style.setProperty('white-space', 'nowrap', 'important'));
          rowPersonCols.forEach((i) => row.cells[i]?.style.setProperty('white-space', 'nowrap', 'important'));
          rowCompactCols.forEach((i) => row.cells[i]?.style.setProperty('white-space', 'nowrap', 'important'));
          continue;
        }

        if (dateCols.length === 0 && personCols.length === 0 && compactCols.length === 0) continue;

        for (const colIdx of dateCols) {
          const td = row.cells[colIdx];
          if (!td || td.colSpan > 1) continue;
          normalizeDateCell(td);
        }
        for (const colIdx of personCols) {
          const td = row.cells[colIdx];
          if (!td || td.colSpan > 1) continue;
          normalizePersonCell(td);
        }
        for (const colIdx of compactCols) {
          const td = row.cells[colIdx];
          if (!td || td.colSpan > 1) continue;
          normalizeCompactCell(td);
        }
      }
    }
  }

  function resolveCourseName(td, jpText) {
    if (!hasKatakana(jpText)) return '';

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
      const rts = Array.from(td.querySelectorAll('ruby rt'))
        .map((n) => n.textContent.replace(/\s+/g, ' ').trim())
        .filter((t) => t && /[A-Za-z]{2,}/.test(t) && !JP_CHAR_RE.test(t));
      if (rts.length > 0) {
        return titleCase(rts.join(' '));
      }
    }
    return '';
  }

  function replaceRacecourses() {
    const tables = document.querySelectorAll('table');
    for (const table of tables) {
      let courseCols = [];

      for (let r = 0; r < table.rows.length; r++) {
        const row = table.rows[r];
        const rowCourseCols = [];
        Array.from(row.cells).forEach((cell, idx) => {
          const t = getTextWithoutRuby(cell).replace(/\s+/g, '');
          if (t === '競馬場' || t === '開催' || t.includes('競馬場')) {
            rowCourseCols.push(idx);
          }
        });

        if (rowCourseCols.length > 0) {
          courseCols = rowCourseCols;
          continue;
        }

        if (courseCols.length === 0) continue;

        for (const colIdx of courseCols) {
          const td = row.cells[colIdx];
          if (!td || td.colSpan > 1) continue;

          const target = td.querySelector('a') || td;
          const jpText = getTextWithoutRuby(target);
          if (!jpText || !JP_CHAR_RE.test(jpText)) continue;

          td.dataset.origCourse = normalizeCourseKey(jpText);

          const replaced = resolveCourseName(td, jpText);
          if (replaced) {
            target.textContent = replaced;
            if (!target.title) {
              target.title = `原日文马场：${jpText}`;
            }
          }
        }
      }
    }
  }

  async function getRh2Dictionary() {
    const cached = loadJson(CACHE_KEY_RH2, null);
    if (cached && cached.ts && (Date.now() - cached.ts < RH2_TTL_MS) && cached.map) {
      return cached.map;
    }

    const doc = await fetchHtmlDoc(`${location.origin}/rh2.html`);
    if (!doc) return cached?.map || {};

    const map = {};
    const cells = doc.querySelectorAll('td');
    for (const td of cells) {
      const htmlWithBreaks = td.innerHTML.replace(/<br\s*\/?>/gi, '\n');
      const tmp = new DOMParser().parseFromString(htmlWithBreaks, 'text/html').body;
      tmp.querySelectorAll('rt, rp').forEach((n) => n.remove());
      const lines = tmp.textContent
        .split('\n')
        .map((s) => s.replace(/\s+/g, ' ').trim())
        .filter(Boolean);

      if (lines.length < 2) continue;

      let jpLine = '';
      let enLine = '';
      for (const line of lines) {
        if (!jpLine && JP_CHAR_RE.test(line)) {
          jpLine = line;
        } else if (!enLine && !JP_CHAR_RE.test(line) && /[A-Za-z]{3,}/.test(line) && LATIN_TITLE_RE.test(line)) {
          enLine = line;
        }
      }

      if (jpLine && enLine && !IGNORE_EN_RE.test(enLine)) {
        map[jpLine] = enLine;
        map[normalizeJpRaceKey(jpLine)] = enLine;
      }
    }

    saveJson(CACHE_KEY_RH2, { ts: Date.now(), map });
    return map;
  }

  function extractEnglishTitleFromRacePage(doc) {
    if (!doc || !doc.body) return '';
    try {
      const parsed = new DOMParser().parseFromString(doc.body.innerHTML, 'text/html');
      const body = parsed && parsed.body;
      if (!body) return '';
      body.querySelectorAll('script, style, form, iframe, img, object, embed, rt, rp').forEach((n) => n.remove());

      body.querySelectorAll('table').forEach((tbl) => {
        const txt = tbl.textContent || '';
        if (
          txt.includes('優駿達の蹄跡TOP') ||
          txt.includes('着順') ||
          txt.includes('馬番') ||
          txt.includes('馬名') ||
          txt.includes('騎手') ||
          txt.includes('調教師') ||
          txt.includes('優勝馬') ||
          txt.includes('施行年') ||
          tbl.rows.length > 4
        ) {
          tbl.remove();
        }
      });

      const htmlWithBreaks = body.innerHTML
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(p|div|tr|td|th|h[1-6])>/gi, '\n');
      const tmp = new DOMParser().parseFromString(htmlWithBreaks, 'text/html').body;
      if (!tmp) return '';

      const lines = tmp.textContent
        .split('\n')
        .map((s) => s.replace(/\s+/g, ' ').trim())
        .filter(Boolean)
        .slice(0, 12);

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
          if (validNext || validPrev) {
            return line;
          }
        }
      }
      return '';
    } catch {
      return '';
    }
  }

  function extractRubyEnglishHint(td) {
    const rts = Array.from(td.querySelectorAll('ruby rt'))
      .map((rt) => rt.textContent.replace(/\s+/g, ' ').trim())
      .filter((t) => t && /[A-Za-z]{2,}/.test(t) && !JP_CHAR_RE.test(t) && !/^class$/i.test(t));
    return rts.join(' ').trim();
  }

  function buildEnNameFromRuby(td) {
    const rubies = td.querySelectorAll('ruby');
    if (!rubies.length) return '';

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

    let text = toHalfWidth(clone.textContent).replace(/\s+/g, ' ').trim();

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
    for (const [re, rep] of prefixRules) {
      if (re.test(text)) {
        text = text.replace(re, rep);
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

    text = text.replace(/\s+/g, ' ').trim();
    if (JP_CHAR_RE.test(text)) return '';

    return titleCase(text);
  }

  function applyRaceName(targetEl, originalJp, finalName, enHint) {
    if (!finalName || !targetEl) return;
    if (!targetEl.dataset.origJp) targetEl.dataset.origJp = originalJp;
    targetEl.textContent = finalName;
    if (!targetEl.title) {
      targetEl.title = enHint && enHint !== finalName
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
    const hw = toHalfWidth(jpName).replace(/\s+/g, '').trim();
    if (/^(?:米|英|仏|愛|独|伊|豪|加|新|南ア|香港|澳門|マカオ|ドバイ|サウジ|カタール|韓国|シンガポール|チリ|ブラジル|アルゼンチン|ペルー|ウルグアイ|欧州|北米|南米)/.test(hw)) {
      return '';
    }
    const suffixMatch = hw.match(/^(.+?)(ステークス|カップ|ハンデキャップ|ハンデ|トロフィー|オープン|記念|杯|盃|特別|賞|大賞典|優駿|王冠|S|C|H|T|OP)$/);
    if (!suffixMatch) return '';
    const stem = suffixMatch[1];
    const suffix = suffixMatch[2];
    if (!stem || !/[\u4e00-\u9faf]/.test(stem)) return '';
    const stemCheck = stem
      .replace(/([\u4e00-\u9faf])[ヶケノ](?=[\u4e00-\u9faf])/g, '$1')
      .replace(/(?:テレビ|ラジオ|スポーツ|ニッカン|サンケイ|デイリー|報知|日経|日刊|ダービー|オークス|スプリント|マイル|ジュニア|クラシック|チャレンジ|ステップ|トライアル|ジャンプ|サマー|スプリング|オータム|ウィンター|ホース|ターフ|ダート)/g, '');
    if (/[\u30A1-\u30FA\u30FD-\u30FF]/.test(stemCheck)) return '';
    if (!/^[\u4e00-\u9faf0-9の]+$/.test(stemCheck)) return '';

    const suffixMap = {
      'S': '錦標',
      'ステークス': '錦標',
      'C': '盃',
      'カップ': '盃',
      'H': '讓賽',
      'ハンデ': '讓賽',
      'ハンデキャップ': '讓賽',
      'T': '錦標',
      'トロフィー': '錦標',
      'OP': '公開賽',
      'オープン': '公開賽',
      '杯': '盃',
      '盃': '盃',
      '記念': '紀念',
      '特別': '特別',
      '賞': '賞',
      '大賞典': '大賞典',
      '優駿': '優駿',
      '王冠': '王冠'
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

  function translateRaceTextWithAffixes(rawText, enHint, rh2Map) {
    if (!rawText || !JP_CHAR_RE.test(rawText)) return '';
    const trimmed = rawText.trim();
    const directHit = lookupHkjcByJp(trimmed) || lookupFallbackEnByJp(trimmed);
    if (directHit && directHit !== trimmed) return directHit;

    const outerParen = trimmed.match(/^(.+?)([（(])([^）)]+)([）)])$/);
    if (outerParen && /[、，,/／]/.test(outerParen[3])) {
      const innerParts = outerParen[3].split(/([、，,/／]+)/);
      let innerChanged = false;
      const innerMapped = innerParts.map((seg, idx) => {
        if (idx % 2 === 1) return seg;
        const c = seg.trim();
        if (!c || !JP_CHAR_RE.test(c)) return seg;
        const r = translateRaceTextWithAffixes(c, '', rh2Map);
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
    const leadRe = /^(?:\d{4}年?\s*|(?:G[I123ⅠⅡⅢ]+|Jpn[I123ⅠⅡⅢ]+)[・\s]+)/;
    const trailRe = /(?:\s*[\(（](?:(?:米|英|仏|愛|独|伊|豪|加|新|南ア|香|日|亜|伯|智|秘|宇|SA|NZ|UAE)?\s*(?:G[I123ⅠⅡⅢ]+|Jpn[I123ⅠⅡⅢ]+|L|PrH|NHF|障碍|障害|芝|ダート|ダ)|\d+回|\d+連覇|連覇|\d+勝|廃止|休止)[\)）]|\s*(?:18|19|20)\d{2}年?|\s*['’]\d{2}|\s*\d+回|\s*\d+連覇|\s*連覇|\s*\d+勝|\s*\d+着|\s*×\d+|\s*優勝|\s*制覇|\s*など|\s*ほか|\s*他|\s*等)$/;
    for (let i = 0; i < 4; i++) {
      const lm = core.match(leadRe);
      if (!lm) break;
      prefix += lm[0];
      core = core.slice(lm[0].length).trim();
    }
    for (let i = 0; i < 4; i++) {
      const tm = core.match(trailRe);
      if (!tm) break;
      suffix = tm[0] + suffix;
      core = core.slice(0, core.length - tm[0].length).trim();
    }
    if (!core || !JP_CHAR_RE.test(core)) return '';

    let resolved =
      lookupHkjcByJp(core) ||
      lookupFallbackEnByJp(core) ||
      resolveGenericClassRaceName(core);
    if (!resolved && core === 'エクリプス賞' && !/年度|最優秀|特別|功労|受賞/.test(trimmed) && !/\/(?:hyousyou|eclipse_a)/i.test(location.pathname)) {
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
      const countryPrefixMatch = core.match(
        /^(米|英|仏|愛|独|伊|豪|加|南ア|SA|ＳＡ|NZ|ＮＺ)([ァ-ヶー0-9A-Za-z].+)$/
      );
      const countrySuffixMatch = !countryPrefixMatch
        ? core.match(/^(.+?)[（(](米|英|仏|愛|独|伊|豪|加|南ア|SA|ＳＡ|NZ|ＮＺ)[）)]$/)
        : null;
      if (countryPrefixMatch || countrySuffixMatch) {
        const cKey = countryPrefixMatch ? countryPrefixMatch[1] : countrySuffixMatch[2];
        const baseCore = (countryPrefixMatch ? countryPrefixMatch[2] : countrySuffixMatch[1]).trim();
        const rh2BaseEn = rh2Map ? (rh2Map[baseCore] || rh2Map[normalizeJpRaceKey(baseCore)]) : '';
        const baseResolved =
          lookupHkjcByJp(baseCore) ||
          lookupFallbackEnByJp(baseCore) ||
          resolveGenericClassRaceName(baseCore) ||
          (rh2BaseEn ? resolveFinalRaceName(baseCore, rh2BaseEn) : '');
        if (baseResolved && baseResolved !== baseCore) {
          const countryLabels = {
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
          const meta = countryLabels[cKey];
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
    const brs = a.querySelectorAll('br');
    if (brs.length === 0) return false;

    const htmlWithBreaks = a.innerHTML.replace(/<br\s*\/?>/gi, '\n');
    const tmp = new DOMParser().parseFromString(htmlWithBreaks, 'text/html').body;
    tmp.querySelectorAll('rt, rp').forEach((n) => n.remove());
    const lines = tmp.textContent
      .split('\n')
      .map((s) => s.replace(/\s+/g, ' ').trim())
      .filter(Boolean);

    if (lines.length === 0) return false;

    const jpLines = lines.filter((l) => JP_CHAR_RE.test(l));
    const enLines = lines.filter((l) => !JP_CHAR_RE.test(l) && /[A-Za-z]{3,}/.test(l) && LATIN_TITLE_RE.test(l) && !IGNORE_EN_RE.test(l));
    if (jpLines.length === 0) return false;

    const jpJoined = jpLines.join('');
    const enLine = enLines[0] || '';

    const hkjc =
      lookupHkjcByJp(jpJoined) ||
      lookupHkjcByJp(jpLines[0]) ||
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

  const NON_RACE_PROFILE_ROW_RE = /^(?:馬名|競走馬名|生年月日|生年|生産地|産地|生産者|生産牧場|性別|性|毛色|調教師|馬主|所有|競走成績|通算成績|戦績|獲得賞金|総賞金|父|母|母父|ファミリー|牝系|近親|備考|プロフィール|血統)$/;

  function isPedigreeTable(table) {
    if (!table || !table.querySelectorAll) return false;
    const cells = table.querySelectorAll('td[rowspan], th[rowspan]');
    for (const cell of cells) {
      if (cell.rowSpan >= 4) return true;
    }
    return false;
  }

  function isHorseProfilePage() {
    const tables = document.querySelectorAll('table');
    for (const table of tables) {
      if (isPedigreeTable(table)) return true;
      for (let r = 0; r < Math.min(table.rows.length, 4); r++) {
        const row = table.rows[r];
        if (row && row.cells.length === 2) {
          const lbl = getTextWithoutRuby(row.cells[0]).replace(/\s+/g, '');
          if (lbl === '馬名' || lbl === '生年月日') return true;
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
    return '';
  }

  function detectPageCourseContext() {
    if (/\/rh1\.html$/i.test(location.pathname)) {
      return { pageCourse: '', isJpPage: true };
    }
    const tables = document.querySelectorAll('table');
    for (const tbl of tables) {
      if (isNavMenuElement(tbl) || tbl.rows.length > 3) continue;
      const txt = getTextWithoutRuby(tbl);
      if (!txt || txt.includes('着順')) continue;
      for (const jpC of JP_COURSES) {
        if (txt.includes(`${jpC}競馬場`) || new RegExp(`${jpC}\\d+R`).test(txt)) {
          return { pageCourse: normalizeCourseKey(jpC), isJpPage: true };
        }
      }
      for (const [jpCourse] of Object.entries({ ...HKJC_COURSE_MAP, ...FALLBACK_EN_COURSE_MAP })) {
        if (jpCourse.length >= 2 && (txt.includes(`${jpCourse}競馬場`) || new RegExp(`${jpCourse}\\d+R`).test(txt))) {
          return { pageCourse: normalizeCourseKey(jpCourse), isJpPage: false };
        }
      }
      if (/本賞金.*万円/.test(txt)) {
        return { pageCourse: '', isJpPage: true };
      }
    }
    return { pageCourse: '', isJpPage: false };
  }

  function translateRaceWithPageContext(rawText, enHint, rh2Map, pageCtx) {
    const base = translateRaceTextWithAffixes(rawText, enHint, rh2Map);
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
    if (!prev || prev.nodeType !== Node.TEXT_NODE || !prev.nodeValue) return;
    const m = prev.nodeValue.match(/^(.*?)([^\s　]+)(\s*)$/);
    if (!m) return;
    const [, before, token] = m;
    if (token.length < 2) return;
    const tradToken = toTradJpKanji(token);
    if (tradToken === translated || translated.startsWith(tradToken)) {
      prev.nodeValue = before;
    }
  }

  function replaceRacePageHeaderAndTitle(rh2Map, pageCtx) {
    if (/\/rh2\.html$/i.test(location.pathname)) return;
    if (isHorseProfilePage()) return;

    const pageEnTitle = extractEnglishTitleFromRacePage(document);
    const pageHkjcFromEn = lookupHkjcByEn(pageEnTitle);

    const headerBigs = document.querySelectorAll('table big, h1, h2, h3');
    for (const el of headerBigs) {
      if (isNavMenuElement(el)) continue;
      const tbl = el.closest('table');
      if (tbl && (tbl.rows.length > 3 || tbl.textContent.includes('着順'))) continue;
      if (el.dataset.hkjcDone === '1') continue;

      const leadNodes = [];
      let leadText = '';
      for (const child of Array.from(el.childNodes)) {
        if (child.nodeType === Node.TEXT_NODE) {
          leadNodes.push(child);
          leadText += child.nodeValue;
        } else if (child.nodeType === Node.ELEMENT_NODE && child.tagName === 'BR') {
          leadNodes.push(child);
        } else {
          break;
        }
      }
      while (leadNodes.length > 0 && leadNodes[leadNodes.length - 1].nodeType === Node.ELEMENT_NODE && leadNodes[leadNodes.length - 1].tagName === 'BR') {
        leadNodes.pop();
      }
      const combined = leadText.replace(/\s+/g, '').trim();
      if (combined && JP_CHAR_RE.test(combined)) {
        const translated = translateRaceWithPageContext(combined, pageEnTitle, rh2Map, pageCtx);
        if (translated && translated !== combined) {
          leadNodes.forEach((n) => n.remove());
          el.insertBefore(document.createTextNode(`${translated} `), el.firstChild);
          stripDuplicatePrefixBeforeEl(el, translated);
          if (!el.title) el.title = `原日文名：${combined}`;
          el.dataset.hkjcDone = '1';
        }
      }
    }

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const textNodes = [];
    let node;
    while ((node = walker.nextNode())) {
      const parent = node.parentElement;
      if (!parent) continue;
      if (/^(SCRIPT|STYLE|RT|RP)$/i.test(parent.tagName)) continue;
      if (isNavMenuElement(parent)) continue;
      const val = node.nodeValue;
      if (!val || !JP_CHAR_RE.test(val)) continue;
      textNodes.push(node);
    }

    let courseEntries = null;

    let appliedPageHkjc = false;
    for (const tn of textNodes) {
      const parent = tn.parentElement;
      if (!parent || parent.closest('[data-hkjc-done="1"]')) continue;

      const parentTable = parent.closest('table');
      const inHeadingOrHeaderBox =
        /^H[1-3]$/i.test(parent.tagName) ||
        parent.closest('h1, h2, h3') ||
        (parentTable && parentTable.rows.length <= 3 && !parentTable.textContent.includes('着順'));

      if (!inHeadingOrHeaderBox) continue;

      const trimmed = tn.nodeValue.trim();
      if (!trimmed) continue;

      const m = trimmed.match(/^(.+?)(\s*[\(（](?:G[I123ⅠⅡⅢ]+|Jpn[I123ⅠⅡⅢ]+|L|PrH)[\)）])?$/);
      if (m) {
        const baseJp = m[1].trim();
        const directHit = lookupHkjcByJp(baseJp) || lookupFallbackEnByJp(baseJp);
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

      if (hasKatakana(trimmed) && /\d{4}\/\d{1,2}\/\d{1,2}|R\s/.test(trimmed)) {
        if (!courseEntries) {
          courseEntries = Object.entries({ ...FALLBACK_EN_COURSE_MAP, ...HKJC_COURSE_MAP })
            .sort((a, b) => b[0].length - a[0].length);
        }
        let updated = tn.nodeValue;
        for (const [jpCourse, mappedCourse] of courseEntries) {
          if (updated.includes(jpCourse)) {
            updated = updated.split(jpCourse).join(mappedCourse);
          }
        }
        if (updated !== tn.nodeValue) {
          tn.nodeValue = updated;
        }
      }
    }

    if (document.title) {
      const titleClean = document.title.trim();
      const translatedTitle =
        translateRaceWithPageContext(titleClean, pageEnTitle, rh2Map, pageCtx) ||
        pageHkjcFromEn ||
        (hasKatakana(titleClean) ? pageEnTitle : '');
      if (translatedTitle && translatedTitle !== titleClean) {
        document.title = translatedTitle;
      }
    }
  }

  function isInNonRaceColumn(el) {
    const td = el && el.closest ? el.closest('td') : null;
    if (!td) return false;
    const tr = td.parentElement;
    const table = td.closest('table');
    if (!tr || !table) return false;
    if (isPedigreeTable(table)) return true;
    const colIdx = td.cellIndex;
    if (tr.cells.length >= 2 && colIdx >= 1) {
      const rowLabel = getTextWithoutRuby(tr.cells[0]).replace(/\s+/g, '');
      if (NON_RACE_PROFILE_ROW_RE.test(rowLabel)) return true;
    }
    const NON_RACE_HEADER_RE = /^(?:優勝馬|勝馬|勝ち馬|馬名|競走馬|1着馬|2着馬|3着馬|2着|3着|主な産駒|代表産駒|主な兄弟|主な勝馬|産駒|騎手|調教師|馬主|生産者|父|母|母父|生年|性|性別|毛色)$/;
    for (let r = 0; r < Math.min(table.rows.length, 4); r++) {
      const hRow = table.rows[r];
      if (!hRow || hRow === tr) continue;
      const cell = hRow.cells[colIdx];
      if (!cell) continue;
      const hText = (cell.textContent || '').replace(/\s+/g, '').trim();
      if (NON_RACE_HEADER_RE.test(hText)) return true;
    }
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
    if (!pendingFetches.has(cacheKey)) pendingFetches.set(cacheKey, []);
    pendingFetches.get(cacheKey).push({ el, jpText, fullUrl: urlObj.href, suffix });
    return true;
  }

  function replaceStandaloneRaceLinks(rh2Map, urlCache, pendingFetches, pageCtx) {
    if (/\/rh2\.html$/i.test(location.pathname)) return;

    const links = document.querySelectorAll('a[href]');
    for (const a of links) {
      if (isNavMenuElement(a)) continue;
      if (a.dataset.hkjcDone === '1') continue;
      if (isInNonRaceColumn(a)) continue;

      if (a.querySelector('br') && replaceLinkWithLineBreaks(a, rh2Map)) {
        continue;
      }

      const jpText = getTextWithoutRuby(a);
      if (!jpText || !JP_CHAR_RE.test(jpText)) continue;

      const backMatch = jpText.match(/^(.+?)(歴代勝ち馬一覧へ戻る)$/);
      if (backMatch) {
        const racePart = backMatch[1].trim();
        const suffix = backMatch[2];
        const rh2En = rh2Map[racePart] || rh2Map[normalizeJpRaceKey(racePart)] || '';
        const disambig = pageCtx ? resolveCourseDisambig(pageCtx.pageCourse, pageCtx.isJpPage, racePart, '') : '';
        const resolved = disambig || lookupHkjcByJp(racePart) || lookupFallbackEnByJp(racePart) || resolveFinalRaceName(racePart, rh2En);
        if (resolved) {
          a.textContent = `${resolved}${suffix}`;
          a.dataset.hkjcDone = '1';
          if (!a.title) a.title = `原日文：${jpText}`;
          continue;
        }
        if (hasKatakana(racePart)) {
          enqueueRaceUrlFetch(a.getAttribute('href'), a, racePart, jpText, suffix, urlCache, pendingFetches);
        }
        continue;
      }

      const directTranslated = translateRaceWithPageContext(jpText, '', rh2Map, pageCtx);
      if (directTranslated) {
        const target = resolveInlineTextTarget(a);
        applyRaceName(target, jpText, directTranslated, '');
        a.dataset.hkjcDone = '1';
        target.dataset.hkjcDone = '1';
        continue;
      }
    }
  }

  function replaceOnRh2Page() {
    if (!/\/rh2\.html$/i.test(location.pathname)) return;
    const links = document.querySelectorAll('td a[href]');
    for (const a of links) {
      if (isNavMenuElement(a)) continue;
      if (a.dataset.hkjcDone === '1') continue;
      if (a.querySelector('br') && replaceLinkWithLineBreaks(a, null)) {
        continue;
      }
      const jpText = getTextWithoutRuby(a);
      if (!jpText || !JP_CHAR_RE.test(jpText)) continue;
      const translated = translateRaceTextWithAffixes(jpText, '', null);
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
      const fullHit = translateRaceTextWithAffixes(trimmedRaw, '', rh2Map);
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
      const res = translateRaceTextWithAffixes(core, '', rh2Map);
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
          const sr = translateRaceTextWithAffixes(sc, '', rh2Map);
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
    const tables = document.querySelectorAll('table');
    for (const table of tables) {
      if (isNavMenuElement(table)) continue;
      if (isHorseRecordTable(table)) continue;
      if (isPedigreeTable(table)) continue;
      if (table.rows.length <= 3 && table.querySelector('big, center')) continue;

      const skipCols = new Set();
      for (let hr = 0; hr < Math.min(table.rows.length, 3); hr++) {
        const hRow = table.rows[hr];
        if (!hRow) continue;
        Array.from(hRow.cells).forEach((cell, idx) => {
          if (cell.colSpan > 1) return;
          const t = getTextWithoutRuby(cell).replace(/\s+/g, '');
          if (/馬名|優勝馬|勝ち馬|騎手|調教師|馬主|生産|父|母|血統/.test(t)) {
            skipCols.add(idx);
          }
        });
      }

      for (let r = 0; r < table.rows.length; r++) {
        const row = table.rows[r];
        if (row.cells.length >= 2) {
          const rowLabel = getTextWithoutRuby(row.cells[0]).replace(/\s+/g, '');
          if (NON_RACE_PROFILE_ROW_RE.test(rowLabel)) continue;
        }
        for (let c = 0; c < row.cells.length; c++) {
          if (skipCols.has(c)) continue;
          const td = row.cells[c];
          if (!td || td.dataset.hkjcDone === '1') continue;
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
            for (const tn of tnodes) {
              if (tn.nodeValue.length > 2000) continue;
              const out = translateRaceListText(tn.nodeValue, rh2Map);
              if (out.changed) tn.nodeValue = out.text;
            }
            continue;
          }

          const hasBr = !!td.querySelector('br');
          const jpText = hasBr
            ? (() => {
                const tmp = new DOMParser().parseFromString(td.innerHTML.replace(/<br\s*\/?>/gi, '\n'), 'text/html').body;
                tmp.querySelectorAll('rt, rp').forEach((x) => x.remove());
                return (tmp.textContent || '').trim();
              })()
            : getTextWithoutRuby(td);
          const hasSep = /[、。，,\n\/／]/.test(jpText);
          const maxLen = hasSep ? 2000 : 90;
          if (!jpText || !JP_CHAR_RE.test(jpText) || jpText.length > maxLen) continue;

          const single = !hasSep ? translateRaceTextWithAffixes(jpText, '', rh2Map) : '';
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
                lines.forEach((line, idx) => {
                  if (idx > 0) td.appendChild(document.createElement('br'));
                  td.appendChild(document.createTextNode(line));
                });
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
    if (/\/rh2\.html$/i.test(location.pathname)) return;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const tnodes = [];
    let node;
    while ((node = walker.nextNode())) {
      const p = node.parentElement;
      if (!p) continue;
      if (/^(SCRIPT|STYLE|RT|RP|TITLE|TEXTAREA)$/i.test(p.tagName)) continue;
      if (p.closest('a[href], [data-hkjc-done="1"]')) continue;
      if (isNavMenuElement(p)) continue;
      const tbl = p.closest('table');
      if (tbl) continue;
      const val = node.nodeValue;
      if (!val || val.length > 2000 || !JP_CHAR_RE.test(val) || !hasKatakana(val)) continue;
      tnodes.push(node);
    }
    for (const tn of tnodes) {
      const out = translateRaceListText(tn.nodeValue, rh2Map);
      if (out.changed) {
        tn.nodeValue = out.text;
      }
    }
  }

  function replaceUpdateHistoryRaces(rh2Map) {
    const LABEL_RE = /(?:レース結果|歴代勝ち馬(?:一覧)?)[：:]/;
    const BLOCK_TAGS = new Set(['BR', 'P', 'DIV', 'TABLE', 'HR', 'UL', 'OL', 'LI']);

    function nodeCleanText(node) {
      if (node.nodeType === Node.TEXT_NODE) return node.nodeValue || '';
      if (node.nodeType === Node.ELEMENT_NODE) {
        if (/^(RT|RP|SCRIPT|STYLE)$/i.test(node.tagName)) return '';
        return getTextWithoutRuby(node);
      }
      return '';
    }

    function replaceInlineChunkRange(chunkNodes, startOffset, originalText, translatedText) {
      let cursor = 0;
      const toRemove = [];
      let anchorParent = null;
      let insertBeforeNode = null;

      for (const node of chunkNodes) {
        const txt = nodeCleanText(node);
        const nodeStart = cursor;
        const nodeEnd = cursor + txt.length;
        cursor = nodeEnd;

        if (nodeEnd <= startOffset) continue;
        if (!anchorParent) anchorParent = node.parentNode;

        if (node.nodeType === Node.TEXT_NODE && nodeStart < startOffset) {
          const keepLen = startOffset - nodeStart;
          node.nodeValue = node.nodeValue.slice(0, keepLen);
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
      toRemove.forEach((n) => n.remove());
    }

    function processContainer(container) {
      const children = Array.from(container.childNodes);
      const lines = [];
      let currentLine = [];
      for (const child of children) {
        if (child.nodeType === Node.ELEMENT_NODE && BLOCK_TAGS.has(child.tagName)) {
          if (currentLine.length > 0) {
            lines.push(currentLine);
            currentLine = [];
          }
        } else {
          currentLine.push(child);
        }
      }
      if (currentLine.length > 0) lines.push(currentLine);

      for (const lineNodes of lines) {
        const lineText = lineNodes.map(nodeCleanText).join('');
        if (!LABEL_RE.test(lineText)) continue;

        const chunks = [];
        let curChunk = [];
        for (const node of lineNodes) {
          if (node.nodeType === Node.ELEMENT_NODE && node.tagName === 'A') {
            if (curChunk.length > 0) {
              chunks.push(curChunk);
              curChunk = [];
            }
          } else {
            curChunk.push(node);
          }
        }
        if (curChunk.length > 0) chunks.push(curChunk);

        for (const chunk of chunks) {
          if (chunk.some((n) => n.nodeType === Node.ELEMENT_NODE && n.dataset && n.dataset.hkjcDone === '1')) {
            continue;
          }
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

          let translated = translateRaceTextWithAffixes(candidate, '', rh2Map);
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
    for (const el of candidates) {
      if (isNavMenuElement(el)) continue;
      const tbl = el.closest('table');
      if (tbl && isHorseRecordTable(tbl)) continue;
      if (el.querySelector('table')) continue;
      const txt = getTextWithoutRuby(el);
      if (!LABEL_RE.test(txt)) continue;
      processContainer(el);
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
    add(['カラ', '卻拉'], (rNorm, eNorm, curText) =>
      (rNorm === 'インターナショナルS' || curText === '國際錦標') ? '愛爾蘭國際錦標' : ''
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

  async function replaceAllRaces() {
    if (/\/rh2\.html$/i.test(location.pathname)) {
      replaceOnRh2Page();
      return;
    }

    const rh2Map = await getRh2Dictionary();
    const urlCache = loadJson(CACHE_KEY_URL, {});
    const pendingFetches = new Map();
    const pageCtx = detectPageCourseContext();

    replaceRacePageHeaderAndTitle(rh2Map, pageCtx);
    replaceStandaloneRaceLinks(rh2Map, urlCache, pendingFetches, pageCtx);
    replaceUpdateHistoryRaces(rh2Map);
    replaceOverviewPlainRaceCells(rh2Map);
    replaceStallionProgenyAndNotes(rh2Map);

    const tables = document.querySelectorAll('table');
    for (const table of tables) {
      let raceColIdx = -1;
      let courseColIdx = -1;

      for (let r = 0; r < table.rows.length; r++) {
        const row = table.rows[r];
        let rowRaceCol = -1;
        let rowCourseCol = -1;
        Array.from(row.cells).forEach((cell, idx) => {
          const t = getTextWithoutRuby(cell).replace(/\s+/g, '');
          if (
            rowRaceCol === -1 &&
            /^(?:レース名?|主なレース|競走名?|主な競走|歴代勝ち馬(?:一覧)?|重賞名?|重賞競走|大会名?|主な勝(?:ち)?鞍|勝利重賞|勝鞍)$/.test(t)
          ) {
            rowRaceCol = idx;
          }
          if (rowCourseCol === -1 && (t === '開催' || t === '競馬場' || t === '開催場')) {
            rowCourseCol = idx;
          }
        });

        if (rowRaceCol !== -1) {
          raceColIdx = rowRaceCol;
          courseColIdx = rowCourseCol;
          continue;
        }

        if (raceColIdx === -1) continue;
        const td = row.cells[raceColIdx];
        if (!td || td.colSpan > 1) continue;

        const courseCell = courseColIdx >= 0 ? row.cells[courseColIdx] : null;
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

        const directHkjc = lookupHkjcByJp(jpText);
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

        if (isJpCourse) continue;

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

    if (pendingFetches.size > 0) {
      const entries = Array.from(pendingFetches.entries());
      let cursor = 0;
      let cacheDirty = false;

      async function worker() {
        while (cursor < entries.length) {
          const [cacheKey, items] = entries[cursor++];
          const doc = await fetchHtmlDoc(items[0].fullUrl);
          const enName = extractEnglishTitleFromRacePage(doc);
          urlCache[cacheKey] = enName || '';
          cacheDirty = true;

          if (enName) {
            for (const item of items) {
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

      if (cacheDirty) {
        saveJson(CACHE_KEY_URL, urlCache);
      }
    }
  }

  ensureTypographyStyle();
  highlightThirdPlace();
  normalizeTableDateAndNames();
  replaceRacecourses();
  replaceAllRaces();
})();
