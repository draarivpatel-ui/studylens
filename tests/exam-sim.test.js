'use strict';

// Exam-day retention simulator: exact trajectories, invariants, and page wiring.

const { test, describe } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const SM2 = require('../src/sm2.js');
const Sim = require('../src/exam-sim.js');
const { getPreset } = require('../src/presets.js');
const { generateClozeCards } = require('../src/quiz.js');

const DAY_MS = 24 * 60 * 60 * 1000;
const T0 = 1700000000000;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

const freshDeck = (n) => Array.from({ length: n }, (_, i) => SM2.createCard('card-' + i));
const pct = (r) => Number((r * 100).toFixed(1));
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, (msg || '') + ' ' + a + ' vs ' + b);
const compare = (horizon, cards) => Sim.compareStudyPlans(cards || freshDeck(20), T0, horizon);

describe('Exam simulator - exact results for a fresh 20-card deck', () => {
  // [single pass %, SM-2 %, SM-2 with missed streak %, reviews, reviews with streak, study days]
  const expected = {
    7: [15.5, 82.9, 82.9, 50, 66, 4],
    14: [2.4, 91.2, 84.4, 78, 104, 9],
    21: [0.4, 87.3, 82.4, 82, 134, 11],
    30: [0.0, 83.0, 79.1, 116, 201, 16],
  };
  for (const horizon of Sim.HORIZONS) {
    test(horizon + '-day countdown', () => {
      const c = compare(horizon);
      assert.deepStrictEqual([
        pct(c.singlePass.examRetention),
        pct(c.spaced.examRetention),
        pct(c.missedStreak.examRetention),
        c.spaced.totalReviews,
        c.missedStreak.totalReviews,
        c.spaced.studyDays,
      ], expected[horizon]);
      assert.strictEqual(c.spaced.peakLoad, 20);
      assert.strictEqual(c.spaced.peakDay, 0);
      assert.strictEqual(c.singlePass.totalReviews, 20);
    });
  }

  test('the 14-day workload, day by day', () => {
    const { spaced } = compare(14);
    assert.deepStrictEqual(spaced.days.map((d) => d.reviewed), [20, 20, 5, 5, 0, 0, 0, 15, 3, 8, 1, 1, 0, 0]);
    assert.deepStrictEqual(spaced.days.map((d) => d.missed), [0, 5, 0, 0, 0, 0, 0, 3, 0, 1, 0, 0, 0, 0]);
  });

  test('works on the real 20-card deck of a built-in topic', () => {
    const cards = generateClozeCards(getPreset('cellular-respiration').text, 20).map((c) => SM2.createCard(c.id));
    assert.strictEqual(cards.length, 20);
    assert.strictEqual(pct(compare(14, cards).spaced.examRetention), 91.2);
  });
});

describe('Exam simulator - the decay model', () => {
  test('one Good study of a new card gives S = 3.75 days, so single pass is exp(-t / 3.75)', () => {
    near(SM2.stabilityDays(SM2.review(SM2.createCard('x'), 4, T0)), 3.75);
    for (const p of compare(30).singlePass.points) near(p.r, Math.exp(-p.t / 3.75), 't=' + p.t);
  });

  test('recall matches the forgetting curve the app already draws', () => {
    let card = SM2.createCard('x');
    for (const day of [0, 1, 7]) card = SM2.review(card, 4, T0 + day * DAY_MS);
    for (const p of SM2.forgettingCurve(card, T0 + 7 * DAY_MS, 30, 30)) {
      const r = Sim.recallAt(card, T0 + (7 + p.t) * DAY_MS);
      assert.ok(Math.abs(r - p.retrievability) <= 0.00005 + 1e-12);
    }
  });

  test('a card that was never studied has zero recall and an empty deck does not divide by zero', () => {
    assert.strictEqual(Sim.recallAt(SM2.createCard('x'), T0), 0);
    assert.strictEqual(Sim.deckRetention([], T0), 0);
    assert.strictEqual(compare(14, []).spaced.examRetention, 0);
  });

  test('every plotted value stays between 0 and 1 and time never runs backwards', () => {
    for (const horizon of Sim.HORIZONS) {
      const c = compare(horizon);
      for (const plan of [c.singlePass, c.nightBefore, c.spaced, c.missedStreak]) {
        assert.strictEqual(plan.points[0].t, 0);
        assert.strictEqual(plan.points[plan.points.length - 1].t, horizon);
        plan.points.forEach((p, i) => {
          assert.ok(p.r >= 0 && p.r <= 1);
          assert.ok(i === 0 || p.t >= plan.points[i - 1].t);
        });
      }
    }
  });
});

