'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert');
const {
  createCard,
  review,
  stabilityDays,
  forgettingCurve,
  masteryScore,
  dueCards,
  DEFAULT_EASE,
  MIN_EASE,
  MAX_INTERVAL_DAYS,
} = require('../src/sm2.js');
const ExamSim = require('../src/exam-sim.js');

const DAY_MS = 24 * 60 * 60 * 1000;
const T0 = 1700000000000; // Fixed timestamp for determinism

// ---------------------------------------------------------------------------
// createCard tests
// ---------------------------------------------------------------------------

describe('createCard', () => {
  test('creates card with default ease', () => {
    const card = createCard('test');
    assert.strictEqual(card.ease, DEFAULT_EASE);
    assert.strictEqual(card.ease, 2.5);
  });

  test('creates card with zero interval', () => {
    const card = createCard('test');
    assert.strictEqual(card.interval, 0);
  });

  test('creates card with zero repetitions', () => {
    const card = createCard('test');
    assert.strictEqual(card.repetitions, 0);
  });

  test('creates card with zero nextReview', () => {
    const card = createCard('test');
    assert.strictEqual(card.nextReview, 0);
  });

  test('creates card with null lastReview', () => {
    const card = createCard('test');
    assert.strictEqual(card.lastReview, null);
  });

  test('creates card with zero lapses', () => {
    const card = createCard('test');
    assert.strictEqual(card.lapses, 0);
  });

  test('preserves the id', () => {
    const card = createCard('photosynthesis');
    assert.strictEqual(card.id, 'photosynthesis');
  });

  test('each call returns a new object', () => {
    const a = createCard('x');
    const b = createCard('x');
    assert.notStrictEqual(a, b);
    assert.deepStrictEqual(a, b);
  });
});

// ---------------------------------------------------------------------------
// review tests - ease factor recurrence
// ---------------------------------------------------------------------------

describe('review - ease factor', () => {
  test('quality 5 increases ease by 0.1', () => {
    const card = createCard('t');
    const next = review(card, 5, T0);
    assert.ok(Math.abs(next.ease - 2.6) < 1e-10);
  });

  test('quality 4 keeps ease unchanged', () => {
    const card = createCard('t');
    const next = review(card, 4, T0);
    assert.ok(Math.abs(next.ease - 2.5) < 1e-10);
  });

  test('quality 3 decreases ease by 0.14', () => {
    const card = createCard('t');
    const next = review(card, 3, T0);
    // EF' = 2.5 + (0.1 - (5-3)*(0.08+(5-3)*0.02)) = 2.5 + (0.1 - 2*0.12) = 2.5 - 0.14
    assert.ok(Math.abs(next.ease - 2.36) < 1e-10);
  });

  test('ease never drops below MIN_EASE on failure', () => {
    let card = createCard('t');
    card.ease = MIN_EASE;
    const next = review(card, 0, T0);
    assert.strictEqual(next.ease, MIN_EASE);
  });

  test('ease never drops below MIN_EASE on pass', () => {
    let card = createCard('t');
    card.ease = MIN_EASE + 0.01;
    const next = review(card, 3, T0);
    assert.ok(next.ease >= MIN_EASE);
  });

  test('repeated quality 5 reviews increase ease monotonically', () => {
    let card = createCard('t');
    let prevEase = card.ease;
    for (let i = 0; i < 5; i++) {
      card = review(card, 5, T0 + i * DAY_MS);
      assert.ok(card.ease > prevEase);
      prevEase = card.ease;
    }
  });

  test('repeated quality 3 reviews decrease ease monotonically', () => {
    let card = createCard('t');
    let prevEase = card.ease;
    for (let i = 0; i < 3; i++) {
      card = review(card, 3, T0 + i * DAY_MS);
      assert.ok(card.ease < prevEase);
      prevEase = card.ease;
    }
  });

  test('failed grades 0, 1 and 2 update ease factor by published SM-2 (1987) formula before resetting repetitions', () => {
    const expected = { 0: 1.7, 1: 1.96, 2: 2.18 };
    for (const q of [0, 1, 2]) {
      const card = createCard('t');
      const next = review(card, q, T0);
      assert.ok(Math.abs(next.ease - expected[q]) < 1e-10, 'grade ' + q + ' ease ' + next.ease);
      assert.strictEqual(next.repetitions, 0);
      assert.strictEqual(next.interval, 1);
    }
  });

  test('ease follows the published formula for passing grades 3 to 5', () => {
    const expected = { 3: 2.36, 4: 2.5, 5: 2.6 };
    for (const q of [3, 4, 5]) {
      const next = review(createCard('t'), q, T0);
      assert.ok(Math.abs(next.ease - expected[q]) < 1e-10, 'grade ' + q + ' ease ' + next.ease);
    }
  });
});

// ---------------------------------------------------------------------------
// review tests - interval recurrence
// ---------------------------------------------------------------------------

