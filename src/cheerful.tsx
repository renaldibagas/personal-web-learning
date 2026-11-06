import { useId, type CSSProperties } from 'react';
import { type CheerfulDirection, type Screen } from './data';
import { copy, useI18n } from './i18n';
import { Icon, Logo, useStoredState } from './ui';

/** Decorative shapes are drawn in CSS, with no image or icon-font requests. */
export function GardenSprig() {
  return (
    <span className="botanical" aria-hidden="true">
      <span className="botanical-sun" />
      <span className="botanical-stem">
        <i /><i /><i /><i /><i /><i />
      </span>
      <span className="botanical-ground" />
    </span>
  );
}

export function GardenNote() {
  const { t } = useI18n();
  return (
    <div className="garden-bed-note">
      <GardenSprig />
      <p>{t('Yang dirawat,', 'What you tend,')}<br /><em>{t('akan tumbuh.', 'will grow.')}</em></p>
      <span>{t('Termasuk rasa ingin tahumu.', 'Including your curiosity.')}</span>
    </div>
  );
}

const energyOptions = [
  {
    id: 'santai',
    label: copy('Santai', 'Easygoing'),
    line: copy('Pelan juga sampai. Satu kartu dulu?', 'Slow is a pace, too. How about one card?'),
  },
  {
    id: 'fokus',
    label: copy('Fokus', 'Focused'),
    line: copy('Ruangmu sudah siap. Mari tuntaskan satu sesi.', 'Your space is ready. Let’s settle into one session.'),
  },
  {
    id: 'capek',
    label: copy('Capek', 'Tired'),
    line: copy('Tak perlu memaksa. Satu catatan, lalu istirahat.', 'No need to push. One note, then a little rest.'),
  },
] as const;
type Energy = (typeof energyOptions)[number]['id'];

export function EnergyCheckIn() {
  const { t, local } = useI18n();
  const id = useId();
  const [stored, setEnergy] = useStoredState<Energy>('lazystudy.energy', 'santai');
  const energy = energyOptions.find((option) => option.id === stored) ?? energyOptions[0];
  return (
    <section className="energy-checkin" aria-labelledby={`${id}-label`}>
      <div className="energy-heading">
        <span className="energy-dial" aria-hidden="true"><i /><i /><i /></span>
        <h2 id={`${id}-label`}>{t('Energi hari ini', 'Today’s energy')}</h2>
        <span>{t('Boleh berubah.', 'It can change.')}</span>
      </div>
      <div className="energy-options" role="group" aria-labelledby={`${id}-label`}>
        {energyOptions.map((option) => (
          <button
            type="button"
            key={option.id}
            aria-pressed={energy.id === option.id}
            onClick={() => setEnergy(option.id)}
          >
            {local(option.label)}
            {energy.id === option.id && <Icon name="check" size={13} />}
          </button>
        ))}
      </div>
      <p className="energy-line" aria-live="polite" aria-atomic="true">{local(energy.line)}</p>
    </section>
  );
}

const confetti = [
  [-70, -32, -45], [-48, -57, 28], [-19, -64, -22], [20, -60, 55],
  [49, -48, -30], [73, -21, 36], [69, 23, -48], [44, 43, 24],
  [17, 50, -15], [-21, 48, 60], [-49, 36, 30], [-75, 12, -35],
];

/** Mounted on a new correct answer; the feedback's existing live region speaks the result. */
export function AnswerCelebration() {
  const { t } = useI18n();
  return (
    <div className="answer-celebration" aria-hidden="true">
      <span className="answer-confetti">
        {confetti.map(([x, y, rotation], index) => (
          <i
            key={index}
            style={{
              '--piece-x': `${x}px`,
              '--piece-y': `${y}px`,
              '--piece-turn': `${rotation}deg`,
              '--piece-delay': `${(index % 3) * 35}ms`,
            } as CSSProperties}
          />
        ))}
      </span>
      <span className="answer-sticker"><Icon name="check" size={16} />{t('Tepat.', 'Spot on.')}</span>
    </div>
  );
}