describe('Exam simulator - driven by SM2.review', () => {
  test('a card that is never missed is studied on days 0, 1, 7 and 22 with intervals 1, 6, 15 and 38', () => {
    // The deck spreads its misses. Replaying each card shows which ones had none.
    const { spaced } = compare(30);
    const steady = spaced.cards.filter((c) => c.lapses === 0);
    assert.ok(steady.length > 0);
    let card = SM2.createCard('x');
    const intervals = [];
    for (const day of [0, 1, 7, 22]) {
      assert.ok(card.nextReview <= T0 + day * DAY_MS);
      card = SM2.review(card, 4, T0 + day * DAY_MS);
      intervals.push(card.interval);
    }
    assert.deepStrictEqual(intervals, [1, 6, 15, 38]);
    for (const c of steady) assert.deepStrictEqual({ ...c, id: 'x' }, card);
  });

  test('intervals set each day are the ones SM-2 gives', () => {
    const { days } = compare(14).spaced;
    assert.deepStrictEqual(days[0].nextIntervals, { 1: 20 });
    assert.deepStrictEqual(days[1].nextIntervals, { 1: 5, 6: 15 });
    assert.deepStrictEqual(days[7].nextIntervals, { 1: 3, 15: 12 });
  });

  test('a lapse restarts repetitions and lowers ease, and lapses match the misses counted', () => {
    const { spaced } = compare(30);
    const lapses = spaced.cards.reduce((sum, c) => sum + c.lapses, 0);
    assert.strictEqual(lapses, spaced.days.reduce((sum, d) => sum + d.missed, 0));
    for (const c of spaced.cards) assert.strictEqual(c.ease < 2.5, c.lapses > 0);
  });

  test('missed cards on day 1 are the share the model predicts', () => {
    const day1 = compare(14, freshDeck(1000)).spaced.days[1];
    assert.ok(Math.abs(day1.missed / 1000 - (1 - Math.exp(-1 / 3.75))) <= 0.001);
  });

  test('daily counts add up and nothing is reviewed that is not due', () => {
    for (const horizon of Sim.HORIZONS) {
      const c = compare(horizon);
      for (const plan of [c.spaced, c.missedStreak, c.singlePass]) {
        assert.strictEqual(plan.days.length, horizon);
        assert.strictEqual(plan.totalReviews, plan.days.reduce((s, d) => s + d.reviewed, 0));
        assert.strictEqual(plan.peakLoad, Math.max(...plan.days.map((d) => d.reviewed)));
        for (const d of plan.days) {
          assert.ok(d.reviewed === d.due || d.reviewed === 0);
          assert.strictEqual(d.firstStudies + d.recalled + d.missed, d.reviewed);
          assert.strictEqual(d.firstStudies, plan.days[0] === d ? 20 : 0);
          assert.strictEqual(Object.values(d.nextIntervals).reduce((a, b) => a + b, 0), d.reviewed);
        }
      }
    }
  });
});

describe('Exam simulator - monotonicity', () => {
  test('stability grows with every passed review, so decay slows', () => {
    let card = SM2.createCard('x');
    let last = 0;
    for (let i = 0; i < 6; i++) {
      card = SM2.review(card, 4, card.nextReview || T0);
      assert.ok(SM2.stabilityDays(card) > last);
      last = SM2.stabilityDays(card);
    }
  });

  test('single-pass retention falls as the exam moves away', () => {
    const r = Sim.HORIZONS.map((h) => compare(h).singlePass.examRetention);
    for (let i = 1; i < r.length; i++) assert.ok(r[i] < r[i - 1]);
  });

  test('a longer countdown never needs fewer reviews, and shares its first days with a shorter one', () => {
    for (let i = 1; i < Sim.HORIZONS.length; i++) {
      const short = compare(Sim.HORIZONS[i - 1]).spaced;
      const long = compare(Sim.HORIZONS[i]).spaced;
      assert.ok(long.totalReviews >= short.totalReviews);
      assert.deepStrictEqual(long.days.slice(0, short.horizon), short.days);
    }
  });

  test('retention never falls on a review and never rises without one', () => {
    const { spaced } = compare(30);
    spaced.days.forEach((d, i) => {
      assert.ok(d.after >= d.before);
      if (i > 0) assert.ok(d.before < spaced.days[i - 1].after);
    });
  });
});