describe('review - interval', () => {
  test('first successful review sets interval to 1 day', () => {
    const card = createCard('t');
    const next = review(card, 4, T0);
    assert.strictEqual(next.interval, 1);
  });

  test('second successful review sets interval to 6 days', () => {
    let card = createCard('t');
    card = review(card, 4, T0);
    card = review(card, 4, T0 + DAY_MS);
    assert.strictEqual(card.interval, 6);
  });

  test('third successful review multiplies interval by ease', () => {
    let card = createCard('t');
    card = review(card, 4, T0);
    card = review(card, 4, T0 + DAY_MS);
    const prevInterval = card.interval;
    const prevEase = card.ease;
    card = review(card, 4, T0 + 7 * DAY_MS);
    assert.strictEqual(card.interval, Math.ceil(prevInterval * prevEase));
    assert.strictEqual(card.interval, 15);
  });

  test('fractional intervals round up, not to nearest', () => {
    // 6 * 2.36 = 14.16, which rounds to 14 but must become 15
    const card = { ...createCard('t'), ease: 2.36, interval: 6, repetitions: 2 };
    assert.strictEqual(review(card, 4, T0).interval, 15);
  });

  test('floating-point noise does not add a day', () => {
    const card = { ...createCard('t'), ease: 1.5, interval: 10, repetitions: 3 };
    assert.strictEqual(review(card, 4, T0).interval, 15);
    const noisy = { ...card, ease: 2.2, interval: 50 }; // 50 * 2.2 = 110.00000000000001
    assert.ok(50 * 2.2 > 110);
    assert.strictEqual(review(noisy, 4, T0).interval, 110);
  });

  test('failed review resets interval to 1 day', () => {
    let card = createCard('t');
    card = review(card, 5, T0);
    card = review(card, 5, T0 + DAY_MS);
    card = review(card, 0, T0 + 7 * DAY_MS);
    assert.strictEqual(card.interval, 1);
  });

  test('failed review resets repetitions to 0', () => {
    let card = createCard('t');
    card = review(card, 5, T0);
    card = review(card, 5, T0 + DAY_MS);
    card = review(card, 1, T0 + 7 * DAY_MS);
    assert.strictEqual(card.repetitions, 0);
  });

  test('failed review increments lapses', () => {
    let card = createCard('t');
    card = review(card, 4, T0);
    const next = review(card, 2, T0 + DAY_MS);
    assert.strictEqual(next.lapses, 1);
  });

  test('failed review comes back the next day', () => {
    const card = createCard('t');
    const next = review(card, 0, T0);
    assert.strictEqual(next.nextReview, T0 + DAY_MS);
  });

  test('quality 3 counts as successful pass', () => {
    const card = createCard('t');
    const next = review(card, 3, T0);
    assert.strictEqual(next.repetitions, 1);
    assert.strictEqual(next.interval, 1);
  });

  test('quality 2 counts as failure', () => {
    const card = createCard('t');
    const next = review(card, 2, T0);
    assert.strictEqual(next.repetitions, 0);
    assert.strictEqual(next.interval, 1);
  });

  test('nextReview is interval days after now', () => {
    const card = createCard('t');
    const next = review(card, 4, T0);
    assert.strictEqual(next.nextReview, T0 + 1 * DAY_MS);
  });

  test('long-term schedule grows intervals', () => {
    let card = createCard('t');
    const intervals = [];
    for (let i = 0; i < 6; i++) {
      card = review(card, 4, T0 + i * 30 * DAY_MS);
      intervals.push(card.interval);
    }
    // After the first two fixed intervals, intervals should grow
    assert.ok(intervals[5] > intervals[2]);
  });
});

// ---------------------------------------------------------------------------
// review tests - purity and validation
// ---------------------------------------------------------------------------

describe('review - purity and validation', () => {
  test('does not mutate the input card', () => {
    const card = createCard('t');
    const snapshot = { ...card };
    review(card, 4, T0);
    assert.deepStrictEqual(card, snapshot);
  });

  test('returns a new object', () => {
    const card = createCard('t');
    const next = review(card, 4, T0);
    assert.notStrictEqual(card, next);
  });

  test('throws on quality below 0', () => {
    const card = createCard('t');
    assert.throws(() => review(card, -1, T0));
  });

  test('throws on quality above 5', () => {
    const card = createCard('t');
    assert.throws(() => review(card, 6, T0));
  });

  test('rounds fractional quality', () => {
    const card = createCard('t');
    const next = review(card, 4.4, T0);
    assert.strictEqual(next.repetitions, 1);
  });

  test('sets lastReview to now', () => {
    const card = createCard('t');
    const next = review(card, 4, T0);
    assert.strictEqual(next.lastReview, T0);
  });

  test('is deterministic for same inputs', () => {
    const card = createCard('t');
    const r1 = review(card, 4, T0);
    const r2 = review(card, 4, T0);
    assert.deepStrictEqual(r1, r2);
  });
});

// ---------------------------------------------------------------------------
// review tests - quality type and finiteness validation
// ---------------------------------------------------------------------------

