'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert');
const Storage = require('../src/storage.js');
const SM2 = require('../src/sm2.js');
const ML = require('../src/ml-classifier.js');
const { sessionToJSON } = require('../src/export.js');

const T0 = 1700000000000;
const DAY_MS = 24 * 60 * 60 * 1000;

function fakeStorage(initial) {
  const data = new Map(Object.entries(initial || {}));
  return { data, getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => { data.set(k, String(v)); } };
}

function deck(text, quality, at) {
  const card = SM2.createCard('atp::0');
  return {
    sourceText: text,
    title: 'T',
    schedule: [SM2.review(card, quality, at), SM2.createCard('cell::1')],
    reviewLog: [{ id: 'atp::0', at, quality, features: ML.recallFeatures(card, 'a b', at) }],
    quizAnswers: { 'recall-0': 'ATP' },
  };
}

describe('Saved progress', () => {
  test('a deck comes back exactly after a page reload', () => {
    const s = fakeStorage();
    const d = deck('Text one.', 5, T0);
    assert.strictEqual(Storage.saveDeck(s, d, 6), true);
    const again = Storage.load(fakeStorage(Object.fromEntries(s.data)));
    assert.deepStrictEqual(again.decks[again.active], d);
    assert.strictEqual(again.step, 6);
  });

  test('a schedule keeps growing across saved days', () => {
    const s = fakeStorage();
    let d = { sourceText: 'Days.', title: '', schedule: [SM2.createCard('a')], reviewLog: [], quizAnswers: {} };
    const seen = [];
    let now = T0;
    for (let i = 0; i < 4; i++) {
      Storage.saveDeck(s, d, 6);
      d = Storage.getDeck(s, 'Days.');
      d.schedule = [SM2.review(d.schedule[0], 4, now)];
      seen.push(d.schedule[0].interval);
      now = d.schedule[0].nextReview;
    }
    assert.deepStrictEqual(seen, [1, 6, 15, 38]);
  });

  test('decks are kept apart by their text', () => {
    const s = fakeStorage();
    Storage.saveDeck(s, deck('One.', 5, T0), 2);
    Storage.saveDeck(s, deck('Two.', 1, T0), 3);
    assert.strictEqual(Storage.getDeck(s, 'One.').schedule[0].repetitions, 1);
    assert.strictEqual(Storage.getDeck(s, 'Two.').schedule[0].repetitions, 0);
    assert.strictEqual(Storage.getDeck(s, 'Three.'), null);
  });

  test('only touches its own studylens- key', () => {
    const s = fakeStorage({ 'other-app': 'keep me' });
    Storage.saveDeck(s, deck('One.', 5, T0), 1);
    assert.strictEqual(s.data.get('other-app'), 'keep me');
    assert.deepStrictEqual([...s.data.keys()].filter((k) => !k.startsWith('studylens-')), ['other-app']);
  });

  test('damaged data loads as an empty store', () => {
    for (const bad of ['', '{', 'null', '[]', '{"format":1}', '{"format":99,"decks":{}}', '{"format":1,"decks":{"x":{"sourceText":5}},"active":"__proto__"}']) {
      const loaded = Storage.load(fakeStorage({ [Storage.KEY]: bad }));
      assert.deepStrictEqual([loaded.active, Object.keys(loaded.decks)], [null, []], bad);
    }
  });

  test('reports a full or blocked storage instead of throwing', () => {
    const full = { getItem: () => null, setItem() { throw new Error('QuotaExceededError'); } };
    assert.strictEqual(Storage.saveDeck(full, deck('One.', 5, T0), 1), false);
  });
});

describe('JSON import', () => {
  const file = (d) => sessionToJSON({ ...d, cards: [], mastery: 1, exportedAt: 'now' });

  test('an exported session imports with nothing lost', () => {
    const d = deck('Export me.', 4, T0);
    assert.deepStrictEqual(Storage.parseImport(file(d)), { deck: d, skipped: 0 });
  });

  test('rejects files that are not StudyLens exports', () => {
    assert.throws(() => Storage.parseImport('nope'), /not valid JSON/);
    assert.throws(() => Storage.parseImport('{"app":"Other"}'), /not exported from StudyLens/);
    assert.throws(() => Storage.parseImport('null'), /not exported from StudyLens/);
    assert.throws(() => Storage.parseImport('{"app":"StudyLens AI","schedule":[]}'), /no source text/);
  });

  test('skips cards with impossible numbers and counts them', () => {
    const d = deck('Bad cards.', 4, T0);
    const good = d.schedule[0];
    d.schedule = [good, { ...good, id: 'x', ease: 0.2 }, { ...good, id: 'y', interval: -3 }, { ...good, id: 'z', nextReview: 'soon' }, null];
    const result = Storage.parseImport(file(d));
    assert.deepStrictEqual(result.deck.schedule, [good]);
    assert.strictEqual(result.skipped, 4);
  });

  test('rejects future-dated lastReview and reviewLog timestamps on import and load', () => {
    const now = T0 + 10 * DAY_MS;
    const d = deck('Future cards.', 4, T0);
    const good = d.schedule[0];
    const futureCard = { ...good, id: 'future::0', lastReview: now + DAY_MS };
    d.schedule = [good, futureCard];
    d.reviewLog.push({ id: 'future::0', at: now + DAY_MS, quality: 5, features: d.reviewLog[0].features });
    const imported = Storage.parseImport(file(d), now);
    assert.deepStrictEqual(imported.deck.schedule, [good]);
    assert.strictEqual(imported.skipped, 1);
    assert.strictEqual(imported.deck.reviewLog.length, 1);

    const s = fakeStorage();
    Storage.saveDeck(s, d, 6, now);
    const loaded = Storage.getDeck(s, 'Future cards.', now);
    assert.deepStrictEqual(loaded.schedule, [good]);
    assert.strictEqual(loaded.reviewLog.length, 1);
  });

  test('merging keeps the newest review of each card, whichever side has it', () => {
    const older = deck('Same.', 1, T0);
    const newer = deck('Same.', 5, T0 + DAY_MS);
    for (const merged of [Storage.mergeDecks(older, newer), Storage.mergeDecks(newer, older)]) {
      assert.strictEqual(merged.schedule.find((c) => c.id === 'atp::0').lastReview, T0 + DAY_MS);
      assert.deepStrictEqual(merged.reviewLog.map((r) => r.at), [T0, T0 + DAY_MS]);
    }
    assert.strictEqual(Storage.mergeDecks(null, newer), newer);
  });

  test('importing the same file twice changes nothing', () => {
    const d = deck('Twice.', 4, T0);
    assert.deepStrictEqual(Storage.mergeDecks(d, d), d);
  });
});
