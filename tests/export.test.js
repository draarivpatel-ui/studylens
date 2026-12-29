'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert');
const {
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
} = require('../src/export.js');

// ---------------------------------------------------------------------------
// csvEscape tests
// ---------------------------------------------------------------------------

describe('csvEscape', () => {
  test('leaves simple strings unchanged', () => {
    assert.strictEqual(csvEscape('hello'), 'hello');
  });

  test('handles empty string', () => {
    assert.strictEqual(csvEscape(''), '');
  });

  test('handles null and undefined', () => {
    assert.strictEqual(csvEscape(null), '');
    assert.strictEqual(csvEscape(undefined), '');
  });

  test('wraps strings containing commas in quotes', () => {
    assert.strictEqual(csvEscape('a,b'), '"a,b"');
  });

  test('wraps strings containing quotes and doubles them', () => {
    assert.strictEqual(csvEscape('say "hi"'), '"say ""hi"""');
  });

  test('wraps strings containing newlines', () => {
    assert.strictEqual(csvEscape('line1\nline2'), '"line1\nline2"');
  });

  test('handles numbers', () => {
    assert.strictEqual(csvEscape(42), '42');
    assert.strictEqual(csvEscape(3.14), '3.14');
  });

  test('handles boolean', () => {
    assert.strictEqual(csvEscape(true), 'true');
    assert.strictEqual(csvEscape(false), 'false');
  });

  test('neutralizes spreadsheet formula-injection prefixes', () => {
    assert.strictEqual(csvEscape('=HYPERLINK("http://x")'), '"\'=HYPERLINK(""http://x"")"');
    assert.strictEqual(csvEscape('+1+1'), "'+1+1");
    assert.strictEqual(csvEscape('-cmd'), "'-cmd");
    assert.strictEqual(csvEscape('@SUM(A1:A2)'), "'@SUM(A1:A2)");
    assert.strictEqual(csvEscape('  =1+1'), "'  =1+1");
  });

  test('preserves strict finite negative numbers unprefixed', () => {
    assert.strictEqual(csvEscape('-42'), '-42');
    assert.strictEqual(csvEscape('-3.14'), '-3.14');
    assert.strictEqual(csvEscape('-0.5'), '-0.5');
    assert.strictEqual(csvEscape(0), '0');
    assert.strictEqual(csvEscape(-42), '-42');
    assert.strictEqual(csvEscape(-3.14), '-3.14');
    assert.strictEqual(csvEscape(100), '100');
  });

  test('neutralizes formula-like strings that start with a minus but are not numbers', () => {
    assert.strictEqual(csvEscape('-2+3'), "'-2+3");
    assert.strictEqual(csvEscape('-cmd'), "'-cmd");
    assert.strictEqual(csvEscape('-2+3+4'), "'-2+3+4");
    assert.strictEqual(csvEscape('--1'), "'--1");
    assert.strictEqual(csvEscape('- 42'), "'- 42");
  });

  test('neutralizes whitespace-padded formula prefixes', () => {
    assert.strictEqual(csvEscape(' -42'), "' -42");
    assert.strictEqual(csvEscape('  -3.14'), "'  -3.14");
    assert.strictEqual(csvEscape('\t=1'), "'\t=1");
    assert.strictEqual(csvEscape('\t-42'), "'\t-42");
    // Values containing newlines or carriage returns are also CSV-quoted
    assert.strictEqual(csvEscape('\n=cmd'), '"\'\n=cmd"');
    assert.strictEqual(csvEscape('\r@SUM'), '"\'\r@SUM"');
  });

  test('neutralizes at-sign and plus formula prefixes', () => {
    assert.strictEqual(csvEscape('@SUM(A1)'), "'@SUM(A1)");
    assert.strictEqual(csvEscape('+1+1'), "'+1+1");
    assert.strictEqual(csvEscape('+cmd'), "'+cmd");
    assert.strictEqual(csvEscape('=1+1'), "'=1+1");
    assert.strictEqual(csvEscape('=cmd'), "'=cmd");
  });

  test('neutralizes full-width formula triggers (P2-5)', () => {
    // U+FF1D fullwidth equals, U+FF0B fullwidth plus, U+FF0D fullwidth hyphen-minus,
    // U+FF20 fullwidth commercial at. Some regional spreadsheet software
    // normalizes these to ASCII on import, so they are neutralized too.
    assert.strictEqual(csvEscape('＝1+1'), "'＝1+1"); // U+FF1D
    assert.strictEqual(csvEscape('＋1+2'), "'＋1+2"); // U+FF0B
    assert.strictEqual(csvEscape('－1+2'), "'－1+2"); // U+FF0D
    assert.strictEqual(csvEscape('＠SUM(A1)'), "'＠SUM(A1)"); // U+FF20
    assert.strictEqual(csvEscape('＝cmd'), "'＝cmd");
  });

  test('neutralizes full-width triggers preceded by whitespace (P2-5)', () => {
    assert.strictEqual(csvEscape('  ＝1+1'), "'  ＝1+1");
    assert.strictEqual(csvEscape('\t＠SUM'), "'\t＠SUM");
    assert.strictEqual(csvEscape(' ＋1+2'), "' ＋1+2");
    assert.strictEqual(csvEscape('\n－1+2'), '"\'\n－1+2"');
  });

  test('full-width digits and letters are not treated as formula triggers', () => {
    // Full-width digits (U+FF10-FF19) and letters are data, not formulas.
    assert.strictEqual(csvEscape('１２３'), '１２３');
    assert.strictEqual(csvEscape('ＡＢＣ'), 'ＡＢＣ');
  });

  test('strict negative ASCII numbers stay numeric alongside the full-width guards (P2-5)', () => {
    assert.strictEqual(csvEscape('-42'), '-42');
    assert.strictEqual(csvEscape('-3.14'), '-3.14');
    assert.strictEqual(csvEscape('-0.5'), '-0.5');
    assert.strictEqual(csvEscape(0), '0');
    assert.strictEqual(csvEscape(-42), '-42');
  });

  test('full-width triggers are neutralized inside exported CSV fields', () => {
    const csv = toCSV([{ front: '＝1+1', back: '＠SUM', tags: ['－x'] }]);
    const row = csv.split('\r\n')[1];
    assert.ok(row.includes("'＝1+1"), 'front neutralized: ' + row);
    assert.ok(row.includes("'＠SUM"), 'back neutralized: ' + row);
    // Round-trip preserves the card count and the apostrophe prefix.
    const parsed = parseCSV(csv);
    assert.strictEqual(parsed.length, 1);
  });
});