describe('review - quality type and finiteness validation', () => {
  test('throws on NaN quality', () => {
    const card = createCard('t');
    assert.throws(() => review(card, NaN, T0), /finite number/);
  });

  test('throws on Infinity and -Infinity quality', () => {
    const card = createCard('t');
    assert.throws(() => review(card, Infinity, T0), /finite number/);
    assert.throws(() => review(card, -Infinity, T0), /finite number/);
  });

  test('throws on undefined and null quality', () => {
    const card = createCard('t');
    assert.throws(() => review(card, undefined, T0), /finite number/);
    assert.throws(() => review(card, null, T0), /finite number/);
  });

  test('throws on string quality "3"', () => {
    const card = createCard('t');
    assert.throws(() => review(card, '3', T0), /finite number/);
  });

  test('throws on out-of-range grades -1 and 6', () => {
    const card = createCard('t');
    assert.throws(() => review(card, -1, T0), /finite number/);
    assert.throws(() => review(card, 6, T0), /finite number/);
  });

  test('rejected quality leaves the card untouched', () => {
    const card = createCard('t');
    const snapshot = { ...card };
    for (const bad of [NaN, Infinity, -Infinity, undefined, null, '3', -1, 6]) {
      assert.throws(() => review(card, bad, T0));
    }
    assert.deepStrictEqual(card, snapshot);
  });

  test('still accepts fractional grades in range and rounds them', () => {
    const card = createCard('t');
    const next = review(card, 4.4, T0);
    assert.strictEqual(next.repetitions, 1);
    assert.strictEqual(next.interval, 1);
  });

  test('accepts boundary grades 0 and 5', () => {
    const card = createCard('t');
    assert.strictEqual(review(card, 0, T0).repetitions, 0);
    assert.strictEqual(review(card, 5, T0).repetitions, 1);
  });
});

// ---------------------------------------------------------------------------
// forgettingCurve tests
// ---------------------------------------------------------------------------

describe('forgettingCurve', () => {
  test('returns steps+1 points', () => {
    const card = createCard('t');
    const points = forgettingCurve(card, T0, 30, 60);
    assert.strictEqual(points.length, 61);
  });

  test('returns 0 retrievability at every point for a never-studied card', () => {
    const card = createCard('t');
    const points = forgettingCurve(card, T0, 30, 60);
    assert.strictEqual(points.length, 61);
    for (const p of points) assert.strictEqual(p.retrievability, 0);
  });

  test('retrievability decreases over time', () => {
    const card = createCard('t');
    card.interval = 5;
    card.repetitions = 3;
    card.lastReview = T0;
    const points = forgettingCurve(card, T0, 30, 60);
    assert.ok(points[0].retrievability > points[points.length - 1].retrievability);
  });

  test('retrievability is bounded in [0, 1]', () => {
    const card = createCard('t');
    card.interval = 10;
    card.repetitions = 5;
    card.lastReview = T0;
    const points = forgettingCurve(card, T0, 30, 60);
    for (const p of points) {
      assert.ok(p.retrievability >= 0 && p.retrievability <= 1);
    }
  });

  test('higher ease factor slows forgetting', () => {
    const cardLow = createCard('t');
    cardLow.ease = 1.5;
    cardLow.interval = 5;
    cardLow.repetitions = 2;
    cardLow.lastReview = T0;

    const cardHigh = createCard('t');
    cardHigh.ease = 3.0;
    cardHigh.interval = 5;
    cardHigh.repetitions = 2;
    cardHigh.lastReview = T0;

    const ptsLow = forgettingCurve(cardLow, T0, 30, 60);
    const ptsHigh = forgettingCurve(cardHigh, T0, 30, 60);

    // At t=15 days, higher ease should have higher retrievability
    const mid = 30;
    assert.ok(ptsHigh[mid].retrievability > ptsLow[mid].retrievability);
  });

  test('respects custom days parameter', () => {
    const card = createCard('t');
    const points = forgettingCurve(card, T0, 10, 20);
    assert.strictEqual(points[points.length - 1].t, 10);
  });

  test('is deterministic', () => {
    const card = createCard('t');
    card.interval = 5;
    card.repetitions = 2;
    card.lastReview = T0;
    const p1 = forgettingCurve(card, T0, 30, 60);
    const p2 = forgettingCurve(card, T0, 30, 60);
    assert.deepStrictEqual(p1, p2);
  });

  test('each point has t and retrievability', () => {
    const card = createCard('t');
    const points = forgettingCurve(card, T0, 30, 10);
    for (const p of points) {
      assert.ok(p.hasOwnProperty('t'));
      assert.ok(p.hasOwnProperty('retrievability'));
    }
  });

  test('clamps future-dated lastReview so retrievability stays in [0, 1]', () => {
    const card = { ...createCard('t'), interval: 6, repetitions: 2, lastReview: T0 + 10 * DAY_MS };
    const points = forgettingCurve(card, T0, 30, 60);
    assert.strictEqual(points[0].retrievability, 1);
    for (const p of points) {
      assert.ok(p.retrievability >= 0 && p.retrievability <= 1, 'out of range: ' + p.retrievability);
    }
  });
});

// ---------------------------------------------------------------------------
// forgettingCurve - never-studied cards (P2 fix: honest zero retrievability)
// ---------------------------------------------------------------------------

