import assert from 'node:assert/strict';
import test from 'node:test';
import {
  activeStreak, badges, calculateXP, checkBadges, gamificationSubjects,
  levelFromXP, levelProgress, SUBJECT_MASTERY_TARGET, updateStreak, utcWeekStart,
} from '../src/lib/gamification.ts';

test('XP previews cover every item type and difficulty without writing a profile', () => {
  for (const [type, base] of Object.entries({ flashcard: 10, mcq: 15, math_explanation: 20, code_explanation: 20 })) {
    assert.equal(calculateXP(type, 'recall'), base);
    assert.equal(calculateXP(type, 'apply'), base + 5);
    assert.equal(calculateXP(type, 'trap'), base + 10);
  }
});

test('levels and progress agree exactly at milestone boundaries', () => {
  for (const [xp, level] of [[0, 1], [99, 1], [100, 2], [399, 2], [400, 3], [899, 3], [900, 4], [5000, 8]]) {
    assert.equal(levelFromXP(xp), level);
    const progress = levelProgress(xp);
    assert.ok(progress.start <= xp && progress.next > xp);
    assert.ok(progress.percent >= 0 && progress.percent < 100);
    assert.equal(progress.remaining, progress.next - xp);
  }
  assert.equal(levelProgress(100).percent, 0);
  assert.equal(levelProgress(250).percent, 50);
  for (const invalid of [-10, Number.NaN, Number.POSITIVE_INFINITY]) assert.equal(levelFromXP(invalid), 1);
});

test('streaks do not double-count a day, handle pauses, and cross year/leap boundaries', () => {
  assert.equal(updateStreak(null, '2026-11-06'), 1);
  assert.equal(updateStreak('2026-11-06', '2026-11-06', 7), 7);
  assert.equal(updateStreak('2026-11-05', '2026-11-06', 7), 8);
  assert.equal(updateStreak('2026-11-04', '2026-11-06', 7), 1);
  assert.equal(updateStreak('2026-12-31', '2027-01-01', 3), 4);
  assert.equal(updateStreak('2024-02-28', '2024-02-29', 3), 4);
  assert.equal(updateStreak('2026-02-30', '2026-03-01', 3), 1);
  assert.equal(updateStreak('2026-11-05', 'invalid', 3), 3);
  assert.equal(updateStreak('2026-11-07', '2026-11-06', 3), 3);
});

test('expired streaks are shown calmly as inactive without deleting their history', () => {
  assert.equal(activeStreak({ streak: 7, last_activity: '2026-11-06' }, '2026-11-06'), 7);
  assert.equal(activeStreak({ streak: 7, last_activity: '2026-11-05' }, '2026-11-06'), 7);
  assert.equal(activeStreak({ streak: 7, last_activity: '2026-11-04' }, '2026-11-06'), 0);
  assert.equal(activeStreak({ streak: 7, last_activity: null }, '2026-11-06'), 0);
  assert.equal(activeStreak({ streak: 7, last_activity: '2026-11-07' }, '2026-11-06'), 0);
});

test('weekly boundaries use Monday UTC rather than local time or a fixed sample date', () => {
  assert.equal(utcWeekStart('2026-11-02'), '2026-11-02');
  assert.equal(utcWeekStart('2026-11-08'), '2026-11-02');
  assert.equal(utcWeekStart('2026-11-09'), '2026-11-09');
  assert.equal(utcWeekStart('2027-01-01'), '2026-12-28');
  assert.throws(() => utcWeekStart('2026-02-30'), RangeError);
});

test('badge eligibility includes XP, historical streaks, and all five subjects', () => {
  const profile = Object.freeze({ xp: 1000, streak: 0 });
  const stats = Object.freeze({ totalReviews: 1, longestStreak: 7, earnedBadges: Object.freeze(['first_review', 'xp_100']),
    subjectMastery: Object.freeze({ math: 20, programming: 19, cybersecurity: 20, webdev: 20, other: 20 }) });
  const earned = checkBadges(profile, stats).map((badge) => badge.id);
  assert.deepEqual(earned, ['streak_3', 'streak_7', 'xp_500', 'xp_1000', 'mastery_math', 'mastery_cybersecurity', 'mastery_webdev', 'mastery_other']);
  assert.equal(checkBadges({ xp: 0, streak: 0 }, { totalReviews: 0, subjectMastery: {} }).length, 0);
  assert.equal(badges.length, new Set(badges.map((badge) => badge.id)).size);
  assert.equal(gamificationSubjects.length, 5);
  for (const subject of gamificationSubjects) assert.equal(badges.find((badge) => badge.id === `mastery_${subject}`).target, SUBJECT_MASTERY_TARGET);
  assert.ok(badges.every((badge) => badge.name.id && badge.name.en && badge.description.id && badge.description.en));
});