// ---------------------------------------------------------------------------
// parseCSVLine tests
// ---------------------------------------------------------------------------

describe('parseCSVLine', () => {
  test('parses simple comma-separated values', () => {
    assert.deepStrictEqual(parseCSVLine('a,b,c'), ['a', 'b', 'c']);
  });

  test('parses quoted values with commas', () => {
    assert.deepStrictEqual(parseCSVLine('"a,b",c'), ['a,b', 'c']);
  });

  test('parses escaped quotes', () => {
    assert.deepStrictEqual(parseCSVLine('"say ""hi""",x'), ['say "hi"', 'x']);
  });

  test('handles empty fields', () => {
    assert.deepStrictEqual(parseCSVLine('a,,c'), ['a', '', 'c']);
  });

  test('handles single field', () => {
    assert.deepStrictEqual(parseCSVLine('hello'), ['hello']);
  });

  test('handles empty line', () => {
    assert.deepStrictEqual(parseCSVLine(''), ['']);
  });

  test('round-trips with csvEscape', () => {
    const original = ['simple', 'with,comma', 'with"quote', 'with\nnewline'];
    const line = original.map(csvEscape).join(',');
    assert.deepStrictEqual(parseCSVLine(line), original);
  });
});

// ---------------------------------------------------------------------------
// toCSV tests
// ---------------------------------------------------------------------------