describe('forgettingCurve - never-studied cards', () => {
  test('a fresh card is 0 at every point, exactly matching exam-sim recallAt', () => {
    const card = createCard('x');
    const points = forgettingCurve(card, T0, 30, 60);
    assert.strictEqual(points.length, 61);
    for (const p of points) {
      assert.strictEqual(p.retrievability, 0);
      assert.strictEqual(ExamSim.recallAt(card, T0 + p.t * DAY_MS), p.retrievability);
    }
  });

  test('a never-studied card is 0 even with studied-looking interval and repetitions', () => {
    // Corrupt or hand-edited storage can pair lastReview = null with nonzero
    // interval and repetitions. recallAt still models zero recall for it, so
    // the plotted curve must too, instead of decaying from a false 100%.
    const card = { ...createCard('x'), interval: 5, repetitions: 2, lastReview: null };
    for (const p of forgettingCurve(card, T0, 30, 60)) assert.strictEqual(p.retrievability, 0);
  });

  test('undefined and non-finite lastReview count as never studied', () => {
    for (const bad of [undefined, NaN, Infinity, -Infinity]) {
      const card = { ...createCard('x'), interval: 5, repetitions: 2, lastReview: bad };
      for (const p of forgettingCurve(card, T0, 30, 60)) {
        assert.strictEqual(p.retrievability, 0, 'lastReview=' + bad);
      }
    }
  });

  test('a once-studied card is unchanged: S = 3.75, 76.6% after 1 day, 15.5% after 7 days', () => {
    const card = review(createCard('x'), 4, T0);
    assert.strictEqual(stabilityDays(card), 3.75);
    const points = forgettingCurve(card, T0, 30, 60);
    assert.strictEqual(points[0].retrievability, 1);
    const at = (days) => points.find((p) => p.t === days).retrievability;
    assert.strictEqual(at(1), 0.7659);
    assert.strictEqual(at(7), 0.1546);
  });

  test('SM-2 intervals for a studied card are unchanged: 1, 6, 15, 38 at ease 2.5', () => {
    let card = createCard('x');
    const intervals = [];
    for (const day of [0, 1, 7, 22]) {
      card = review(card, 4, T0 + day * DAY_MS);
      intervals.push(card.interval);
    }
    assert.deepStrictEqual(intervals, [1, 6, 15, 38]);
  });
});

// ---------------------------------------------------------------------------
// masteryScore tests
// ---------------------------------------------------------------------------

describe('masteryScore', () => {
  test('returns 0 for empty array', () => {
    assert.strictEqual(masteryScore([]), 0);
  });

  test('returns 0 for null input', () => {
    assert.strictEqual(masteryScore(null), 0);
  });

  test('returns 0 for fresh cards', () => {
    const cards = [createCard('a'), createCard('b')];
    assert.strictEqual(masteryScore(cards), 0);
  });

  test('returns value between 0 and 100', () => {
    let card = createCard('a');
    for (let i = 0; i < 5; i++) card = review(card, 5, T0 + i * DAY_MS);
    const score = masteryScore([card]);
    assert.ok(score >= 0 && score <= 100);
  });

  test('well-reviewed cards score higher than fresh cards', () => {
    const fresh = createCard('a');
    let reviewed = createCard('b');
    for (let i = 0; i < 5; i++) reviewed = review(reviewed, 5, T0 + i * DAY_MS);
    assert.ok(masteryScore([reviewed]) > masteryScore([fresh]));
  });

  test('averages across multiple cards', () => {
    const fresh = createCard('a');
    let reviewed = createCard('b');
    for (let i = 0; i < 5; i++) reviewed = review(reviewed, 5, T0 + i * DAY_MS);
    const avg = masteryScore([fresh, reviewed]);
    const onlyReviewed = masteryScore([reviewed]);
    assert.ok(avg < onlyReviewed);
    assert.ok(avg > 0);
  });

  test('returns an integer', () => {
    const card = createCard('a');
    const score = masteryScore([card]);
    assert.strictEqual(score, Math.round(score));
  });

  test('is deterministic', () => {
    let card = createCard('a');
    card = review(card, 4, T0);
    assert.strictEqual(masteryScore([card]), masteryScore([card]));
  });

  test('clamps mastery to [0, 100] even after many consecutive perfect reviews', () => {
    let card = createCard('a');
    for (let i = 0; i < 25; i++) card = review(card, 5, T0 + i * DAY_MS);
    assert.ok(card.ease > 4.5);
    assert.strictEqual(masteryScore([card]), 100);
    assert.strictEqual(masteryScore([card, createCard('b')]), 50);
  });
});

// ---------------------------------------------------------------------------
// dueCards tests
// ---------------------------------------------------------------------------

describe('dueCards', () => {
  test('returns empty array when no cards due', () => {
    const card = createCard('a');
    card.nextReview = T0 + 10 * DAY_MS;
    assert.deepStrictEqual(dueCards([card], T0), []);
  });

  test('returns cards with nextReview <= now', () => {
    const card = createCard('a');
    card.nextReview = T0 - 1000;
    const due = dueCards([card], T0);
    assert.strictEqual(due.length, 1);
  });

  test('returns cards with nextReview === now', () => {
    const card = createCard('a');
    card.nextReview = T0;
    const due = dueCards([card], T0);
    assert.strictEqual(due.length, 1);
  });

  test('filters mixed due and not-due cards', () => {
    const due1 = createCard('a');
    due1.nextReview = T0 - 1000;
    const notDue = createCard('b');
    notDue.nextReview = T0 + 10 * DAY_MS;
    const due2 = createCard('c');
    due2.nextReview = T0;
    const result = dueCards([due1, notDue, due2], T0);
    assert.strictEqual(result.length, 2);
  });

  test('fresh cards (nextReview=0) are always due', () => {
    const card = createCard('a');
    const due = dueCards([card], T0);
    assert.strictEqual(due.length, 1);
  });

  test('handles empty input', () => {
    assert.deepStrictEqual(dueCards([], T0), []);
  });

  test('does not mutate input array', () => {
    const card = createCard('a');
    card.nextReview = T0 - 1;
    const input = [card];
    dueCards(input, T0);
    assert.strictEqual(input.length, 1);
  });
});