describe('Exam simulator - missed 3-day streak', () => {
  test('days 1 to 3 have no reviews, and retention falls to exp(-4 / 3.75)', () => {
    const { gap, missedStreak, spaced } = compare(14);
    assert.deepStrictEqual(gap, { start: 1, end: 3 });
    for (const d of missedStreak.days.slice(1, 4)) {
      assert.strictEqual(d.reviewed, 0);
      assert.strictEqual(d.due, 20);
    }
    near(missedStreak.lowestRetention, Math.exp(-4 / 3.75));
    near(spaced.lowestRetention, Math.exp(-1 / 3.75));
  });

  test('on day 4 all 20 cards return, 13 lapse to a 1-day interval, and retention recovers', () => {
    const day4 = compare(14).missedStreak.days[4];
    assert.strictEqual(day4.reviewed, 20);
    assert.strictEqual(day4.missed, 13);
    assert.strictEqual(day4.nextIntervals[1], 13);
    assert.strictEqual(day4.nextIntervals[6], 7);
    near(day4.after, 1);
  });

  test('the streak costs reviews at every countdown and exam-day retention at 14, 21 and 30 days', () => {
    for (const horizon of Sim.HORIZONS) {
      const c = compare(horizon);
      assert.ok(c.missedStreak.totalReviews > c.spaced.totalReviews);
      assert.ok(c.missedStreak.examRetention > c.singlePass.examRetention);
      if (horizon > 7) assert.ok(c.missedStreak.examRetention < c.spaced.examRetention);
    }
  });

  test('on a part-learned deck the streak starts when cards are next due and ends before the exam', () => {
    let deck = freshDeck(5);
    for (const day of [-1, 0]) deck = deck.map((c) => SM2.review(c, 4, T0 + day * DAY_MS));
    assert.deepStrictEqual(compare(14, deck).gap, { start: 6, end: 8 });
    assert.deepStrictEqual(compare(7, deck).gap, { start: 4, end: 6 });
  });
});

describe('Exam simulator - night-before cramming is reported honestly', () => {
  test('it beats an early single pass on exam day, then fades within a week', () => {
    for (const horizon of Sim.HORIZONS) {
      const { nightBefore, singlePass, spaced } = compare(horizon);
      near(nightBefore.examRetention, Math.exp(-1 / 3.75));
      near(nightBefore.weekAfterRetention, Math.exp(-8 / 3.75));
      assert.ok(nightBefore.examRetention > singlePass.examRetention);
      assert.ok(spaced.weekAfterRetention > nightBefore.weekAfterRetention);
    }
  });
});

describe('Exam simulator - safety', () => {
  test('it never changes the cards it is given', () => {
    const deck = freshDeck(20).map((c, i) => Object.freeze(i % 2 ? SM2.review(c, 4, T0 - DAY_MS) : c));
    const before = JSON.stringify(deck);
    for (const horizon of Sim.HORIZONS) compare(horizon, Object.freeze(deck));
    assert.strictEqual(JSON.stringify(deck), before);
  });

  test('the same deck always gives the same result, whatever the start time', () => {
    const strip = (c) => [c.singlePass, c.spaced, c.missedStreak].map((p) => [p.totalReviews, pct(p.examRetention)]);
    assert.deepStrictEqual(compare(30), compare(30));
    assert.deepStrictEqual(strip(Sim.compareStudyPlans(freshDeck(20), T0 + 12345678, 30)), strip(compare(30)));
  });

  test('a countdown that is not a whole number of days is rejected', () => {
    for (const bad of [0, -7, 1.5, NaN, Infinity, '14']) {
      assert.throws(() => Sim.simulatePlan(freshDeck(2), T0, bad, () => true), /whole number/);
    }
  });
});

