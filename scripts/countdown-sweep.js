#!/usr/bin/env node
/**
 * Sweep StudyLens AI Exam-Day Retention Simulator across all four UI countdowns
 * (7, 14, 21, and 30 days) for a new 20-card deck, comparing night-before cramming,
 * single-pass day-0 study, SM-2 spaced review, and a missed 3-day streak.
 *
 * Usage:
 *   node scripts/countdown-sweep.js
 *   node scripts/countdown-sweep.js --json
 */
'use strict';

const path = require('path');
const SM2 = require(path.join(__dirname, '..', 'src', 'sm2.js'));
const ExamSim = require(path.join(__dirname, '..', 'src', 'exam-sim.js'));

const COUNTDOWNS = [7, 14, 21, 30];

function pct(x) {
  return Number((x * 100).toFixed(1));
}

function runCountdownSweep(cardCount = 20) {
  const now = Date.UTC(2027, 0, 1);
  const deck = Array.from({ length: cardCount }, (_, i) => SM2.createCard('card-' + i, now));
  const rows = COUNTDOWNS.map((days) => {
    const res = ExamSim.compareStudyPlans(deck, now, days);
    return {
      countdownDays: days,
      cramExamPercent: pct(res.nightBefore.examRetention),
      cramWeekAfterPercent: pct(res.nightBefore.weekAfterRetention),
      cramReviews: res.nightBefore.totalReviews,
      singlePassExamPercent: pct(res.singlePass.examRetention),
      spacedExamPercent: pct(res.spaced.examRetention),
      spacedWeekAfterPercent: pct(res.spaced.weekAfterRetention),
      spacedReviews: res.spaced.totalReviews,
      spacedStudyDays: res.spaced.studyDays,
      missedStreakExamPercent: pct(res.missedStreak.examRetention),
      missedStreakWeekAfterPercent: pct(res.missedStreak.weekAfterRetention),
      missedStreakReviews: res.missedStreak.totalReviews,
    };
  });

  const spacedWeekVals = rows.map((r) => r.spacedWeekAfterPercent);
  return {
    cardCount,
    countdowns: COUNTDOWNS,
    summary: {
      cramExamPercent: rows[0].cramExamPercent,
      cramWeekAfterPercent: rows[0].cramWeekAfterPercent,
      cramReviews: rows[0].cramReviews,
      minSpacedWeekAfterPercent: Math.min(...spacedWeekVals),
      maxSpacedWeekAfterPercent: Math.max(...spacedWeekVals),
      minSpacedReviews: Math.min(...rows.map((r) => r.spacedReviews)),
      maxSpacedReviews: Math.max(...rows.map((r) => r.spacedReviews)),
    },
    rows,
  };
}

module.exports = { COUNTDOWNS, runCountdownSweep };

if (require.main === module) {
  const data = runCountdownSweep(20);
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(data, null, 2));
  } else {
    const s = data.summary;
    console.log('StudyLens AI 4-countdown sweep (20-card new deck: 7, 14, 21, 30 days)');
    console.log(`Cramming (night before): ${s.cramExamPercent}% exam day -> ${s.cramWeekAfterPercent}% a week later (${s.cramReviews} reviews)`);
    console.log(`Spaced (SM-2) week-after range: ${s.minSpacedWeekAfterPercent}% to ${s.maxSpacedWeekAfterPercent}% (${s.minSpacedReviews} to ${s.maxSpacedReviews} reviews)`);
    console.log('');
    console.log('Days | Cram exam/+7d | Single exam | SM-2 exam/+7d (rev, days) | Miss-3d exam/+7d (rev)');
    for (const r of data.rows) {
      console.log(
        `${String(r.countdownDays).padStart(4)} | ${r.cramExamPercent.toFixed(1)}% / ${r.cramWeekAfterPercent.toFixed(1)}%  | ${String(r.singlePassExamPercent.toFixed(1) + '%').padStart(11)} | ${r.spacedExamPercent.toFixed(1)}% / ${r.spacedWeekAfterPercent.toFixed(1)}% (${String(r.spacedReviews).padStart(3)}, ${String(r.spacedStudyDays).padStart(2)}d) | ${r.missedStreakExamPercent.toFixed(1)}% / ${r.missedStreakWeekAfterPercent.toFixed(1)}% (${r.missedStreakReviews})`
      );
    }
  }
}