export function ScreenStamp({ direction, screen }: {
  direction: CheerfulDirection;
  screen: Exclude<Screen, 'dashboard' | 'settings'>;
}) {
  const { t } = useI18n();
  const labels = {
    taman: {
      study: t('Rawat yang mulai kamu pahami.', 'Tend to what you’re learning.'),
      notes: t('Tempat ide berakar.', 'Where ideas take root.'),
      community: t('Tumbuh bersama.', 'Room to grow together.'),
    },
    sorak: {
      study: t('Satu percobaan lebih dekat.', 'One try closer.'),
      notes: t('Bikin idenya nyambung.', 'Make the ideas click.'),
      community: t('Usaha bersama, tepuk tangan bersama.', 'Shared effort. Shared applause.'),
    },
    kopi: {
      study: t('Satu porsi pemahaman.', 'A serving of understanding.'),
      notes: t('Bacaan teman singgah.', 'A little reading for your stay.'),
      community: t('Meja untuk berlima.', 'A table for five.'),
    },
  };
  return (
    <div className="screen-stamp">
      <span className="screen-stamp-mark" aria-hidden="true" />
      <span>{labels[direction][screen]}</span>
      <span className="screen-stamp-index">{screen === 'study' ? '02' : screen === 'notes' ? '03' : '04'}</span>
    </div>
  );
}

export function CafeStillLife() {
  return (
    <span className="cafe-still-life" aria-hidden="true">
      <span className="cafe-book"><i /><i /><i /></span>
      <span className="cafe-saucer"><span className="cafe-cup"><i /></span></span>
      <span className="cafe-pencil" />
    </span>
  );
}

export function CheerfulSpecimen({ direction }: { direction: CheerfulDirection }) {
  const { t } = useI18n();
  if (direction === 'taman') {
    return (
      <div className="chooser-mini chooser-mini-garden" aria-hidden="true">
        <div className="chooser-garden-rail"><Logo compact /><i /><i /><i /><span>NR</span></div>
        <div className="chooser-garden-content">
          <span className="chooser-mini-label">{t('RUANG UNTUK TUMBUH', 'ROOM TO GROW')}</span>
          <p>{t('Sedikit hari ini,', 'A little today,')}<br /><em>{t('tumbuh esok hari.', 'a little growth tomorrow.')}</em></p>
          <div className="chooser-garden-focus">
            <div><span>{t('SEMAI PEMAHAMAN', 'PLANT AN IDEA')}</span><strong>{t('Satu kartu dulu.', 'Just one card.')}</strong><b>{t('Mulai belajar', 'Start learning')} →</b></div>
            <GardenSprig />
          </div>
          <div className="chooser-seed-row"><span>01 <i /></span><span>02 <i /></span><span>03 <i /></span></div>
        </div>
      </div>
    );
  }
  if (direction === 'sorak') {
    return (
      <div className="chooser-mini chooser-mini-rally" aria-hidden="true">
        <div className="chooser-rally-top"><Logo /><span>{t('AYO, COBA.', 'GIVE IT A GO.')}</span></div>
        <p>{t('Kecil langkahnya.', 'Small steps.')}<br /><span>{t('Besar artinya.', 'Big meaning.')}</span></p>
        <div className="chooser-rally-grid">
          <div><small>{t('SESI HARI INI', 'TODAY’S SESSION')}</small><strong>08<small>{t('mnt', 'min')}</small></strong><b>{t('Mulai dari sini', 'Start right here')} <Icon name="arrowUp" size={9} /></b></div>
          <div><span>{t('TERUS TUMBUH', 'KEEP GROWING')}</span><strong>12</strong><small>{t('hari beruntun', 'day streak')}</small></div>
          <span>{t('Satu lagi? Bisa.', 'One more? You can.')}<i /></span>
        </div>
      </div>
    );
  }
  return (
    <div className="chooser-mini chooser-mini-cafe" aria-hidden="true">
      <div className="chooser-cafe-top"><span>{t('RUANG SINGGAH', 'STAY A WHILE')}</span><Logo /><span>No. 05</span></div>
      <p>{t('Duduk dulu,', 'Settle in,')} <em>Nadia.</em></p>
      <div className="chooser-cafe-grid">
        <div className="chooser-cafe-special"><span>{t('SAJIAN HARI INI', 'TODAY’S SPECIAL')}</span><CafeStillLife /><strong>{t('Aturan rantai', 'The chain rule')}</strong><small>{t('8 menit · disajikan hangat', '8 minutes · served warm')}</small></div>
        <div className="chooser-cafe-menu"><span>{t('Menu belajar', 'Study menu')}</span><p>{t('Matematika', 'Mathematics')}<b>24</b></p><p>{t('Pemrograman', 'Programming')}<b>18</b></p><p>{t('Keamanan Siber', 'Cybersecurity')}<b>16</b></p><i>{t('Nikmati pelan-pelan.', 'Take your time.')}</i></div>
      </div>
    </div>
  );
}