describe('Exam simulator - non-finite card guards (P2-2)', () => {
  const evilDeck = () => [
    { id: 'x', ease: NaN, interval: NaN, repetitions: NaN, nextReview: 0, lastReview: null, lapses: 0 },
    { id: 'y', ease: 2.5, interval: 5, repetitions: 2, nextReview: 0, lastReview: NaN, lapses: 0 },
    { id: 'z', ease: Infinity, interval: -3, repetitions: NaN, nextReview: NaN, lastReview: T0, lapses: 0 },
  ];

  test('NaN and infinite card fields never produce a NaN retention figure', () => {
    for (const horizon of Sim.HORIZONS) {
      const c = Sim.compareStudyPlans(evilDeck(), T0, horizon);
      for (const plan of [c.singlePass, c.nightBefore, c.spaced, c.missedStreak]) {
        assert.ok(Number.isFinite(plan.examRetention), 'examRetention finite at horizon ' + horizon);
        assert.ok(Number.isFinite(plan.weekAfterRetention), 'weekAfterRetention finite');
        assert.ok(plan.examRetention >= 0 && plan.examRetention <= 1, 'examRetention in [0,1]');
        for (const p of plan.points) {
          assert.ok(Number.isFinite(p.r), 'point retention finite, got ' + p.r);
          assert.ok(p.r >= 0 && p.r <= 1, 'point retention in [0,1]');
        }
      }
    }
  });

  test('recallAt returns 0, not NaN, for a card with non-finite fields', () => {
    assert.strictEqual(Sim.recallAt({ id: 'x', ease: NaN, interval: NaN, repetitions: NaN, lastReview: T0 }, T0 + DAY_MS), 0);
    assert.strictEqual(Sim.recallAt({ id: 'x', ease: 2.5, interval: 5, repetitions: 2, lastReview: NaN }, T0), 0);
  });

  test('a corrupted deck still yields a deterministic, finite comparison', () => {
    const a = Sim.compareStudyPlans(evilDeck(), T0, 14);
    const b = Sim.compareStudyPlans(evilDeck(), T0, 14);
    assert.strictEqual(a.spaced.examRetention, b.spaced.examRetention);
    assert.ok(Number.isFinite(a.spaced.totalReviews));
  });

  test('sanitizing does not change results for a valid deck', () => {
    // The README table numbers are reproducible from a clean 20-card deck.
    const c = compare(14);
    assert.strictEqual(pct(c.spaced.examRetention), 91.2);
    assert.strictEqual(c.spaced.totalReviews, 78);
  });
});

describe('Exam simulator - gap clamping for short horizons (P2-4)', () => {
  test('the gap never extends past the exam day for horizons below 4', () => {
    for (const horizon of [1, 2, 3]) {
      const c = Sim.compareStudyPlans(freshDeck(5), T0, horizon);
      assert.ok(c.gap.end <= horizon, 'horizon ' + horizon + ': gap end ' + c.gap.end + ' must not pass exam day ' + horizon);
      assert.ok(c.gap.start <= c.gap.end, 'horizon ' + horizon + ': gap start <= end');
      assert.ok(c.gap.start >= 0, 'horizon ' + horizon + ': gap start >= 0');
    }
  });

  test('short-horizon comparisons complete without error and stay finite', () => {
    for (const horizon of [1, 2, 3]) {
      const c = Sim.compareStudyPlans(freshDeck(5), T0, horizon);
      for (const plan of [c.singlePass, c.nightBefore, c.spaced, c.missedStreak]) {
        assert.ok(Number.isFinite(plan.examRetention));
        assert.strictEqual(plan.days.length, horizon);
      }
    }
  });

  test('the missed-streak plan skips exactly the clamped gap days', () => {
    for (const horizon of [1, 2, 3, 7, 14]) {
      const c = Sim.compareStudyPlans(freshDeck(5), T0, horizon);
      const { start, end } = c.gap;
      c.missedStreak.days.forEach((d) => {
        const skipped = d.day >= start && d.day <= end;
        if (skipped) assert.strictEqual(d.reviewed, 0, 'day ' + d.day + ' inside the gap must not be reviewed');
      });
    }
  });

  test('horizons of 4 and above keep the full 3-day gap before the exam', () => {
    const c = compare(14);
    assert.deepStrictEqual(c.gap, { start: 1, end: 3 });
    assert.ok(c.gap.end <= c.horizon - 1, 'gap ends before the exam day');
  });
});