describe('toCSV', () => {
  const sampleCards = [
    { front: 'What is ATP?', back: 'adenosine triphosphate', tags: ['bio', 'energy'] },
    { front: 'What is DNA?', back: 'deoxyribonucleic acid', tags: ['bio'] },
  ];

  test('includes header row', () => {
    const csv = toCSV(sampleCards);
    const lines = csv.split('\r\n');
    assert.strictEqual(lines[0], 'front,back,tags');
  });

  test('uses CRLF between records and nowhere else (RFC 4180)', () => {
    const csv = toCSV(sampleCards);
    assert.strictEqual((csv.match(/\r\n/g) || []).length, 2);
    assert.strictEqual(csv.replace(/\r\n/g, '').search(/[\r\n]/), -1);
  });

  test('a line break inside a field survives the round trip', () => {
    const cards = [{ front: 'line one\nline two', back: 'say "hi", ok', tags: ['x'] }, sampleCards[1]];
    assert.deepStrictEqual(parseCSV(toCSV(cards)), cards);
  });

  test('produces one row per card plus header', () => {
    const csv = toCSV(sampleCards);
    const lines = csv.split('\r\n');
    assert.strictEqual(lines.length, 3);
  });

  test('joins tags with semicolons', () => {
    const csv = toCSV(sampleCards);
    assert.ok(csv.includes('bio;energy'));
  });

  test('handles empty card array', () => {
    const csv = toCSV([]);
    assert.strictEqual(csv, 'front,back,tags');
  });

  test('escapes commas in content', () => {
    const cards = [{ front: 'a,b', back: 'c,d', tags: [] }];
    const csv = toCSV(cards);
    assert.ok(csv.includes('"a,b"'));
    assert.ok(csv.includes('"c,d"'));
  });

  test('handles cards with no tags', () => {
    const cards = [{ front: 'Q', back: 'A' }];
    const csv = toCSV(cards);
    const lines = csv.split('\r\n');
    assert.strictEqual(lines[1], 'Q,A,');
  });

  test('is deterministic', () => {
    assert.strictEqual(toCSV(sampleCards), toCSV(sampleCards));
  });

  test('round-trips through parseCSV', () => {
    const csv = toCSV(sampleCards);
    const parsed = parseCSV(csv);
    assert.strictEqual(parsed.length, 2);
    assert.strictEqual(parsed[0].front, 'What is ATP?');
    assert.strictEqual(parsed[0].back, 'adenosine triphosphate');
    assert.deepStrictEqual(parsed[0].tags, ['bio', 'energy']);
  });
});

// ---------------------------------------------------------------------------
// parseCSV tests
// ---------------------------------------------------------------------------

describe('parseCSV', () => {
  test('parses header and rows', () => {
    const csv = 'front,back,tags\nQ1,A1,t1\nQ2,A2,t2';
    const cards = parseCSV(csv);
    assert.strictEqual(cards.length, 2);
    assert.strictEqual(cards[0].front, 'Q1');
    assert.strictEqual(cards[1].back, 'A2');
  });

  test('returns empty array for empty string', () => {
    assert.deepStrictEqual(parseCSV(''), []);
  });

  test('returns empty array for header only', () => {
    assert.deepStrictEqual(parseCSV('front,back,tags'), []);
  });

  test('splits tags on semicolons', () => {
    const csv = 'front,back,tags\nQ,A,tag1;tag2;tag3';
    const cards = parseCSV(csv);
    assert.deepStrictEqual(cards[0].tags, ['tag1', 'tag2', 'tag3']);
  });

  test('handles empty tags field', () => {
    const csv = 'front,back,tags\nQ,A,';
    const cards = parseCSV(csv);
    assert.deepStrictEqual(cards[0].tags, []);
  });

  test('handles quoted fields with commas', () => {
    const csv = 'front,back,tags\n"Q, with comma","A, also",tag';
    const cards = parseCSV(csv);
    assert.strictEqual(cards[0].front, 'Q, with comma');
    assert.strictEqual(cards[0].back, 'A, also');
  });

  test('ignores blank lines', () => {
    const csv = 'front,back,tags\n\nQ,A,t\n\n';
    const cards = parseCSV(csv);
    assert.strictEqual(cards.length, 1);
  });

  test('handles CRLF line endings', () => {
    const csv = 'front,back,tags\r\nQ,A,t';
    const cards = parseCSV(csv);
    assert.strictEqual(cards.length, 1);
    assert.strictEqual(cards[0].front, 'Q');
  });
});

// ---------------------------------------------------------------------------
// CSV tag escaping tests
// ---------------------------------------------------------------------------

