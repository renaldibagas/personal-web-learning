import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { activeStreak, badges, levelFromXP, levelProgress, WEEKLY_REVIEW_TARGET } from '../lib/gamification';
import type { Profile } from '../../supabase/types';
import { Icon, Progress } from '../ui';
import './Gamification.css';

export function XPProgress({ xp }: { xp: number }) {
  const { t, number } = useI18n();
  const progress = levelProgress(xp);
  return <div className="game-xp">
    <div className="game-xp-heading"><span>{t('Level', 'Level')} {number(progress.level)}</span><strong>{number(progress.total)} <small>XP</small></strong></div>
    <Progress value={progress.percent} label={t(
      `${number(progress.total)} XP; level berikutnya pada ${number(progress.next)} XP`,
      `${number(progress.total)} XP; next level at ${number(progress.next)} XP`,
    )} />
    <p>{t(`${number(progress.remaining)} XP menuju level ${number(progress.level + 1)}. Tidak perlu terburu-buru.`,
      `${number(progress.remaining)} XP to level ${number(progress.level + 1)}. There is no rush.`)}</p>
  </div>;
}

function StreakIcon({ active }: { active: boolean }) {
  return <svg width="27" height="27" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {active ? <><path d="M13 2c1 5-4 6-4 10 0 1 1 2 2 2 2 0 3-2 3-4 4 3 5 5 5 7a7 7 0 0 1-14-1c0-4 3-7 4-9 0 3 1 4 2 4 0-3 3-5 2-9Z" /></>
      : <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M7 3v4m10-4v4M3 11h18m-13 4h2m4 0h2" /></>}
  </svg>;
}

export function StreakCounter({ profile, today }: { profile: Pick<Profile, 'streak' | 'last_activity'>; today: string }) {
  const { t, number } = useI18n();
  const streak = activeStreak(profile, today);
  return <div className="game-streak">
    <span className="game-streak-icon"><StreakIcon active={streak > 0} /></span>
    <strong>{number(streak)}</strong>
    <span>{t('hari beruntun', 'day streak')}<small>{streak > 0
      ? t('Jeda juga bagian dari proses.', 'Rest is part of the process.')
      : t('Mulai lagi kapan saja. Jejakmu tetap ada.', 'Start again whenever you like. Your progress stays.')}</small></span>
  </div>;
}

export function BadgeGrid({ earned }: { earned: readonly string[] }) {
  const { t, local, number } = useI18n();
  const earnedIds = new Set(earned);
  const count = badges.filter((badge) => earnedIds.has(badge.id)).length;
  return <div className="game-badges">
    <p className="game-badge-intro">{t(`${number(count)} lencana menjadi jejak belajarmu. Bukan daftar yang harus dikejar.`,
      `${number(count)} badges mark your learning journey. Not a checklist to chase.`)}</p>
    <ul className="game-badge-grid">{badges.map((badge) => {
      const unlocked = earnedIds.has(badge.id);
      return <li className={`game-badge ${unlocked ? 'game-badge-earned' : 'game-badge-locked'}`} key={badge.id}>
        <span className="game-badge-symbol"><Icon name={badge.kind === 'mastery' ? 'book' : badge.kind === 'streak' ? 'leaf' : 'bookmark'} size={22} /></span>
        <div><strong>{local(badge.name)}</strong><p>{local(badge.description)}</p><span className="game-badge-state">
          <Icon name={unlocked ? 'check' : 'clock'} size={12} />{unlocked ? t('Sudah diraih', 'Earned') : t('Belum diraih', 'Not yet earned')}
        </span></div>
      </li>;
    })}</ul>
  </div>;
}

export function WeeklyReviewProgress({ reviews, activeDays, target = WEEKLY_REVIEW_TARGET }: {
  reviews: number;
  activeDays: number;
  target?: number;
}) {
  const { t, number } = useI18n();
  const safeTarget = Number.isFinite(target) && target > 0 ? target : WEEKLY_REVIEW_TARGET;
  return <div className="game-weekly">
    <div><span>{t('Pengulangan pekan ini', 'Reviews this week')}</span><strong>{number(reviews)} <small>/ {number(safeTarget)}</small></strong></div>
    <Progress value={reviews / safeTarget * 100} label={t(`${number(reviews)} dari patokan ${number(safeTarget)} pengulangan pekan ini`,
      `${number(reviews)} of a gentle ${number(safeTarget)}-review guide this week`)} />
    <p>{t(`${number(activeDays)} hari belajar tercatat. Patokan ini boleh kurang, boleh lebih.`,
      `${number(activeDays)} study days recorded. Less or more than this guide is welcome.`)}</p>
  </div>;
}

// Keep mounted in the app shell so a level-up during a study session is visible.
// Only observes server-backed profile XP; never invents XP or replays on first load.
export function CelebrationToast({ userId, xp }: { userId: string | null; xp: number | null }) {
  const { t, number } = useI18n();
  const previous = useRef<{ userId: string; level: number } | null>(null);
  const [celebration, setCelebration] = useState<{ userId: string; level: number } | null>(null);

  useEffect(() => {
    if (!userId) {
      previous.current = null;
      setCelebration(null);
      return;
    }
    if (xp === null) return;
    const level = levelFromXP(xp);
    if (previous.current?.userId === userId && level > previous.current.level) setCelebration({ userId, level });
    previous.current = { userId, level };
  }, [userId, xp]);

  useEffect(() => {
    if (!celebration) return;
    const timer = window.setTimeout(() => setCelebration(null), 7000);
    return () => window.clearTimeout(timer);
  }, [celebration]);

  return <div className="game-celebration-region" role="status" aria-live="polite" aria-atomic="true">
    {celebration?.userId === userId && <div className="game-celebration">
      <Icon name="leaf" size={25} /><span><strong>{t(`Level ${number(celebration.level)}. Langkah kecilmu tercatat.`,
        `Level ${number(celebration.level)}. Your small steps count.`)}</strong><small>{t('Sedikit hari ini. Lebih paham besok.', 'A little today. A little clearer tomorrow.')}</small></span>
      <button type="button" className="icon-button" aria-label={t('Tutup perayaan', 'Dismiss celebration')} onClick={() => setCelebration(null)}><Icon name="close" size={16} /></button>
    </div>}
  </div>;
}
