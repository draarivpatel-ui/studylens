/**
 * StudyLens AI - Export Module
 * CSV / Anki-compatible TSV / JSON export for flashcards and schedules.
 * Pure deterministic JavaScript. Works in Node.js and browser.
 */

(function (global) {
  'use strict';

  function csvEscape(value) {
    const s = String(value == null ? '' : value);
    if (s.includes('"') || s.includes(',') || s.includes('\n') || s.includes('\r')) {
      return '"' + s.replace(/"/g, '""') + '"';
    }
    return s;
  }

  function toCSV(cards) {
    const header = 'front,back,tags';
    const rows = cards.map((c) =>
      [csvEscape(c.front), csvEscape(c.back), csvEscape((c.tags || []).join(';'))].join(',')
    );
    return [header, ...rows].join('\n');
  }

  function toAnkiTSV(cards) {
    const rows = cards.map((c) => {
      const front = String(c.front).replace(/\t/g, ' ').replace(/\n/g, '<br>');
      const back = String(c.back).replace(/\t/g, ' ').replace(/\n/g, '<br>');
      const tags = (c.tags || []).join(' ');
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
        version: '1.0.0',
        exportedAt: data.exportedAt,
        mastery: data.mastery,
        cards: data.cards,
        schedule: data.schedule,
      },
      null,
      2
    );
  }

  function parseCSV(csv) {
    const lines = csv.split(/\r?\n/).filter((l) => l.trim().length > 0);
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
        tags: obj.tags ? obj.tags.split(';').filter(Boolean) : [],
      });
    }
    return cards;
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
