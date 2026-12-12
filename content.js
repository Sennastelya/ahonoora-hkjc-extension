(function () {
  'use strict';

  const DATA = window.AHONOORA_HKJC_DATA;
  if (!DATA) return;

  // ========================
  // 1. 基础配置
  // ========================
  // 仅修改季军（3着）为浅铜色，冠亚军保持 ahonoora 原本配色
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

  // ========================
  // 2. 工具函数
  // ========================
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
    const clone = el.cloneNode(true);
    clone.querySelectorAll('rt, rp').forEach((n) => n.remove());
    return clone.textContent.replace(/\s+/g, ' ').trim();
  }

  function normalizeJpRaceKey(name) {
    return toHalfWidth(name)
      .replace(/\s+/g, '')
      .replace(/[・･]/g, '')
      .replace(/[―－—‐]/g, 'ー')
      .replace(/ヴァ/g, 'バ')
      .replace(/ヴィ/g, 'ビ')
      .replace(/ヴェ/g, 'ベ')
      .replace(/ヴォ/g, 'ボ')
      .replace(/ヴ/g, 'ブ')
      .replace(/ウィ/g, 'ウイ')
      .replace(/ブリーダーズ(?:カップ|C)/gi, 'BC')
      .replace(/ステークス$/i, 'S')
      .replace(/カップ$/i, 'C')
      .replace(/ハンデキャップ$/i, 'H')
      .replace(/トロフィー$/i, 'T')
      .replace(/メモリアル/g, '記念')
      .replace(/Ⅱ/g, '2')
      .replace(/Ⅲ/g, '3')
      .replace(/Ⅳ/g, '4')
      .replace(/Ⅵ/g, '6')
      .replace(/Ⅶ/g, '7')
      .toUpperCase();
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
    return toHalfWidth(name)
      .replace(/\s+/g, '')
      .replace(/[・･]/g, '')
      .replace(/[―－—‐]/g, 'ー')
      .replace(/競馬場$/, '');
  }

  function titleCase(str) {
    return str.replace(/\b([a-z])/g, (m, c) => c.toUpperCase());
  }

  // 预构建归一化日文赛事 -> HKJC 译名索引，以及无港译片假名赛事的英文兜底索引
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

    // 兼容带括号副称（如「優駿牝馬（オークス）」「東京優駿（日本ダービー）」），跳过「天皇賞（春/秋）」及国家后缀（如「メイトロンS（米）」）避免丢失国别区分
    const parenMatch = jpName.match(/^([^（(]+)[（(]([^）)]+)[）)]$/);
    if (parenMatch && !/^(?:米|英|仏|愛|独|伊|豪|加|南ア|SA|ＳＡ|NZ|ＮＺ)$/.test(parenMatch[2].trim())) {
      const outer = parenMatch[1].trim();
      const inner = parenMatch[2].trim();
      if (outer && outer !== '天皇賞') {
        const hitOuter = HKJC_RACE_BY_JP_NORM[outer] || HKJC_RACE_BY_JP_NORM[normalizeJpRaceKey(outer)];
        if (hitOuter) return hitOuter;
      }
      if (inner) {
        const hitInner = HKJC_RACE_BY_JP_NORM[inner] || HKJC_RACE_BY_JP_NORM[normalizeJpRaceKey(inner)];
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
    return '';
  }

  // 常见通用赛事级别/班次片假名规范化（如 オープン、1勝クラス、クラス2S、アラブ系 等）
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
    const clsMatch = hw.match(/^クラス(\d+)(?:([SHCT]|ステークス|ハンデキャップ|ハンデ|カップ|トロフィー))?$/i);
    if (clsMatch) {
      const num = clsMatch[1];
      const suf = (clsMatch[2] || '').toUpperCase();
      if (suf === 'S' || suf === 'ステークス') return `Class ${num} Stakes`;
      if (suf === 'H' || suf === 'ハンデ' || suf === 'ハンデキャップ') return `Class ${num} Handicap`;
      if (suf === 'C' || suf === 'カップ') return `Class ${num} Cup`;
      if (suf === 'T' || suf === 'トロフィー') return `Class ${num} Trophy`;
      return `Class ${num}`;
    }
    if (/^メイドン(?:S|ステークス)?$/i.test(hw)) return 'Maiden Stakes';
    if (/^未勝利プレート$/i.test(hw)) return 'Maiden Plate';
    if (/^未勝利(?:S|ステークス)$/i.test(hw)) return 'Maiden Stakes';
    if (/^未勝利クレーミング$/i.test(hw)) return 'Maiden Claiming';
    if (/^未勝利ハードル$/i.test(hw)) return 'Maiden Hurdle';
    if (/^(?:ノーヴィス|ノビス)(?:S|ステークス)?$/i.test(hw)) return 'Novice Stakes';
    if (/^アローワンス(?:S|ステークス|競走)?$/i.test(hw)) return 'Allowance';
    if (/^クレーミング(?:S|ステークス|競走)?$/i.test(hw)) return 'Claiming';
    if (/^ハンデ(?:キャップ)?(?:競走)?$/i.test(hw)) return 'Handicap';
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
    // 日本地方競馬（NAR）纯血/阿拉伯及年龄/分级片假名班次（如 サラ3歳、アラA2B1特別、4歳ア、A1イ特別、D1ニ 等）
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

    const trimmed = key.replace(/\s+(stakes|handicap|invitational stakes|invitational)$/, '');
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
      // 忽略存储异常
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

  // ========================
  // 3. 页面与表格判断
  // ========================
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

  // ========================
  // 4. 功能一：马匹个人战绩页仅季军（3着）浅铜色高亮
  // ========================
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

  // ========================
  // 5. 功能二：统一日期列与人名列单行显示
  // ========================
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

  function normalizeTableDateAndNames() {
    const tables = document.querySelectorAll('table');
    for (const table of tables) {
      let dateCols = [];
      let personCols = [];

      for (let r = 0; r < table.rows.length; r++) {
        const row = table.rows[r];
        const rowDateCols = [];
        const rowPersonCols = [];

        Array.from(row.cells).forEach((cell, idx) => {
          const t = getTextWithoutRuby(cell).replace(/\s+/g, '');
          if (/^(施行年|年月日|開催日|日付|月日)$/.test(t)) {
            rowDateCols.push(idx);
          }
          if (t.includes('騎手') || t.includes('調教師')) {
            rowPersonCols.push(idx);
          }
        });

        if (rowDateCols.length > 0 || rowPersonCols.length > 0) {
          dateCols = rowDateCols;
          personCols = rowPersonCols;
          table.style.setProperty('table-layout', 'auto', 'important');
          rowDateCols.forEach((i) => row.cells[i]?.style.setProperty('white-space', 'nowrap', 'important'));
          rowPersonCols.forEach((i) => row.cells[i]?.style.setProperty('white-space', 'nowrap', 'important'));
          continue;
        }

        if (dateCols.length === 0 && personCols.length === 0) continue;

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
      }
    }
  }

  // ========================
  // 6. 功能三：片假名赛马场替换为香港赛马会译名（无译名则回退英文，原汉字不改）
  // ========================
  function resolveCourseName(td, jpText) {
    if (!hasKatakana(jpText)) return '';

    const key = normalizeCourseKey(jpText);
    if (HKJC_COURSE_MAP[key]) return HKJC_COURSE_MAP[key];
    if (FALLBACK_EN_COURSE_MAP[key]) return FALLBACK_EN_COURSE_MAP[key];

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

  // ========================
  // 7. 功能四：全站赛事标题、详情页抬头、主页/列表链接与表格替换为港译
  // ========================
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
    const body = doc.body.cloneNode(true);
    body.querySelectorAll('script, style, form, iframe, img, object, embed, rt, rp').forEach((n) => n.remove());

    // 移除导航栏以及所有赛果/历代胜马数据表，防止将头马名称（如 Camelot）误判为赛事英文名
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
    targetEl.textContent = finalName;
    if (!targetEl.title) {
      targetEl.title = enHint && enHint !== finalName
        ? `原日文名：${originalJp} / 英文：${enHint}`
        : `原日文名：${originalJp}`;
    }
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
    const m = trimmed.match(
      /^(\d{4}年?\s*)?(.+?)(\s*(?:[\(（](?:G[I123ⅠⅡⅢ]+|Jpn[I123ⅠⅡⅢ]+|L|PrH|\d+回)[\)）]|(?:\s*(?:18|19|20)\d{2}年?)|(?:\s*['’]\d{2})|(?:\d+回)|(?:\d+着)|(?:×\d+)))?$/
    );
    if (!m) return '';
    const prefix = m[1] || '';
    const core = (m[2] || '').trim();
    const suffix = m[3] || '';
    if (!core || !JP_CHAR_RE.test(core)) return '';

    let resolved =
      lookupHkjcByJp(core) ||
      lookupFallbackEnByJp(core) ||
      resolveGenericClassRaceName(core);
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
    if (!resolved || resolved === core) return '';
    const sepSuffix = suffix && /^\d{4}/.test(suffix.trim()) && !/^\s/.test(suffix) ? ` ${suffix}` : suffix;
    return `${prefix}${resolved}${sepSuffix}`.trim();
  }

  // 解析 <a href> 内部包含 <br> 的双行赛名（如 rh2.html 的「英2000ギニー<BR>Two Thousand Guineas Stakes」或跨行日文赛名）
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

  // 7A. 替换赛事详情页 / 历代胜马页顶部标题框中的日文赛事名与片假名马场名
  function replaceRacePageHeaderAndTitle(rh2Map) {
    if (/\/rh2\.html$/i.test(location.pathname)) return;

    // 尝试提取本页英文赛事标题（如赛果页顶部的 Hong Kong Gold Cup）
    const pageEnTitle = extractEnglishTitleFromRacePage(document);
    const pageHkjcFromEn = lookupHkjcByEn(pageEnTitle);

    // 先处理赛果页/历代胜马页蓝框内被 <BR> 拆分的 <BIG> 赛名标题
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

    // 扫描页面文本节点（跳过脚本、样式、导航栏及数据表格正文）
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

    // 仅处理页面前部标题区（如蓝框内的赛名、赛场行）及 h1-h3（含无港译片假名马场的英文兜底）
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

      // 匹配「香港ゴールドカップ (GI)」或纯赛事名（严防误替换奖金行/日期行）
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

      // 替换详情页抬头行中的片假名马场（如「2026/3/28 アラブ首長国連邦・メイダン9R」）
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

    // 同步浏览器标签页标题（支持带年份如「キングジョージⅥ世＆クイーンエリザベスＳ2024」）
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

  // 7B. 替换主页、年度列表、赛事总览、底部返回链接等所有带赛事名的 <a> 链接
  function replaceStandaloneRaceLinks(rh2Map, urlCache, pendingFetches) {
    if (/\/rh2\.html$/i.test(location.pathname)) return;

    const links = document.querySelectorAll('a[href]');
    for (const a of links) {
      if (isNavMenuElement(a)) continue;
      if (a.dataset.hkjcDone === '1') continue;

      if (a.querySelector('br') && replaceLinkWithLineBreaks(a, rh2Map)) {
        continue;
      }

      const jpText = getTextWithoutRuby(a);
      if (!jpText || !JP_CHAR_RE.test(jpText)) continue;

      // 1) 底部「XXX歴代勝ち馬一覧へ戻る」链接（支持无港译片假名赛事回退英文）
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

      // 2) 直接匹配赛事名（主页「先週/今週の主な重賞レース」、年度重赏表、国内/海外总览等）
      const directTranslated = translateRaceTextWithAffixes(jpText, '', rh2Map);
      if (directTranslated) {
        applyRaceName(a, jpText, directTranslated, '');
        a.dataset.hkjcDone = '1';
        continue;
      }
    }
  }

  // 7C. 替换 rh2.html（海外 RACE HISTORY 赛事总览）页面上的所有日文赛名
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

  // 7E. 全站非战绩表/总览表中的纯文本赛事单元格（如年度重赏、受赏马主要胜鞍、无标准表头的总览格）
  function replaceOverviewPlainRaceCells(rh2Map) {
    const tables = document.querySelectorAll('table');
    for (const table of tables) {
      if (isNavMenuElement(table)) continue;
      if (isHorseRecordTable(table)) continue;

      const skipCols = new Set();
      const firstRow = table.rows[0];
      if (firstRow) {
        Array.from(firstRow.cells).forEach((cell, idx) => {
          const t = getTextWithoutRuby(cell).replace(/\s+/g, '');
          if (/馬名|優勝馬|勝ち馬|騎手|調教師|馬主|生産|父|母|血統/.test(t)) {
            skipCols.add(idx);
          }
        });
      }

      for (let r = 0; r < table.rows.length; r++) {
        const row = table.rows[r];
        for (let c = 0; c < row.cells.length; c++) {
          if (skipCols.has(c)) continue;
          const td = row.cells[c];
          if (!td || td.dataset.hkjcDone === '1') continue;
          if (td.querySelector('table, a[href]')) continue;

          const jpText = getTextWithoutRuby(td);
          const maxLen = jpText && jpText.includes('、') ? 400 : 80;
          if (!jpText || !JP_CHAR_RE.test(jpText) || jpText.length > maxLen) continue;

          const single = translateRaceTextWithAffixes(jpText, '', rh2Map);
          if (single) {
            applyRaceName(td, jpText, single, '');
            td.dataset.hkjcDone = '1';
            continue;
          }

          // 支持以「、」分隔的多项赛事（如受赏马一览/主要胜鞍）
          if (jpText.includes('、')) {
            const parts = jpText.split('、');
            let changed = false;
            const mapped = parts.map((p) => {
              const res = translateRaceTextWithAffixes(p.trim(), '', rh2Map);
              if (res) {
                changed = true;
                return res;
              }
              return p;
            });
            if (changed) {
              applyRaceName(td, jpText, mapped.join('、'), '');
              td.dataset.hkjcDone = '1';
            }
          }
        }
      }
    }
  }

  // 7F. 替换主页「更新履歴」等区块中「レース結果：」后紧跟的纯文本/ruby 赛事名（如「レース結果：オグデンフィップスＳ'04」）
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

        // 将该行按 <a> 标签切分为非链接内联片段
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

  // 7D. 替换各类战绩表、主页重赏表、年度赛事表中的赛事名列
  async function replaceAllRaces() {
    if (/\/rh2\.html$/i.test(location.pathname)) {
      replaceOnRh2Page();
      return;
    }

    const rh2Map = await getRh2Dictionary();
    const urlCache = loadJson(CACHE_KEY_URL, {});
    const pendingFetches = new Map();

    // 先处理详情页抬头、独立赛事链接、更新履历内联赛名及全站总览纯文本赛事格
    replaceRacePageHeaderAndTitle(rh2Map);
    replaceStandaloneRaceLinks(rh2Map, urlCache, pendingFetches);
    replaceUpdateHistoryRaces(rh2Map);
    replaceOverviewPlainRaceCells(rh2Map);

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
        if (targetEl.dataset.hkjcDone === '1') continue;

        const jpText = getTextWithoutRuby(targetEl);
        if (!jpText || !JP_CHAR_RE.test(jpText)) continue;

        // 1) 国内外赛事优先查日文 -> HKJC 译名表，再查无港译英文兜底表（覆盖无港译日本分级赛如 Artemis Stakes）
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

        // 2) 通过 rh2.html 拿到英文名，再转 HKJC 译名
        const rh2En = rh2Map[jpText] || rh2Map[normalizeJpRaceKey(jpText)];
        if (rh2En) {
          const finalName = resolveFinalRaceName(jpText, rh2En);
          if (finalName) {
            applyRaceName(targetEl, jpText, finalName, rh2En);
            targetEl.dataset.hkjcDone = '1';
          }
          continue;
        }

        // 3) 检查单元格 <ruby> 英文注音是否直接命中 HKJC 词库
        const rubyHint = extractRubyEnglishHint(td);
        if (rubyHint) {
          const hkjcFromHint = lookupHkjcByEn(rubyHint);
          if (hkjcFromHint) {
            applyRaceName(targetEl, jpText, hkjcFromHint, rubyHint);
            targetEl.dataset.hkjcDone = '1';
            continue;
          }
        }

        // 4) 有站内详情页链接：查缓存或加入后台抓取队列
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

        // 5) 无链接的外国赛事：先查无港译英文兜底表，再用 <ruby> 英文注音查 HKJC 译名或回退英文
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

  highlightThirdPlace();
  normalizeTableDateAndNames();
  replaceRacecourses();
  replaceAllRaces();
})();