describe('Exam simulator - page wiring', () => {
  const html = read('index.html');
  const app = read('app.js');
  const css = read('styles.css');
  const card = html.slice(html.indexOf('id="exam-sim"'), html.indexOf('</details>', html.indexOf('id="exam-sim"')));
  const code = app.slice(app.indexOf('let examPlans'), app.indexOf('// Guided Demo'));

  test('it is a closed card at the end of the review step, so the first view is unchanged', () => {
    assert.match(html, /<details class="model-card exam-card" id="exam-sim">/);
    assert.ok(html.indexOf('id="recall-model"') < html.indexOf('id="exam-sim"'));
    assert.ok(html.indexOf('id="panel-6"') < html.indexOf('id="exam-sim"'));
  });

  test('the countdown buttons match the simulator, and one is pressed', () => {
    const shown = [...card.matchAll(/data-horizon="(\d+)"/g)].map((m) => Number(m[1]));
    assert.deepStrictEqual(shown, Sim.HORIZONS);
    assert.strictEqual((card.match(/data-horizon="\d+" aria-pressed="true"/g) || []).length, 1);
    assert.match(card, /data-horizon="30" aria-pressed="true"/);
    assert.match(app, /examHorizon: 30,/);
  });

  test('groups are named, results are announced and the chart has a text alternative', () => {
    assert.match(card, /id="exam-horizons" role="group" aria-label="[^"]+"/);
    assert.match(card, /id="exam-days" role="group" aria-label="[^"]+"/);
    assert.match(card, /id="exam-gap-btn" aria-pressed="false"/);
    assert.match(card, /id="exam-result" role="status"/);
    assert.match(card, /id="exam-day-detail" role="status"/);
    assert.match(card, /<svg id="exam-chart" role="img" aria-label="[^"]+"/);
    assert.match(code, /svg\.setAttribute\('aria-label'/);
  });

  test('buttons are at least 44px in both directions at every width', () => {
    const rule = css.match(/\n\.exam-btn \{([^}]*)\}/)[1];
    assert.match(rule, /min-height:\s*44px/);
    assert.match(rule, /min-width:\s*44px/);
  });

  test('curves differ by dash as well as colour', () => {
    assert.match(css, /\.exam-line-single \{[^}]*var\(--warning\)[^}]*stroke-dasharray/);
    assert.doesNotMatch(css.match(/\.exam-line-spaced \{([^}]*)\}/)[1], /dasharray/);
  });

  test('the page says it is a model and not a measured trial', () => {
    assert.match(code, /planning model/);
    assert.match(code, /not a measured student memory trial/);
  });

  test('the simulator code never writes the schedule, the review log or saved progress', () => {
    assert.doesNotMatch(code, /state\.schedule\.set|state\.schedule\s*=|reviewLog|save\(\)|store\./);
  });

  test('countdown-sweep script pins all four countdowns for a new 20-card deck', () => {
    const { COUNTDOWNS, runCountdownSweep } = require('../scripts/countdown-sweep.js');
    assert.deepStrictEqual(COUNTDOWNS, [7, 14, 21, 30]);
    const res = runCountdownSweep(20);
    assert.strictEqual(res.summary.cramExamPercent, 76.6);
    assert.strictEqual(res.summary.cramWeekAfterPercent, 11.8);
    assert.strictEqual(res.summary.cramReviews, 20);
    assert.strictEqual(res.summary.minSpacedWeekAfterPercent, 63.7);
    assert.strictEqual(res.summary.maxSpacedWeekAfterPercent, 81.4);
    assert.deepStrictEqual(
      res.rows.map((r) => [r.countdownDays, r.spacedExamPercent, r.spacedWeekAfterPercent, r.spacedReviews]),
      [
        [7, 82.9, 65.0, 50],
        [14, 91.2, 81.4, 78],
        [21, 87.3, 80.3, 82],
        [30, 83.0, 63.7, 116],
      ]
    );
  });
});