// ---------------------------------------------------------------------------
// Constants tests
// ---------------------------------------------------------------------------

describe('SM-2 constants', () => {
  test('DEFAULT_EASE is 2.5', () => {
    assert.strictEqual(DEFAULT_EASE, 2.5);
  });

  test('MIN_EASE is 1.3', () => {
    assert.strictEqual(MIN_EASE, 1.3);
  });

  test('MIN_EASE is less than DEFAULT_EASE', () => {
    assert.ok(MIN_EASE < DEFAULT_EASE);
  });

  test('MAX_INTERVAL_DAYS is 3650 (10 years)', () => {
    assert.strictEqual(MAX_INTERVAL_DAYS, 3650);
  });
});

// ---------------------------------------------------------------------------
// review tests - interval cap
// ---------------------------------------------------------------------------

describe('review - interval cap', () => {
  test('interval never exceeds MAX_INTERVAL_DAYS after many perfect reviews', () => {
    let card = createCard('t');
    for (let i = 0; i < 30; i++) {
      card = review(card, 5, T0 + i * DAY_MS);
      assert.ok(card.interval <= MAX_INTERVAL_DAYS, 'review ' + i + ' interval ' + card.interval);
    }
    assert.strictEqual(card.interval, MAX_INTERVAL_DAYS);
  });

  test('20 perfect reviews cap at 3650 days instead of billions', () => {
    let card = createCard('t');
    for (let i = 0; i < 20; i++) {
      card = review(card, 5, T0 + i * DAY_MS);
    }
    assert.strictEqual(card.interval, MAX_INTERVAL_DAYS);
    assert.ok(card.interval < 100000, 'interval must stay practical, got ' + card.interval);
  });

  test('normal review counts 1 to 10 are unaffected by the cap', () => {
    let card = createCard('t');
    const intervals = [];
    for (let i = 0; i < 10; i++) {
      card = review(card, 4, T0 + i * 30 * DAY_MS);
      intervals.push(card.interval);
    }
    // With grade 4, ease stays at 2.5. Intervals: 1, 6, 15, 38, 95, 238, 595, 1488, 3650(cap), 3650(cap)
    assert.strictEqual(intervals[0], 1);
    assert.strictEqual(intervals[1], 6);
    assert.strictEqual(intervals[2], 15);
    assert.strictEqual(intervals[3], 38);
    assert.strictEqual(intervals[4], 95);
    assert.strictEqual(intervals[5], 238);
    assert.strictEqual(intervals[6], 595);
    assert.strictEqual(intervals[7], 1488);
    // The 9th review would be ceil(1488 * 2.5) = 3720, capped to 3650
    assert.strictEqual(intervals[8], MAX_INTERVAL_DAYS);
    assert.strictEqual(intervals[9], MAX_INTERVAL_DAYS);
  });

  test('nextReview respects the capped interval', () => {
    const card = { ...createCard('t'), ease: 2.5, interval: 3650, repetitions: 10 };
    const next = review(card, 4, T0);
    assert.strictEqual(next.interval, MAX_INTERVAL_DAYS);
    assert.strictEqual(next.nextReview, T0 + MAX_INTERVAL_DAYS * DAY_MS);
  });

  test('failed review still resets interval to 1 day regardless of cap', () => {
    const card = { ...createCard('t'), ease: 2.5, interval: MAX_INTERVAL_DAYS, repetitions: 10 };
    const next = review(card, 0, T0);
    assert.strictEqual(next.interval, 1);
    assert.strictEqual(next.repetitions, 0);
  });
});

// ---------------------------------------------------------------------------
// SM-2 integration: full schedule simulation
// ---------------------------------------------------------------------------

