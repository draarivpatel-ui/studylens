/**
 * StudyLens AI - Export Module
 * CSV / Anki-compatible TSV / JSON export for flashcards and schedules.
 * Pure deterministic JavaScript. Works in Node.js and browser.
 */

(function (global) {
  'use strict';

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function csvEscape(value) {
    let s = String(value == null ? '' : value);
    // Strict finite numbers (including negatives like -42 and -3.14) are data,
    // not formulas, so they stay unprefixed. Everything else that begins with
    // a spreadsheet formula trigger is neutralized with an apostrophe. The
    // trigger set covers ASCII = + - @ and the full-width lookalikes
    // U+FF1D (＝), U+FF0B (＋), U+FF0D (－) and U+FF20 (＠), with any leading
    // whitespace, because some regional spreadsheet software normalizes
    // full-width characters to ASCII on import.
    const isStrictNumber = /^-?\d+(\.\d+)?$/.test(s) && Number.isFinite(Number(s));
    if (!isStrictNumber && (/^[ \t\r\n]*[=+\-@\uFF0B\uFF0D\uFF1D\uFF20]/.test(s) || /^[\t\r\n]/.test(s))) {
      s = "'" + s;
    }
    if (s.includes('"') || s.includes(',') || s.includes('\n') || s.includes('\r')) {
      return '"' + s.replace(/"/g, '""') + '"';
    }
    return s;
  }

  // Tags share one CSV field, joined with ';'. A tag that itself contains
  // ';' or '\' is escaped on export (';' becomes '\;', '\' becomes '\\') and
  // unescaped on import, so the join and split are lossless. Fields without
  // backslashes parse exactly as before, so CSV files exported by earlier
  // versions still import with the same tags.
  function escapeTag(tag) {
    return String(tag).replace(/\\/g, '\\\\').replace(/;/g, '\\;');
  }

  function unescapeTag(tag) {
    return String(tag).replace(/\\(.)/g, '$1');
  }

  // Splits a tags field on semicolons that are not backslash-escaped. Escape
  // sequences stay intact here and are resolved by unescapeTag afterwards.
  function splitTags(field) {
    const tags = [];
    let current = '';
    for (let i = 0; i < field.length; i++) {
      const ch = field[i];
      if (ch === '\\' && i + 1 < field.length) {
        current += ch + field[i + 1];
        i++;
      } else if (ch === ';') {
        tags.push(current);
        current = '';
      } else {
        current += ch;
      }
    }
    tags.push(current);
    return tags;
  }

  function toCSV(cards) {
    const header = 'front,back,tags';
    const rows = cards.map((c) =>
      [csvEscape(c.front), csvEscape(c.back), csvEscape((c.tags || []).map(escapeTag).join(';'))].join(',')
    );
    return [header, ...rows].join('\r\n'); // RFC 4180 line endings
  }

  function toAnkiTSV(cards) {
    const rows = cards.map((c) => {
      const front = escapeHtml(c.front).replace(/\t/g, ' ').replace(/\r?\n/g, '<br>');
      const back = escapeHtml(c.back).replace(/\t/g, ' ').replace(/\r?\n/g, '<br>');
      const tags = (c.tags || []).map((t) => escapeHtml(t).replace(/[\t\r\n]/g, ' ')).join(' ');
      return [front, back, tags].join('\t');
    });
    return '#separator:tab\n#html:true\n' + rows.join('\n');
  }

  function scheduleToJSON(cards) {
    return JSON.stringify(cards, null, 2);
  }

  function sessionToJSON(data) {
    return JSON.stringify(
      {
        app: 'StudyLens AI',
        version: '2.0.0',
        exportedAt: data.exportedAt,
        mastery: data.mastery,
        sourceText: data.sourceText,
        title: data.title,
        reviewLog: data.reviewLog,
        quizAnswers: data.quizAnswers,
        cards: data.cards,
        schedule: data.schedule,
      },
      null,
      2
    );
  }

  function parseCSV(csv) {
    const lines = splitCSVRecords(csv).filter((l) => l.trim().length > 0);
    if (lines.length === 0) return [];
    const headers = parseCSVLine(lines[0]);
    const cards = [];
    for (let i = 1; i < lines.length; i++) {
      const values = parseCSVLine(lines[i]);
      const obj = {};
      headers.forEach((h, idx) => {
        obj[h] = values[idx] || '';
      });
      cards.push({
        front: obj.front || '',
        back: obj.back || '',
        tags: obj.tags ? splitTags(obj.tags).map(unescapeTag).filter(Boolean) : [],
      });
    }
    return cards;
  }

  // Splits on line breaks that are outside quotes, so a quoted field may
  // itself contain line breaks.
  function splitCSVRecords(csv) {
    const records = [];
    let start = 0;
    let inQuotes = false;
    for (let i = 0; i < csv.length; i++) {
      if (csv[i] === '"') inQuotes = !inQuotes;
      else if (csv[i] === '\n' && !inQuotes) {
        records.push(csv.slice(start, i).replace(/\r$/, ''));
        start = i + 1;
      }
    }
    records.push(csv.slice(start));
    return records;
  }

  function parseCSVLine(line) {
    const result = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"') {
          if (line[i + 1] === '"') {
            current += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          current += ch;
        }
      } else {
        if (ch === '"') {
          inQuotes = true;
        } else if (ch === ',') {
          result.push(current);
          current = '';
        } else {
          current += ch;
        }
      }
    }
    result.push(current);
    return result;
  }

  const Exporter = {
    csvEscape,
    escapeTag,
    unescapeTag,
    splitTags,
    toCSV,
    toAnkiTSV,
    scheduleToJSON,
    sessionToJSON,
    parseCSV,
    parseCSVLine,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Exporter;
  } else {
    global.StudyLens = global.StudyLens || {};
    global.StudyLens.exporter = Exporter;
    Object.assign(global.StudyLens, Exporter);
  }
})(typeof window !== 'undefined' ? window : globalThis);