describe('CSV tag escaping', () => {
  test('escapeTag escapes backslashes before semicolons', () => {
    assert.strictEqual(escapeTag('plain'), 'plain');
    assert.strictEqual(escapeTag('a;b'), 'a\\;b');
    assert.strictEqual(escapeTag('a\\b'), 'a\\\\b');
    assert.strictEqual(escapeTag('\\;'), '\\\\\\;');
  });

  test('unescapeTag reverses escapeTag', () => {
    for (const t of ['plain', 'a;b', 'a\\b', '\\;', ';;', '\\\\', 'a;"b",c']) {
      assert.strictEqual(unescapeTag(escapeTag(t)), t);
    }
  });

  test('splitTags splits on unescaped semicolons only', () => {
    assert.deepStrictEqual(splitTags('a;b;c'), ['a', 'b', 'c']);
    assert.deepStrictEqual(splitTags('a\\;b;c'), ['a\\;b', 'c']);
    assert.deepStrictEqual(splitTags('a\\\\;b'), ['a\\\\', 'b']);
  });

  test('round-trips tags containing semicolons', () => {
    const cards = [{ front: 'Q', back: 'A', tags: ['a;b', 'c'] }];
    assert.deepStrictEqual(parseCSV(toCSV(cards)), cards);
  });

  test('round-trips tags containing backslashes', () => {
    const cards = [{ front: 'Q', back: 'A', tags: ['a\\b', 'c;d\\e', '\\'] }];
    assert.deepStrictEqual(parseCSV(toCSV(cards)), cards);
  });

  test('round-trips tags containing quotes and commas', () => {
    const cards = [{ front: 'Q', back: 'A', tags: ['say "hi"', 'a,b', 'x;y,"z"'] }];
    assert.deepStrictEqual(parseCSV(toCSV(cards)), cards);
  });

  test('round-trips a tag that is only a semicolon', () => {
    const cards = [{ front: 'Q', back: 'A', tags: [';', 'a'] }];
    assert.deepStrictEqual(parseCSV(toCSV(cards)), cards);
  });

  test('plain semicolon-separated tags from older exports still parse', () => {
    const csv = 'front,back,tags\r\nQ,A,tag1;tag2;tag3';
    const cards = parseCSV(csv);
    assert.deepStrictEqual(cards[0].tags, ['tag1', 'tag2', 'tag3']);
  });

  test('older exports without any escaping round-trip unchanged', () => {
    const cards = [
      { front: 'What is ATP?', back: 'adenosine triphosphate', tags: ['bio', 'energy'] },
      { front: 'What is DNA?', back: 'deoxyribonucleic acid', tags: ['bio'] },
    ];
    assert.deepStrictEqual(parseCSV(toCSV(cards)), cards);
  });

  test('neutralizes OWASP formula triggers in tag fields on export', () => {
    for (const trigger of ['=cmd', '+cmd', '-cmd', '@SUM(A1)']) {
      const csv = toCSV([{ front: 'Q', back: 'A', tags: [trigger, 'safe'] }]);
      const field = csv.split('\r\n')[1].split(',')[2];
      assert.ok(field.startsWith("'"), trigger + ' must be apostrophe-neutralized, got ' + field);
      const parsed = parseCSV(csv);
      assert.strictEqual(parsed[0].tags.length, 2, 'tag boundaries survive for ' + trigger);
      assert.strictEqual(parsed[0].tags[1], 'safe');
    }
  });

  test('keeps tag boundaries when a semicolon tag carries a formula trigger', () => {
    const cards = [{ front: 'Q', back: 'A', tags: ['=a;b', 'c'] }];
    const csv = toCSV(cards);
    assert.ok(csv.split('\r\n')[1].includes("'=a\\;b;c"), 'trigger neutralized and semicolon escaped');
    const parsed = parseCSV(csv);
    assert.strictEqual(parsed[0].tags.length, 2);
    assert.ok(parsed[0].tags[0].endsWith('a;b'));
    assert.strictEqual(parsed[0].tags[1], 'c');
  });
});

// ---------------------------------------------------------------------------
// toAnkiTSV tests
// ---------------------------------------------------------------------------

describe('toAnkiTSV', () => {
  const sampleCards = [
    { front: 'What is mitosis?', back: 'cell division', tags: ['bio', 'cell'] },
    { front: 'What is ATP?', back: 'energy currency', tags: ['bio'] },
  ];

  test('includes Anki header directives', () => {
    const tsv = toAnkiTSV(sampleCards);
    assert.ok(tsv.startsWith('#separator:tab'));
    assert.ok(tsv.includes('#html:true'));
  });

  test('separates fields with tabs', () => {
    const tsv = toAnkiTSV(sampleCards);
    const lines = tsv.split('\n');
    const dataLine = lines.find((l) => l.includes('mitosis'));
    assert.ok(dataLine.includes('\t'));
  });

  test('produces one row per card', () => {
    const tsv = toAnkiTSV(sampleCards);
    const dataLines = tsv.split('\n').filter((l) => l && !l.startsWith('#'));
    assert.strictEqual(dataLines.length, 2);
  });

  test('joins tags with spaces', () => {
    const tsv = toAnkiTSV(sampleCards);
    assert.ok(tsv.includes('bio cell'));
  });

  test('replaces tabs in content with spaces', () => {
    const cards = [{ front: 'a\tb', back: 'c', tags: [] }];
    const tsv = toAnkiTSV(cards);
    const dataLine = tsv.split('\n').find((l) => l && !l.startsWith('#'));
    // Should have exactly 2 tabs (field separators), not 3+
    const tabCount = (dataLine.match(/\t/g) || []).length;
    assert.strictEqual(tabCount, 2);
  });

  test('converts newlines in content to <br>', () => {
    const cards = [{ front: 'line1\nline2', back: 'answer', tags: [] }];
    const tsv = toAnkiTSV(cards);
    assert.ok(tsv.includes('<br>'));
  });

  test('escapes raw HTML before converting newlines to <br>', () => {
    const cards = [{ front: '<img src=x onerror=alert(1)>\nline2', back: '<script>x()</script>', tags: ['<b>t</b>'] }];
    const tsv = toAnkiTSV(cards);
    assert.ok(!tsv.includes('<img'));
    assert.ok(!tsv.includes('<script>'));
    assert.ok(tsv.includes('&lt;img src=x onerror=alert(1)&gt;<br>line2'));
    assert.ok(tsv.includes('&lt;script&gt;x()&lt;/script&gt;'));
  });

  test('textarea focus retains visible outline for WCAG 2.4.11', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const css = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');
    assert.ok(!/\.text-area:focus\s*\{[^}]*outline\s*:\s*none/.test(css));
    assert.ok(/\.text-area:focus-visible\s*\{[^}]*outline\s*:/.test(css));
  });

  test('handles empty card array', () => {
    const tsv = toAnkiTSV([]);
    assert.ok(tsv.startsWith('#separator:tab'));
    const dataLines = tsv.split('\n').filter((l) => l && !l.startsWith('#'));
    assert.strictEqual(dataLines.length, 0);
  });

  test('is deterministic', () => {
    assert.strictEqual(toAnkiTSV(sampleCards), toAnkiTSV(sampleCards));
  });
});