describe('SM-2 full schedule simulation', () => {
  test('perfect student progresses through intervals 1, 6, ~15, ~37', () => {
    let card = createCard('t');
    card = review(card, 5, T0);
    assert.strictEqual(card.interval, 1);
    card = review(card, 5, T0 + 1 * DAY_MS);
    assert.strictEqual(card.interval, 6);
    card = review(card, 5, T0 + 7 * DAY_MS);
    assert.ok(card.interval > 6);
    card = review(card, 5, T0 + 30 * DAY_MS);
    assert.ok(card.interval > 15);
  });

  test('struggling student stays at low intervals', () => {
    let card = createCard('t');
    for (let i = 0; i < 5; i++) {
      card = review(card, 2, T0 + i * DAY_MS);
      assert.strictEqual(card.interval, 1);
      assert.strictEqual(card.repetitions, 0);
    }
    assert.strictEqual(card.lapses, 5);
  });

  test('mixed performance produces reasonable schedule', () => {
    let card = createCard('t');
    card = review(card, 4, T0);
    card = review(card, 3, T0 + 1 * DAY_MS);
    card = review(card, 5, T0 + 7 * DAY_MS);
    card = review(card, 2, T0 + 20 * DAY_MS); // lapse
    assert.strictEqual(card.repetitions, 0);
    assert.strictEqual(card.lapses, 1);
    card = review(card, 4, T0 + 21 * DAY_MS); // relearn
    assert.strictEqual(card.repetitions, 1);
    assert.strictEqual(card.interval, 1);
  });

  test('ease factor drops on a lapse by the SM-2 formula, then rises with good grades', () => {
    let card = createCard('t');
    card = review(card, 0, T0); // lapse: repetitions restart, ease drops from 2.5 to 1.7
    assert.ok(Math.abs(card.ease - 1.7) < 1e-10);
    const easeAfterLapse = card.ease;
    card = review(card, 5, T0 + DAY_MS); // good: ease increases to 1.8
    assert.ok(card.ease > easeAfterLapse);
    assert.ok(Math.abs(card.ease - 1.8) < 1e-10);
  });
});

// ---------------------------------------------------------------------------
// Defense-in-depth guards (P2-1, P2-3): non-finite and negative card fields
// ---------------------------------------------------------------------------

describe('forgettingCurve - non-finite guards (P2-1)', () => {
  test('NaN lastReview yields finite retrievability in [0, 1] at every point', () => {
    const evil = { id: 'x', ease: 2.5, interval: 5, repetitions: 2, nextReview: 0, lastReview: NaN, lapses: 0 };
    const points = forgettingCurve(evil, T0, 30, 60);
    assert.strictEqual(points.length, 61);
    for (const p of points) {
      assert.ok(Number.isFinite(p.retrievability), 'retrievability must be finite, got ' + p.retrievability);
      assert.ok(p.retrievability >= 0 && p.retrievability <= 1, 'retrievability in [0,1], got ' + p.retrievability);
    }
  });

  test('Infinity and -Infinity lastReview are clamped, not propagated', () => {
    for (const bad of [Infinity, -Infinity]) {
      const evil = { ...createCard('x'), interval: 5, repetitions: 2, lastReview: bad };
      const points = forgettingCurve(evil, T0, 30, 60);
      for (const p of points) assert.ok(Number.isFinite(p.retrievability) && p.retrievability >= 0 && p.retrievability <= 1);
    }
  });

  test('NaN ease, interval and repetitions cannot produce a NaN curve', () => {
    const evil = { id: 'x', ease: NaN, interval: NaN, repetitions: NaN, nextReview: 0, lastReview: T0, lapses: 0 };
    const points = forgettingCurve(evil, T0, 30, 60);
    for (const p of points) {
      assert.ok(Number.isFinite(p.retrievability), 'finite, got ' + p.retrievability);
      assert.ok(p.retrievability >= 0 && p.retrievability <= 1);
    }
  });

  test('a NaN-lastReview curve matches a never-reviewed card curve', () => {
    const evil = { ...createCard('x'), interval: 5, repetitions: 2, lastReview: NaN };
    const fresh = { ...createCard('x'), interval: 5, repetitions: 2, lastReview: null };
    assert.deepStrictEqual(forgettingCurve(evil, T0, 30, 60), forgettingCurve(fresh, T0, 30, 60));
  });
});

describe('review - interval guards (P2-3)', () => {
  test('a negative incoming interval is clamped to at least 1 day', () => {
    const evil = { id: 'x', ease: 2.5, interval: -100, repetitions: 5, nextReview: 0, lastReview: null, lapses: 0 };
    const next = review(evil, 4, T0);
    assert.ok(next.interval >= 1, 'interval must be >= 1, got ' + next.interval);
    assert.ok(next.interval <= MAX_INTERVAL_DAYS);
    assert.strictEqual(next.interval, 1);
  });

  test('a NaN incoming interval falls back to 1 day', () => {
    const evil = { id: 'x', ease: 2.5, interval: NaN, repetitions: 5, nextReview: 0, lastReview: null, lapses: 0 };
    assert.strictEqual(review(evil, 4, T0).interval, 1);
  });

  test('an Infinity incoming interval falls back to a finite interval', () => {
    const evil = { id: 'x', ease: 2.5, interval: Infinity, repetitions: 5, nextReview: 0, lastReview: null, lapses: 0 };
    const next = review(evil, 4, T0);
    assert.ok(Number.isFinite(next.interval), 'interval must be finite, got ' + next.interval);
    assert.ok(next.interval >= 1 && next.interval <= MAX_INTERVAL_DAYS);
  });

  test('valid intervals are unaffected by the guard', () => {
    // The classic 1, 6, 15, 38 progression is unchanged.
    let card = createCard('t');
    const intervals = [];
    for (const day of [0, 1, 7, 22]) {
      card = review(card, 4, T0 + day * DAY_MS);
      intervals.push(card.interval);
    }
    assert.deepStrictEqual(intervals, [1, 6, 15, 38]);
  });

  test('nextReview stays finite and forward when the interval was invalid', () => {
    const evil = { id: 'x', ease: 2.5, interval: -100, repetitions: 5, nextReview: 0, lastReview: null, lapses: 0 };
    const next = review(evil, 4, T0);
    assert.ok(Number.isFinite(next.nextReview));
    assert.ok(next.nextReview > T0, 'nextReview must be after now');
  });
});

