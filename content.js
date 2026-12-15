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

  function normalizeKanaOrthography(str) {
    return str
      .replace(/ヴァ/g, 'バ')
      .replace(/ヴィ/g, 'ビ')
      .replace(/ヴェ/g, 'ベ')
      .replace(/ヴォ/g, 'ボ')
      .replace(/ヴ/g, 'ブ')
      .replace(/ウィ/g, 'ウイ')
      .replace(/ウェ/g, 'ウエ')
      .replace(/ウォ/g, 'ウオ')
      .replace(/クィ/g, 'クイ')
      .replace(/クェ/g, 'クエ')
      .replace(/クォ/g, 'クオ')
      .replace(/クァ/g, 'クア')
      .replace(/グィ/g, 'グイ')
      .replace(/グェ/g, 'グエ')
      .replace(/グァ/g, 'グア')
      .replace(/ファ/g, 'フア')
      .replace(/フィ/g, 'フイ')
      .replace(/フェ/g, 'フエ')
      .replace(/フォ/g, 'フオ')
      .replace(/シェ/g, 'シエ')
      .replace(/ジェ/g, 'ジエ')
      .replace(/チェ/g, 'チエ')
      .replace(/ティ/g, 'テイ')
      .replace(/デュ/g, 'デユ')
      .replace(/テュ/g, 'テユ')
      .replace(/ツァ/g, 'ツア')
      .replace(/ツィ/g, 'ツイ')
      .replace(/ツェ/g, 'ツエ')
      .replace(/ツォ/g, 'ツオ');
  }

  function normalizeJpRaceKey(name) {
    return normalizeKanaOrthography(
      toHalfWidth(name)
        .replace(/\s+/g, '')
        .replace(/[・･＝='’]/g, '')
        .replace(/[―－—‐]/g, 'ー')
    )
      .replace(/ブリーダーズ(?:カップ|C)/gi, 'BC')
      .replace(/ステ[ーイ]クス$/i, 'S')
      .replace(/カップ$/i, 'C')
      .replace(/ハン(?:ディ|デ)(?:キャップ)?$/i, 'H')
      .replace(/トロフィー$/i, 'T')
      .replace(/ギニーズ$/i, 'ギニー')
      .replace(/(.+)金[杯盃]$/g, '$1ゴールドC')
      .replace(/(.+)銀[杯盃]$/g, '$1シルバーC')
      .replace(/メモリアル/g, '記念')
      .replace(/ジュ[ブベ]ナイル/g, 'ジュベナイル')
      .replace(/チャンピオンシップス$/g, 'チャンピオンシップ')
      .replace(/Ⅰ/g, '1')
      .replace(/Ⅱ/g, '2')
      .replace(/Ⅲ/g, '3')
      .replace(/Ⅳ/g, '4')
      .replace(/Ⅴ/g, '5')
      .replace(/Ⅵ/g, '6')
      .replace(/Ⅶ/g, '7')
      .replace(/Ⅷ/g, '8')
      .replace(/Ⅸ/g, '9')
      .replace(/Ⅹ/g, '10')
      .replace(/(?<![A-Za-z])VIII(?![A-Za-z])/g, '8')
      .replace(/(?<![A-Za-z])VII(?![A-Za-z])/g, '7')
      .replace(/(?<![A-Za-z])VI(?![A-Za-z])/g, '6')
      .replace(/(?<![A-Za-z])IV(?![A-Za-z])/g, '4')
      .replace(/(?<![A-Za-z])III(?![A-Za-z])/g, '3')
      .replace(/(?<![A-Za-z])II(?![A-Za-z])/g, '2')
      .replace(/(\d+)世/g, '$1')
      .toUpperCase();
  }

  function normalizeJpRaceFuzzy(name) {
    return normalizeJpRaceKey(name)
      .replace(/ー/g, '')
      .replace(/ッ/g, '')
      .replace(/([エケゲセゼテデネヘベペメレ])イ/g, '$1')
      .replace(/([オコゴソゾトドノホボポモヨロ])ウ/g, '$1');
  }

  function normalizeEnRaceKey(name) {
    return toHalfWidth(name)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/Ⅰ/g, 'i')
      .replace(/Ⅱ/g, 'ii')
      .replace(/Ⅲ/g, 'iii')
      .replace(/Ⅳ/g, 'iv')
      .replace(/Ⅴ/g, 'v')
      .replace(/Ⅵ/g, 'vi')
      .replace(/Ⅶ/g, 'vii')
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
    return normalizeCourseKey(name)
      .replace(/ー/g, '')
      .replace(/ッ/g, '')
      .replace(/([エケゲセゼテデネヘベペメレ])イ/g, '$1')
      .replace(/([オコゴソゾトドノホボポモヨロ])ウ/g, '$1');
  }

  function titleCase(str) {
    return str.replace(/\b([a-z])/g, (m, c) => c.toUpperCase());
  }

  const HKJC_COURSE_MAP_NORM = {};
  for (const [k, v] of Object.entries(HKJC_COURSE_MAP)) {
    HKJC_COURSE_MAP_NORM[k] = v;
    HKJC_COURSE_MAP_NORM[normalizeCourseKey(k)] = v;
  }
  const FALLBACK_EN_COURSE_MAP_NORM = {};
  for (const [k, v] of Object.entries(FALLBACK_EN_COURSE_MAP)) {
    FALLBACK_EN_COURSE_MAP_NORM[k] = v;
    FALLBACK_EN_COURSE_MAP_NORM[normalizeCourseKey(k)] = v;
  }
  const HKJC_COURSE_MAP_FUZZY = {};
  const FALLBACK_EN_COURSE_MAP_FUZZY = {};
  (function buildFuzzyCourseMaps() {
    const all = {};
    for (const [k, v] of Object.entries(HKJC_COURSE_MAP)) {
      const fk = normalizeCourseFuzzy(k);
      if (!all[fk]) all[fk] = { h: new Set(), f: new Set() };
      all[fk].h.add(v);
    }
    for (const [k, v] of Object.entries(FALLBACK_EN_COURSE_MAP)) {
      const fk = normalizeCourseFuzzy(k);
      if (!all[fk]) all[fk] = { h: new Set(), f: new Set() };
      all[fk].f.add(v);
    }
    for (const [fk, info] of Object.entries(all)) {
      if (info.h.size === 1 && info.f.size === 0) {
        HKJC_COURSE_MAP_FUZZY[fk] = Array.from(info.h)[0];
      } else if (info.h.size === 0 && info.f.size === 1) {
        FALLBACK_EN_COURSE_MAP_FUZZY[fk] = Array.from(info.f)[0];
      }
    }
  })();

  const HKJC_RACE_BY_JP_NORM = {};
  for (const [jp, hkjc] of Object.entries(DATA.HKJC_RACE_BY_JP)) {
    HKJC_RACE_BY_JP_NORM[jp] = hkjc;
    HKJC_RACE_BY_JP_NORM[normalizeJpRaceKey(jp)] = hkjc;
  }
  const FALLBACK_EN_RACE_BY_JP_NORM = {};
  for (const [jp, en] of Object.entries(DATA.FALLBACK_EN_RACE_BY_JP || {})) {
    FALLBACK_EN_RACE_BY_JP_NORM[jp] = en;
    FALLBACK_EN_RACE_BY_JP_NORM[normalizeJpRaceKey(jp)] = en;
  }
  const HKJC_RACE_BY_JP_FUZZY = {};
  const FALLBACK_EN_RACE_BY_JP_FUZZY = {};
  (function buildFuzzyRaceMaps() {
    const all = {};
    for (const [jp, hkjc] of Object.entries(DATA.HKJC_RACE_BY_JP)) {
      const fk = normalizeJpRaceFuzzy(jp);
      if (!all[fk]) all[fk] = { h: new Set(), f: new Set() };
      all[fk].h.add(hkjc);
    }
    for (const [jp, en] of Object.entries(DATA.FALLBACK_EN_RACE_BY_JP || {})) {
      const fk = normalizeJpRaceFuzzy(jp);
      if (!all[fk]) all[fk] = { h: new Set(), f: new Set() };
      all[fk].f.add(en);
    }
    for (const [fk, info] of Object.entries(all)) {
      if (info.h.size === 1 && info.f.size === 0) {
        HKJC_RACE_BY_JP_FUZZY[fk] = Array.from(info.h)[0];
      } else if (info.h.size === 0 && info.f.size === 1) {
        FALLBACK_EN_RACE_BY_JP_FUZZY[fk] = Array.from(info.f)[0];
      }
    }
  })();

  const UNIQUE_STEM_HKJC = {};
  (function buildUniqueStemMaps() {
    const BARE_REGION_RE = /^(?:アメリカ|イギリス|フランス|ドイツ|イタリア|オーストラリア|カナダ|アイルランド|ニュージーランド|ドバイ|サウジ|シンガポール|ジャパン|ホンコン|マカオ|アルゼンチン|ブラジル|チリ|ペルー|ウルグアイ|南アフリカ|ヨーロッパ|ケンタッキー|ニューヨーク|カリフォルニア|フロリダ|エクリプス)$/;
    const stemAll = {};
    function reg(k, val, isHkjc) {
      const m = k.match(/^(.+?)(S|H|大賞)$/);
      if (!m) return;
      const stem = m[1];
      if (stem.length < 4 || BARE_REGION_RE.test(stem)) return;
      if (!stemAll[stem]) stemAll[stem] = { hkjc: new Set(), fb: new Set() };
      if (isHkjc) stemAll[stem].hkjc.add(val);
      else stemAll[stem].fb.add(val);
    }
    for (const [k, v] of Object.entries(HKJC_RACE_BY_JP_NORM)) {
      reg(normalizeJpRaceKey(k), v, true);
    }
    for (const [k, v] of Object.entries(FALLBACK_EN_RACE_BY_JP_NORM)) {
      reg(normalizeJpRaceKey(k), v, false);
    }
    for (const [stem, info] of Object.entries(stemAll)) {
      if (info.hkjc.size === 1 && info.fb.size === 0) {
        UNIQUE_STEM_HKJC[stem] = Array.from(info.hkjc)[0];
      }
    }
  })();

  function lookupHkjcByJp(jpName) {
    if (!jpName) return '';
    const divMatch = jpName.match(/^(.+?)[（(]分割(\d+)[）)]$/);
    if (divMatch) {
      const baseRes = lookupHkjcByJp(divMatch[1].trim());
      if (baseRes) return `${baseRes} (Div. ${divMatch[2]})`;
    }
    const norm = normalizeJpRaceKey(jpName);
    const direct = HKJC_RACE_BY_JP_NORM[jpName] || HKJC_RACE_BY_JP_NORM[norm];
    if (direct) return direct;
    if (norm.endsWith('H')) {
      const swapS = HKJC_RACE_BY_JP_NORM[`${norm.slice(0, -1)}S`];
      if (swapS) return swapS;
    } else if (norm.endsWith('S')) {
      const swapH = HKJC_RACE_BY_JP_NORM[`${norm.slice(0, -1)}H`];
      if (swapH) return swapH;
    }
    const fuzzy = normalizeJpRaceFuzzy(jpName);
    const fuzzyHit = HKJC_RACE_BY_JP_FUZZY[fuzzy];
    if (fuzzyHit) return fuzzyHit;
    if (fuzzy.endsWith('H')) {
      const swapS = HKJC_RACE_BY_JP_FUZZY[`${fuzzy.slice(0, -1)}S`];
      if (swapS) return swapS;
    } else if (fuzzy.endsWith('S')) {
      const swapH = HKJC_RACE_BY_JP_FUZZY[`${fuzzy.slice(0, -1)}H`];
      if (swapH) return swapH;
    }

    if (!/[SHCT賞杯盃記念特別]$/.test(norm) && UNIQUE_STEM_HKJC[norm]) {
      return UNIQUE_STEM_HKJC[norm];
    }

    const parenMatch = jpName.match(/^([^（(]+)[（(]([^）)]+)[）)]$/);
    if (parenMatch && !/^(?:米|英|仏|愛|独|伊|豪|加|南ア|SA|ＳＡ|NZ|ＮＺ)$/.test(parenMatch[2].trim())) {
      const outer = parenMatch[1].trim();
      const inner = parenMatch[2].trim();
      if (outer && outer !== '天皇賞') {
        const hitOuter = HKJC_RACE_BY_JP_NORM[outer] || HKJC_RACE_BY_JP_NORM[normalizeJpRaceKey(outer)] || HKJC_RACE_BY_JP_FUZZY[normalizeJpRaceFuzzy(outer)];
        if (hitOuter) return hitOuter;
      }
      if (inner) {
        const hitInner = HKJC_RACE_BY_JP_NORM[inner] || HKJC_RACE_BY_JP_NORM[normalizeJpRaceKey(inner)] || HKJC_RACE_BY_JP_FUZZY[normalizeJpRaceFuzzy(inner)];
        if (hitInner) return hitInner;
      }
    }
    return '';
  }

  function lookupFallbackEnByJp(jpName) {
    if (!jpName) return '';
    const divMatch = jpName.match(/^(.+?)[（(]分割(\d+)[）)]$/);
    if (divMatch) {
      const baseRes = lookupFallbackEnByJp(divMatch[1].trim());
      if (baseRes) return `${baseRes} (Div. ${divMatch[2]})`;
    }
    const norm = normalizeJpRaceKey(jpName);
    const direct = FALLBACK_EN_RACE_BY_JP_NORM[jpName] || FALLBACK_EN_RACE_BY_JP_NORM[norm];
    if (direct) return direct;
    if (norm.endsWith('H')) {
      const swapS = FALLBACK_EN_RACE_BY_JP_NORM[`${norm.slice(0, -1)}S`];
      if (swapS) return swapS.replace(/\bStakes$/, 'Handicap');
    } else if (norm.endsWith('S')) {
      const swapH = FALLBACK_EN_RACE_BY_JP_NORM[`${norm.slice(0, -1)}H`];
      if (swapH) return swapH.replace(/\bHandicap$/, 'Stakes');
    }
    const fuzzy = normalizeJpRaceFuzzy(jpName);
    const fuzzyHit = FALLBACK_EN_RACE_BY_JP_FUZZY[fuzzy];
    if (fuzzyHit) return fuzzyHit;
    if (fuzzy.endsWith('H')) {
      const swapS = FALLBACK_EN_RACE_BY_JP_FUZZY[`${fuzzy.slice(0, -1)}S`];
      if (swapS) return swapS.replace(/\bStakes$/, 'Handicap');
    } else if (fuzzy.endsWith('S')) {
      const swapH = FALLBACK_EN_RACE_BY_JP_FUZZY[`${fuzzy.slice(0, -1)}H`];
      if (swapH) return swapH.replace(/\bHandicap$/, 'Stakes');
    }
    return '';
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

  const HKJC_RACE_BY_EN_NORM = {};
  for (const [en, hkjc] of Object.entries(HKJC_RACE_BY_EN)) {
    HKJC_RACE_BY_EN_NORM[en] = hkjc;
    HKJC_RACE_BY_EN_NORM[normalizeEnRaceKey(en)] = hkjc;
  }

  function lookupHkjcByEn(enName) {
    if (!enName) return '';
    const key = normalizeEnRaceKey(enName);
    if (HKJC_RACE_BY_EN_NORM[key]) return HKJC_RACE_BY_EN_NORM[key];

    const noThe = key.replace(/^the\s+/, '');
    if (noThe !== key && HKJC_RACE_BY_EN_NORM[noThe]) return HKJC_RACE_BY_EN_NORM[noThe];

    const trimmed = noThe.replace(/\s+(stakes|handicap|invitational stakes|invitational|s)$/, '');
    if (HKJC_RACE_BY_EN_NORM[trimmed]) return HKJC_RACE_BY_EN_NORM[trimmed];

    const noPrix = key.replace(/^(prix\s+(du|de\s+la|de\s+l|des|de|d)\s+|prix\s+)/, '');
    if (HKJC_RACE_BY_EN_NORM[noPrix]) return HKJC_RACE_BY_EN_NORM[noPrix];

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
    const firstRow = table.rows && table.rows[0];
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

  function normalizeDateCell(td) {
    const target = td.querySelector('a') || td;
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
    td.querySelectorAll('a, ruby').forEach((el) => {
      el.style.setProperty('white-space', 'nowrap', 'important');
    });
  }

  function normalizeTableDateAndNames() {
    const tables = document.querySelectorAll('table');
    for (const table of tables) {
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
          if (/^(着順|馬場|馬場状態|頭数|馬番|枠|枠番|枠順|人気|斤量|距離|コース|タイム(?:[（(]着差[）)])?|着差|格|グレード|性齢)$/.test(t)) {
            rowCompactCols.push(idx);
          }
        });

        if (rowDateCols.length > 0 || rowPersonCols.length > 0 || rowCompactCols.length > 0) {
          dateCols = rowDateCols;
          personCols = rowPersonCols;
          compactCols = rowCompactCols;
          table.style.setProperty('table-layout', 'auto', 'important');
          rowDateCols.forEach((i) => {
            const c = row.cells[i];
            if (c) {
              c.style.setProperty('white-space', 'nowrap', 'important');
              c.style.setProperty('width', 'auto', 'important');
            }
          });
          rowPersonCols.forEach((i) => {
            const c = row.cells[i];
            if (c) {
              c.style.setProperty('white-space', 'nowrap', 'important');
              c.style.setProperty('width', 'auto', 'important');
            }
          });
          rowCompactCols.forEach((i) => {
            const c = row.cells[i];
            if (c) {
              c.style.setProperty('white-space', 'nowrap', 'important');
              c.style.setProperty('width', 'auto', 'important');
            }
          });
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

    const key = normalizeCourseKey(jpText);
    if (HKJC_COURSE_MAP_NORM[jpText]) return HKJC_COURSE_MAP_NORM[jpText];
    if (HKJC_COURSE_MAP_NORM[key]) return HKJC_COURSE_MAP_NORM[key];
    if (FALLBACK_EN_COURSE_MAP_NORM[jpText]) return FALLBACK_EN_COURSE_MAP_NORM[jpText];
    if (FALLBACK_EN_COURSE_MAP_NORM[key]) return FALLBACK_EN_COURSE_MAP_NORM[key];
    const fk = normalizeCourseFuzzy(jpText);
    if (HKJC_COURSE_MAP_FUZZY[fk]) return HKJC_COURSE_MAP_FUZZY[fk];
    if (FALLBACK_EN_COURSE_MAP_FUZZY[fk]) return FALLBACK_EN_COURSE_MAP_FUZZY[fk];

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

      for (let i = 0; i < Math.min(lines.length, 6); i++) {
        const line = lines[i];
        if (STOP_LINE_RE.test(line)) break;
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
    const trailRe = /(?:\s*[\(（](?:(?:米|英|仏|愛|独|伊|豪|加|新|南ア|香|日|亜|伯|智|秘|宇|SA|NZ|UAE)?\s*(?:G[I123ⅠⅡⅢ]+|Jpn[I123ⅠⅡⅢ]+|L|PrH|NHF|障碍|障害|芝|ダート|ダ)|\d+回|\d+連覇|連覇|\d+勝)[\)）]|\s*(?:18|19|20)\d{2}年?|\s*['’]\d{2}|\s*\d+回|\s*\d+連覇|\s*連覇|\s*\d+勝|\s*\d+着|\s*×\d+|\s*優勝|\s*制覇|\s*など|\s*ほか|\s*他|\s*等)$/;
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

  function replaceRacePageHeaderAndTitle(rh2Map) {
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
      const combined = leadText.replace(/\s+/g, '').trim();
      if (combined && JP_CHAR_RE.test(combined)) {
        const translated = translateRaceTextWithAffixes(combined, pageEnTitle, rh2Map);
        if (translated && translated !== combined) {
          leadNodes.forEach((n) => n.remove());
          el.insertBefore(document.createTextNode(`${translated} `), el.firstChild);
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

    const courseEntries = Object.entries({ ...FALLBACK_EN_COURSE_MAP, ...HKJC_COURSE_MAP })
      .sort((a, b) => b[0].length - a[0].length);

    let appliedPageHkjc = false;
    for (const tn of textNodes) {
      const parent = tn.parentElement;
      if (!parent || parent.closest('[data-hkjc-done="1"]')) continue;

      const inHeadingOrHeaderBox =
        /^H[1-3]$/i.test(parent.tagName) ||
        parent.closest('h1, h2, h3') ||
        (parent.closest('table') && parent.closest('table').rows.length <= 3 && !parent.closest('table').textContent.includes('着順'));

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
        translateRaceTextWithAffixes(titleClean, pageEnTitle, rh2Map) ||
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

  function replaceStandaloneRaceLinks(rh2Map, urlCache, pendingFetches) {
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
        const resolved = lookupHkjcByJp(racePart) || lookupFallbackEnByJp(racePart) || resolveFinalRaceName(racePart, rh2En);
        if (resolved) {
          a.textContent = `${resolved}${suffix}`;
          a.dataset.hkjcDone = '1';
          if (!a.title) a.title = `原日文：${jpText}`;
          continue;
        }
        if (hasKatakana(racePart) && urlCache && pendingFetches) {
          let urlObj;
          try {
            urlObj = new URL(a.getAttribute('href'), location.href);
          } catch {
            urlObj = null;
          }
          if (urlObj && urlObj.origin === location.origin && /\.html?$/i.test(urlObj.pathname)) {
            const cacheKey = urlObj.pathname;
            if (Object.prototype.hasOwnProperty.call(urlCache, cacheKey)) {
              const cachedEn = urlCache[cacheKey];
              const finalName = resolveFinalRaceName(racePart, cachedEn);
              if (finalName) {
                a.textContent = `${finalName}${suffix}`;
                a.dataset.hkjcDone = '1';
                if (!a.title) a.title = `原日文：${jpText}`;
              }
            } else {
              if (!pendingFetches.has(cacheKey)) pendingFetches.set(cacheKey, []);
              pendingFetches.get(cacheKey).push({ el: a, jpText: racePart, fullUrl: urlObj.href, suffix });
            }
          }
        }
        continue;
      }

      const directTranslated = translateRaceTextWithAffixes(jpText, '', rh2Map);
      if (directTranslated) {
        applyRaceName(a, jpText, directTranslated, '');
        a.dataset.hkjcDone = '1';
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
    const segs = withParens.split(/([、。，,\n\/／]+)/);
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

          if (td.querySelector('a[href]')) {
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
          if (!translated && candidate.includes('、')) {
            const parts = candidate.split('、');
            let changed = false;
            const mapped = parts.map((p) => {
              const res = translateRaceTextWithAffixes(p.trim(), '', rh2Map);
              if (res) {
                changed = true;
                return res;
              }
              return p;
            });
            if (changed) translated = mapped.join('、');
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

  async function replaceAllRaces() {
    if (/\/rh2\.html$/i.test(location.pathname)) {
      replaceOnRh2Page();
      return;
    }

    const rh2Map = await getRh2Dictionary();
    const urlCache = loadJson(CACHE_KEY_URL, {});
    const pendingFetches = new Map();

    replaceRacePageHeaderAndTitle(rh2Map);
    replaceStandaloneRaceLinks(rh2Map, urlCache, pendingFetches);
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
        const targetEl = link || td;
        const curText = getTextWithoutRuby(targetEl);
        const rawJp = targetEl.dataset.origJp || curText;

        if (origCourse) {
          const rNorm = normalizeJpRaceKey(rawJp);
          const eNorm = normalizeEnRaceKey(curText);
          let disambig = '';
          if (/^(?:沙田|シャティン|跑馬地|ハッピーバレー|ハッピーヴァレー)$/.test(origCourse)) {
            if (rNorm === 'スプリントC') disambig = '短途錦標';
            else if (rNorm === 'クラシックマイル') disambig = '香港經典一哩賽';
            else if (rNorm === 'クラシックC') disambig = '香港經典盃';
            else if (rNorm === 'スチュワーズC') disambig = '董事盃';
            else if (rNorm === 'チャンピオンズマイル') disambig = '冠軍一哩賽';
          } else if (/^(?:フレミントン|費明頓)$/.test(origCourse)) {
            if (rNorm === 'チャンピオンズマイル' || rNorm === 'ケネディチャンピオンズマイル' || eNorm === 'champions mile' || curText === '冠軍一哩賽') disambig = '澳洲冠軍一哩錦標';
            else if (rNorm === 'チャンピオンズスプリント' || rNorm === 'チャンピオンズスプリントS' || eNorm === 'champions sprint' || curText === '英國冠軍短途錦標' || curText === '冠軍短途錦標') disambig = '澳洲冠軍短途錦標';
            else if (rNorm === 'チャンピオンズS' || eNorm === 'champions stakes') disambig = '澳洲冠軍錦標';
            else if (rNorm === 'オークス' || curText === '日本橡樹大賽') disambig = '維多利亞賽馬會橡樹大賽';
          } else if (/^(?:アスコット|雅士谷)$/.test(origCourse)) {
            if (rNorm === 'チャンピオンズスプリント' || rNorm === 'チャンピオンズスプリントS' || curText === 'VRC冠軍短途錦標' || curText === '冠軍短途錦標') disambig = '英國冠軍短途錦標';
            else if (rNorm === 'チャンピオンS') disambig = '英國冠軍錦標';
            else if (rNorm === 'ゴールドC' || eNorm === 'gold cup') disambig = '雅士谷金盃';
            else if (rNorm === 'キングチャールズ3世S' || rNorm === 'キングチャールズ3S') disambig = '英皇查理斯三世錦標';
          } else if (/^(?:ランドウィック|蘭域)$/.test(origCourse)) {
            if (rNorm === 'キングチャールズ3世S' || rNorm === 'キングチャールズ3S' || curText === '英皇查理斯三世錦標') disambig = '英皇查理斯三世錦標（澳）';
          } else if (/^(?:レパーズタウン|李奧帕)$/.test(origCourse)) {
            if (rNorm === 'チャンピオンS' || curText === '英國冠軍錦標') disambig = '愛爾蘭冠軍錦標';
          } else if (/^(?:カラ|卻拉)$/.test(origCourse)) {
            if (rNorm === 'インターナショナルS' || curText === '國際錦標') disambig = '愛爾蘭國際錦標';
          } else if (/^(?:グッドウッド|古活)$/.test(origCourse)) {
            if (rNorm === 'スチュワーズC' || curText === '董事盃') disambig = '董事盃（英）';
          } else if (/^(?:サラトガ|沙拉托加)$/.test(origCourse)) {
            if (rNorm === 'ホープフルS' || rNorm === 'ホップフルS' || curText === '希望錦標') disambig = '希望錦標（美）';
          } else if (/^(?:キーンランド|堅蘭)$/.test(origCourse)) {
            if (rNorm === 'フェニックスS' || curText === '鳳凰錦標') disambig = '鳳凰錦標（美）';
          } else if (/^(?:オークローンパーク|奧克朗園)$/.test(origCourse)) {
            if (rNorm === 'ファンタジーS' || curText === '幻想錦標') disambig = '幻想錦標（美）';
          } else if (/^(?:グレイヴィル|グレイビル|基維爾)$/.test(origCourse)) {
            if (rNorm === 'ゴールデンスリッパー' || curText === '金拖鞋大賽') disambig = 'Golden Slipper (SA)';
          } else if (/^(?:ケニルワース|凱尼沃斯)$/.test(origCourse)) {
            if (rNorm === 'クイーンズプレート' || eNorm === 'queen s plate' || eNorm === 'queens plate') disambig = '女皇碟';
            else if (rNorm === 'キングスプレート' || eNorm === 'king s plate' || eNorm === 'kings plate') disambig = '國王碟';
          } else if (/^(?:サンクルー|聖格盧|シャンティイ|シャンティ|尚蒂伊|メゾンラフィット|拉菲特廣場|邁松拉菲特|ドーヴィル|多維爾)$/.test(origCourse)) {
            if (rNorm === 'エクリプス賞' || eNorm === 'prix eclipse') disambig = '日蝕錦標';
          }
          if (disambig) {
            applyRaceName(targetEl, rawJp, disambig, '');
            targetEl.dataset.hkjcDone = '1';
            continue;
          }
        }

        if (targetEl.dataset.hkjcDone === '1') continue;

        const jpText = curText;
        if (!jpText || !JP_CHAR_RE.test(jpText)) continue;

        const directHkjc = lookupHkjcByJp(jpText);
        if (directHkjc) {
          applyRaceName(targetEl, jpText, directHkjc, '');
          targetEl.dataset.hkjcDone = '1';
          continue;
        }
        const directFallbackEn = lookupFallbackEnByJp(jpText);
        if (directFallbackEn) {
          applyRaceName(targetEl, jpText, directFallbackEn, directFallbackEn);
          targetEl.dataset.hkjcDone = '1';
          continue;
        }
        const genericClass = resolveGenericClassRaceName(jpText);
        if (genericClass) {
          applyRaceName(targetEl, jpText, genericClass, '');
          targetEl.dataset.hkjcDone = '1';
          continue;
        }

        if (isJpCourse) continue;

        const rh2En = rh2Map[jpText] || rh2Map[normalizeJpRaceKey(jpText)];
        if (rh2En) {
          const finalName = resolveFinalRaceName(jpText, rh2En);
          if (finalName) {
            applyRaceName(targetEl, jpText, finalName, rh2En);
            targetEl.dataset.hkjcDone = '1';
          }
          continue;
        }

        const rubyHint = extractRubyEnglishHint(td);
        if (rubyHint) {
          const hkjcFromHint = lookupHkjcByEn(rubyHint);
          if (hkjcFromHint) {
            applyRaceName(targetEl, jpText, hkjcFromHint, rubyHint);
            targetEl.dataset.hkjcDone = '1';
            continue;
          }
        }

        if (link) {
          let urlObj;
          try {
            urlObj = new URL(link.getAttribute('href'), location.href);
          } catch {
            urlObj = null;
          }

          if (urlObj && urlObj.origin === location.origin && /\.html?$/i.test(urlObj.pathname)) {
            const cacheKey = urlObj.pathname;
            if (Object.prototype.hasOwnProperty.call(urlCache, cacheKey)) {
              const cachedEn = urlCache[cacheKey];
              const finalName = resolveFinalRaceName(jpText, cachedEn);
              if (finalName) {
                applyRaceName(targetEl, jpText, finalName, cachedEn);
                targetEl.dataset.hkjcDone = '1';
              }
              continue;
            }
            if (!pendingFetches.has(cacheKey)) {
              pendingFetches.set(cacheKey, []);
            }
            pendingFetches.get(cacheKey).push({ el: targetEl, jpText, fullUrl: urlObj.href });
            continue;
          }
        }

        const fallbackEn = FALLBACK_EN_RACE_BY_JP_NORM[jpText] || FALLBACK_EN_RACE_BY_JP_NORM[normalizeJpRaceKey(jpText)] || '';
        if (fallbackEn) {
          applyRaceName(targetEl, jpText, fallbackEn, fallbackEn);
          targetEl.dataset.hkjcDone = '1';
          continue;
        }
        const rubyEn = buildEnNameFromRuby(td);
        if (rubyEn) {
          const finalName = resolveFinalRaceName(jpText, rubyEn);
          if (finalName) {
            applyRaceName(targetEl, jpText, finalName, rubyEn);
            targetEl.dataset.hkjcDone = '1';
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

  function enhanceRaceDetailLayout() {
    if (/\/rh2\.html$/i.test(location.pathname)) return;
    if (isHorseProfilePage()) return;

    const tables = Array.from(document.querySelectorAll('table'));
    const resultTables = tables.filter((tbl) => {
      if (isNavMenuElement(tbl) || tbl.rows.length < 2) return false;
      const head = getTextWithoutRuby(tbl.rows[0]).replace(/\s+/g, '');
      return head.includes('着順') && head.includes('馬名');
    });
    if (resultTables.length === 0) return;

    if (document.body) {
      document.body.classList.add('ahonoora-race-detail');
    }

    resultTables.forEach((tbl) => {
      tbl.classList.add('ahonoora-race-result-table');
      tbl.removeAttribute('width');
      if (tbl.rows[0]) {
        Array.from(tbl.rows[0].cells).forEach((cell) => {
          cell.removeAttribute('width');
        });
      }
    });

    for (const tbl of tables) {
      if (isNavMenuElement(tbl) || resultTables.includes(tbl)) continue;
      if (tbl.rows.length <= 3 && tbl.getAttribute('bordercolor') && tbl.getAttribute('cellpadding')) {
        tbl.classList.add('ahonoora-race-info-box');
        break;
      }
    }

    if (!document.getElementById('ahonoora-hkjc-layout-style')) {
      const style = document.createElement('style');
      style.id = 'ahonoora-hkjc-layout-style';
      style.textContent = `
        body.ahonoora-race-detail {
          font-size: 16px !important;
          line-height: 1.5 !important;
        }
        body.ahonoora-race-detail table {
          font-size: 15px !important;
          line-height: 1.45 !important;
        }
        body.ahonoora-race-detail #dropmenu {
          width: min(1140px, 94vw) !important;
          height: auto !important;
        }
        body.ahonoora-race-detail #dropmenu > li > a {
          font-size: 15px !important;
          padding: 10px 0 8px !important;
        }
        body.ahonoora-race-detail table.ahonoora-race-info-box {
          min-width: min(860px, 92vw) !important;
          max-width: 94vw !important;
          width: auto !important;
        }
        body.ahonoora-race-detail table.ahonoora-race-info-box td {
          padding: 16px 24px !important;
          text-align: center !important;
          line-height: 1.65 !important;
        }
        body.ahonoora-race-detail table.ahonoora-race-info-box big {
          font-size: 26px !important;
          line-height: 1.3 !important;
        }
        body.ahonoora-race-detail table.ahonoora-race-info-box small {
          font-size: 17px !important;
          line-height: 1.5 !important;
        }
        body.ahonoora-race-detail table.ahonoora-race-result-table {
          width: min(1180px, 94vw) !important;
          max-width: 96vw !important;
          table-layout: auto !important;
          border-collapse: collapse !important;
        }
        body.ahonoora-race-detail table.ahonoora-race-result-table td,
        body.ahonoora-race-detail table.ahonoora-race-result-table th {
          width: auto !important;
          padding: 7px 10px !important;
        }
        body.ahonoora-race-detail table.ahonoora-race-result-table tr:first-child td,
        body.ahonoora-race-detail table.ahonoora-race-result-table tr:first-child th {
          white-space: nowrap !important;
          padding: 8px 10px !important;
        }
        body.ahonoora-race-detail ruby {
          ruby-align: center;
        }
        body.ahonoora-race-detail ruby rt {
          font-size: 0.72em !important;
          line-height: 1.1 !important;
        }
      `;
      (document.head || document.documentElement).appendChild(style);
    }
  }

  enhanceRaceDetailLayout();
  highlightThirdPlace();
  normalizeTableDateAndNames();
  replaceRacecourses();
  replaceAllRaces();
})();
