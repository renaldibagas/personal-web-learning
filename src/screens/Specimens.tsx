import { useI18n } from '../i18n';
import { Icon, Logo, StudySketch } from '../ui';

export function PaperSpecimen() {
  const { t } = useI18n();
  return (
    <div className="specimen specimen-paper" aria-hidden="true">
      <div className="specimen-masthead">
        <Logo />
        <span>01 — {t('BERANDA', 'OVERVIEW')}</span>
      </div>
      <div className="paper-specimen-heading">
        {t('Selamat sore,', 'Good afternoon,')}
        <br />
        <em>Nadia.</em>
      </div>
      <div className="paper-specimen-rule">
        <span>{t('SEDIKIT HARI INI', 'A LITTLE TODAY')}</span>
        <span>05 / 11</span>
      </div>
      <div className="paper-specimen-focus">
        <div>
          <small>{t('LANJUTKAN BELAJAR', 'PICK UP WHERE YOU LEFT OFF')}</small>
          <p>{t('Satu langkah lagi.', 'One more step.')}</p>
          <span className="specimen-link">
            {t('Buka latihan', 'Open practice')} <Icon name="arrow" size={13} />
          </span>
        </div>
        <StudySketch />
      </div>
      <div className="paper-specimen-footer">
        <span>{t('01 Matematika', '01 Mathematics')}</span>
        <span>{t('02 Pemrograman', '02 Programming')}</span>
      </div>
    </div>
  );
}

export function NightSpecimen() {
  const { t } = useI18n();
  return (
    <div className="specimen specimen-night" aria-hidden="true">
      <div className="night-specimen-rail">
        <Logo compact />
        <Icon name="home" size={16} />
        <Icon name="cards" size={16} />
        <Icon name="book" size={16} />
        <div className="mini-avatar">NR</div>
      </div>
      <div className="night-specimen-main">
        <div className="night-specimen-meta">
          <span>{t('RUANG BELAJAR', 'STUDY DESK')}</span>
          <span>20:14</span>
        </div>
        <p className="night-specimen-heading">
          {t('Malam yang tenang.', 'A quiet evening.')}
        </p>
        <div className="night-specimen-focus">
          <div className="specimen-status">
            <i />
            {t('SESI BERIKUTNYA', 'NEXT SESSION')}
          </div>
          <div className="night-specimen-count">
            03<span>{t('kartu untuk diingat', 'cards to remember')}</span>
          </div>
          <div className="night-specimen-action">
            {t('Mulai sesi singkat', 'Start a short session')}
            <Icon name="arrow" size={15} />
          </div>
        </div>
        <div className="night-specimen-bottom">
          <div>
            <span>12</span>
            <small>{t('HARI BERUNTUN', 'DAY STREAK')}</small>
          </div>
          <div className="mini-bars">
            {[35, 55, 42, 72, 58, 86, 24].map((height, index) => (
              <i key={index} style={{ height: `${height}%` }} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function SignalSpecimen() {
  const { t } = useI18n();
  return (
    <div className="specimen specimen-signal" aria-hidden="true">
      <div className="signal-specimen-top">
        <Logo />
        <span>05.11.26</span>
      </div>
      <p className="signal-specimen-heading">
        {t('Satu per satu.', 'One thing at a time.')}
      </p>
      <div className="signal-specimen-grid">
        <div className="signal-specimen-primary">
          <span>{t('SESI BERIKUTNYA', 'NEXT SESSION')}</span>
          <strong>
            08<small>{t('mnt', 'min')}</small>
          </strong>
          <span>
            {t('Aturan rantai', 'The chain rule')}
            <Icon name="arrowUp" size={16} />
          </span>
        </div>
        <div className="signal-specimen-stat">
          <span>{t('RUNTUTAN', 'STREAK')}</span>
          <strong>
            12<span>↗</span>
          </strong>
          <small>{t('hari, sesuai ritmemu', 'days, at your pace')}</small>
        </div>
        <div className="signal-specimen-line">
          <Icon name="math" size={16} />
          <span>{t('Matematika', 'Mathematics')}</span>
          <strong>72%</strong>
        </div>
      </div>
    </div>
  );
}

export { CheerfulSpecimen } from '../cheerful';