// ---------------------------------------------------------------------------
// Defense-in-depth guards: corrupt incoming card fields (NaN, Infinity,
// -Infinity, null, undefined, strings, negatives, missing fields) must never
// propagate NaN or Infinity through review, masteryScore or stabilityDays,
// even when these are called directly, bypassing storage.cleanCard().
// ---------------------------------------------------------------------------

const corruptCards = () => [
  { id: 'x', ease: NaN, interval: NaN, repetitions: NaN, nextReview: NaN, lastReview: NaN, lapses: NaN },
  { id: 'x', ease: Infinity, interval: Infinity, repetitions: Infinity, nextReview: Infinity, lastReview: Infinity, lapses: Infinity },
  { id: 'x', ease: -Infinity, interval: -Infinity, repetitions: -Infinity, nextReview: -Infinity, lastReview: -Infinity, lapses: -Infinity },
  { id: 'x', ease: null, interval: null, repetitions: null, nextReview: null, lastReview: null, lapses: null },
  { id: 'x', ease: undefined, interval: undefined, repetitions: undefined, nextReview: undefined, lastReview: undefined, lapses: undefined },
  { id: 'x', ease: '2.5', interval: '6', repetitions: '2', nextReview: '0', lastReview: '0', lapses: '0' },
  { id: 'x', ease: -10, interval: -100, repetitions: -5, nextReview: -1, lastReview: -1, lapses: -3 },
  {},
];

const assertFiniteCard = (card) => {
  for (const field of ['ease', 'interval', 'repetitions', 'nextReview', 'lapses']) {
    assert.ok(Number.isFinite(card[field]), field + ' must be finite, got ' + card[field]);
  }
};

describe('review - corrupt incoming card field guards', () => {
  test('NaN ease falls back to the 2.5 default', () => {
    const evil = { ...createCard('x'), ease: NaN, interval: 6, repetitions: 2 };
    const next = review(evil, 4, T0);
    assert.strictEqual(next.ease, DEFAULT_EASE);
    assertFiniteCard(next);
  });

  test('Infinity and -Infinity ease fall back to the 2.5 default', () => {
    for (const bad of [Infinity, -Infinity]) {
      const evil = { ...createCard('x'), ease: bad, interval: 6, repetitions: 2 };
      const next = review(evil, 4, T0);
      assert.strictEqual(next.ease, DEFAULT_EASE);
      assertFiniteCard(next);
    }
  });

  test('a finite ease below 1.3 is clamped up to MIN_EASE', () => {
    for (const low of [0.5, 0, -10]) {
      const evil = { ...createCard('x'), ease: low };
      assert.strictEqual(review(evil, 4, T0).ease, MIN_EASE);
    }
  });

  test('NaN, Infinity, -Infinity, negative, null and undefined repetitions fall back to 0', () => {
    for (const bad of [NaN, Infinity, -Infinity, -5, null, undefined]) {
      const evil = { ...createCard('x'), repetitions: bad, interval: 6 };
      const next = review(evil, 4, T0);
      assert.strictEqual(next.repetitions, 1, 'repetitions ' + bad + ' must restart the count at 1');
      assert.strictEqual(next.interval, 1);
      assertFiniteCard(next);
    }
  });

  test('NaN, Infinity, -Infinity, null and undefined interval fall back to 0', () => {
    for (const bad of [NaN, Infinity, -Infinity, null, undefined]) {
      const evil = { ...createCard('x'), interval: bad, repetitions: 5 };
      const next = review(evil, 4, T0);
      assert.strictEqual(next.interval, 1, 'interval ' + bad + ' must fall back to 1 day');
      assertFiniteCard(next);
    }
  });

  test('NaN, Infinity and -Infinity lapses fall back to 0 on both pass and fail', () => {
    for (const bad of [NaN, Infinity, -Infinity]) {
      assert.strictEqual(review({ ...createCard('x'), lapses: bad }, 0, T0).lapses, 1);
      const passed = review({ ...createCard('x'), lapses: bad }, 4, T0);
      assert.strictEqual(passed.lapses, 0);
      assertFiniteCard(passed);
    }
  });

  test('an interval product that overflows to Infinity caps at MAX_INTERVAL_DAYS', () => {
    const evil = { ...createCard('x'), interval: 1e308, repetitions: 5 };
    const next = review(evil, 4, T0);
    assert.strictEqual(next.interval, MAX_INTERVAL_DAYS);
    assertFiniteCard(next);
  });

  test('no corrupt card emits NaN or Infinity in any numeric field, at any grade', () => {
    for (const evil of corruptCards()) {
      for (const q of [0, 2, 3, 4, 5]) {
        assertFiniteCard(review(evil, q, T0));
      }
    }
  });

  test('a fully corrupt card reviews exactly like a fresh card', () => {
    const evil = { id: 'x', ease: NaN, interval: NaN, repetitions: NaN, nextReview: NaN, lastReview: NaN, lapses: NaN };
    for (const q of [0, 4, 5]) {
      assert.deepStrictEqual(review(evil, q, T0), review(createCard('x'), q, T0));
    }
  });

  test('the filmed SM-2 progression 1d, 6d, 15d at ease 2.50 is unchanged', () => {
    let card = createCard('x');
    const seen = [];
    for (const day of [0, 1, 7]) {
      card = review(card, 4, T0 + day * DAY_MS);
      seen.push(card.interval + 'd@' + card.ease.toFixed(2));
    }
    assert.deepStrictEqual(seen, ['1d@2.50', '6d@2.50', '15d@2.50']);
  });
});