// ---------------------------------------------------------------------------
// scheduleToJSON tests
// ---------------------------------------------------------------------------

describe('scheduleToJSON', () => {
  test('produces valid JSON', () => {
    const cards = [{ id: 'a', ease: 2.5, interval: 1, repetitions: 1, nextReview: 0, lastReview: null, lapses: 0 }];
    const json = scheduleToJSON(cards);
    const parsed = JSON.parse(json);
    assert.deepStrictEqual(parsed, cards);
  });

  test('pretty-prints with 2-space indent', () => {
    const cards = [{ id: 'a' }];
    const json = scheduleToJSON(cards);
    assert.ok(json.includes('\n  '));
  });

  test('handles empty array', () => {
    const json = scheduleToJSON([]);
    assert.deepStrictEqual(JSON.parse(json), []);
  });

  test('is deterministic', () => {
    const cards = [{ id: 'a', ease: 2.5 }];
    assert.strictEqual(scheduleToJSON(cards), scheduleToJSON(cards));
  });
});

// ---------------------------------------------------------------------------
// sessionToJSON tests
// ---------------------------------------------------------------------------

describe('sessionToJSON', () => {
  const sampleData = {
    cards: [{ front: 'Q', back: 'A', tags: ['t'] }],
    schedule: [{ id: 'a', ease: 2.5, interval: 1, repetitions: 1, nextReview: 0, lastReview: null, lapses: 0 }],
    mastery: 42,
    exportedAt: '2026-01-01T00:00:00.000Z',
  };

  test('produces valid JSON', () => {
    const json = sessionToJSON(sampleData);
    assert.doesNotThrow(() => JSON.parse(json));
  });

  test('includes app name', () => {
    const parsed = JSON.parse(sessionToJSON(sampleData));
    assert.strictEqual(parsed.app, 'StudyLens AI');
  });

  test('includes version', () => {
    const parsed = JSON.parse(sessionToJSON(sampleData));
    assert.strictEqual(parsed.version, '2.0.0');
  });

  test('includes mastery score', () => {
    const parsed = JSON.parse(sessionToJSON(sampleData));
    assert.strictEqual(parsed.mastery, 42);
  });

  test('includes exportedAt timestamp', () => {
    const parsed = JSON.parse(sessionToJSON(sampleData));
    assert.strictEqual(parsed.exportedAt, '2026-01-01T00:00:00.000Z');
  });

  test('includes cards array', () => {
    const parsed = JSON.parse(sessionToJSON(sampleData));
    assert.strictEqual(parsed.cards.length, 1);
    assert.strictEqual(parsed.cards[0].front, 'Q');
  });

  test('includes schedule array', () => {
    const parsed = JSON.parse(sessionToJSON(sampleData));
    assert.strictEqual(parsed.schedule.length, 1);
    assert.strictEqual(parsed.schedule[0].ease, 2.5);
  });

  test('is deterministic for same input', () => {
    assert.strictEqual(sessionToJSON(sampleData), sessionToJSON(sampleData));
  });
});