describe('masteryScore - non-array and corrupt card guards', () => {
  test('returns 0 for undefined, object, number, string, boolean and NaN input', () => {
    for (const bad of [undefined, {}, 42, 'cards', true, NaN]) {
      assert.strictEqual(masteryScore(bad), 0, 'input ' + String(bad) + ' must score 0');
    }
  });

  test('returns 0, not NaN, for cards whose fields are NaN or Infinity', () => {
    assert.strictEqual(masteryScore([{ ease: NaN, repetitions: NaN }]), 0);
    assert.strictEqual(masteryScore([{ ease: Infinity, repetitions: Infinity }]), 0);
    assert.strictEqual(masteryScore([{ ease: -Infinity, repetitions: -Infinity }]), 0);
  });

  test('a card with NaN ease but valid repetitions still scores a finite value in range', () => {
    const score = masteryScore([{ ease: NaN, repetitions: 3 }]);
    assert.ok(Number.isFinite(score), 'score must be finite, got ' + score);
    assert.ok(score >= 0 && score <= 100, 'score in [0, 100], got ' + score);
  });

  test('null, undefined and primitive entries are skipped without throwing', () => {
    assert.strictEqual(masteryScore([null, undefined, 42, 'x', {}]), 0);
  });

  test('a corrupt entry counts in the denominator exactly like a fresh card', () => {
    let card = createCard('a');
    for (let i = 0; i < 5; i++) card = review(card, 5, T0 + i * DAY_MS);
    assert.strictEqual(masteryScore([card, null]), masteryScore([card, createCard('b')]));
    assert.strictEqual(masteryScore([card, { ease: NaN, repetitions: NaN }]), masteryScore([card, createCard('b')]));
  });

  test('never returns NaN for any adversarial input', () => {
    let card = createCard('a');
    card = review(card, 4, T0);
    const inputs = [null, undefined, {}, 42, 'x', [], [null], [{}], [{ ease: NaN, repetitions: NaN }],
      [{ ease: Infinity, repetitions: 2 }], [card, null, { ease: NaN, repetitions: NaN }], [card, card, card]];
    for (const input of inputs) {
      const score = masteryScore(input);
      assert.ok(Number.isFinite(score), 'finite score for input ' + JSON.stringify(input));
      assert.ok(score >= 0 && score <= 100, 'score in [0, 100] for input ' + JSON.stringify(input));
    }
  });
});

describe('stabilityDays - non-finite field guards', () => {
  test('returns 0, not NaN, when any field is NaN', () => {
    assert.strictEqual(stabilityDays({ interval: NaN, ease: 2.5, repetitions: 2 }), 0);
    assert.strictEqual(stabilityDays({ interval: 5, ease: NaN, repetitions: 2 }), 0);
    assert.strictEqual(stabilityDays({ interval: 5, ease: 2.5, repetitions: NaN }), 0);
    assert.strictEqual(stabilityDays({ interval: NaN, ease: NaN, repetitions: NaN }), 0);
  });

  test('returns 0, not Infinity, when any field is Infinity or -Infinity', () => {
    for (const bad of [Infinity, -Infinity]) {
      assert.strictEqual(stabilityDays({ interval: bad, ease: 2.5, repetitions: 2 }), 0);
      assert.strictEqual(stabilityDays({ interval: 5, ease: bad, repetitions: 2 }), 0);
      assert.strictEqual(stabilityDays({ interval: 5, ease: 2.5, repetitions: bad }), 0);
    }
  });

  test('returns 0 for null, undefined and primitive input', () => {
    for (const bad of [null, undefined, 42, 'x']) {
      assert.strictEqual(stabilityDays(bad), 0);
    }
  });

  test('returns 0 when the product of finite fields overflows to Infinity', () => {
    assert.strictEqual(stabilityDays({ interval: 1e308, ease: 1e308, repetitions: 1e308 }), 0);
  });

  test('keeps the classic formula for valid cards', () => {
    assert.strictEqual(stabilityDays(createCard('x')), 1);
    assert.strictEqual(stabilityDays(review(createCard('x'), 4, T0)), 3.75);
    assert.strictEqual(stabilityDays({ interval: 6, ease: 2.5, repetitions: 2 }), 30);
  });

  test('negative finite fields keep the classic clamped result', () => {
    assert.strictEqual(stabilityDays({ interval: -3, ease: 2.5, repetitions: 0 }), 1);
  });
});
