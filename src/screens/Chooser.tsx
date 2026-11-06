import { directions, cheerfulDirections, isCheerful, type Direction } from '../data';
import { useI18n } from '../i18n';
import { Icon } from '../ui';
import {
  PaperSpecimen,
  NightSpecimen,
  SignalSpecimen,
  CheerfulSpecimen,
} from './Specimens';

function DirectionSpecimen({
  direction,
}: {
  direction: (typeof directions)[number];
}) {
  return (
    <div className="direction-specimen" aria-hidden="true">
      {direction.id === 'kertas' ? (
        <PaperSpecimen />
      ) : direction.id === 'malam' ? (
        <NightSpecimen />
      ) : direction.id === 'sinyal' ? (
        <SignalSpecimen />
      ) : (
        <CheerfulSpecimen direction={direction.id} />
      )}
    </div>
  );
}

export default function Chooser({
  onChoose,
}: {
  onChoose: (direction: Direction) => void;
}) {
  const { t, local } = useI18n();
  return (
    <main className="chooser" id="main-content" tabIndex={-1}>
      <header className="chooser-header">
        <div className="chooser-index">
          <span className="eyebrow">
            {t('LAZYSTUDY / LAB DESAIN', 'LAZYSTUDY / DESIGN LAB')}
          </span>
          <span className="eyebrow">{t('EDISI 001', 'EDITION 001')}</span>
        </div>
        <h1>
          {t('Pilih arah visual', 'Choose your direction')}
          <span>.</span>
        </h1>
        <p>
          {t(
            'Ruang yang tepat untuk pikiran yang sedang belajar.',
            'The right space for a mind that’s learning.',
          )}
          <br />
          <span>
            {t(
              'Enam suasana. Dua karakter: tenang dan ceria. Tetap dengan ritmemu.',
              'Six moods. Two temperaments: calm and cheerful. Always at your pace.',
            )}
          </span>
        </p>
      </header>
      <div className="direction-cards">
        {directions.filter((direction) => !isCheerful(direction.id)).map((direction) => (
          <div
            className={`direction-card direction-card-${direction.id} theme-${direction.id}`}
            key={direction.id}
            role="button"
            tabIndex={0}
            aria-label={`${t('Buka arah', 'Open direction')} ${direction.letter} — ${local(direction.name)}`}
            onClick={() => onChoose(direction.id)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                onChoose(direction.id);
              }
            }}
          >
            <DirectionSpecimen direction={direction} />
            <div className="direction-card-body">
              <div className="direction-card-title">
                <span className="direction-letter">{direction.letter}</span>
                <h2>{local(direction.name)}</h2>
                <span className="direction-open">
                  <Icon name="arrowUp" size={21} />
                </span>
              </div>
              <h3>{local(direction.descriptor)}</h3>
              <p>{local(direction.description)}</p>
              <div className="direction-card-detail">
                <span>{local(direction.detail)}</span>
                <span className={`palette palette-${direction.id}`}>
                  <i />
                  <i />
                  <i />
                </span>
              </div>
            </div>
          </div>
        ))}
      </div>
      <section className="chooser-cheerful-group" aria-labelledby="cheerful-group-title">
        <header className="chooser-cheerful-heading">
          <div>
            <span className="small-label">02 / {t('KARAKTER KEDUA', 'THE SECOND TEMPERAMENT')}</span>
            <h2 id="cheerful-group-title">{t('Ceria', 'Cheerful')}<span>.</span></h2>
          </div>
          <p>{t('Sedikit warna. Sedikit semangat. Banyak ruang untuk jadi diri sendiri.', 'A little colour. A little encouragement. Plenty of room to be yourself.')}</p>
        </header>
        <div className="chooser-cheerful-cards">
          {cheerfulDirections.map((direction) => (
            <div
              className={`chooser-cheerful-card chooser-card-${direction.id} theme-${direction.id}`}
              key={direction.id}
              role="button"
              tabIndex={0}
              aria-label={`${t('Buka arah', 'Open direction')} ${direction.letter} — ${local(direction.name)}`}
              onClick={() => onChoose(direction.id)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  onChoose(direction.id);
                }
              }}
            >
              <CheerfulSpecimen direction={direction.id} />
              <div className="chooser-cheerful-body">
                <div className="chooser-cheerful-title">
                  <span>{direction.letter}</span>
                  <h3>{local(direction.name)}</h3>
                  <Icon name="arrowUp" size={21} />
                </div>
                <h4>{local(direction.descriptor)}</h4>
                <p>{local(direction.description)}</p>
                <div className="chooser-cheerful-detail">
                  <span>{local(direction.detail)}</span>
                  <span className="chooser-cheerful-palette" aria-hidden="true"><i /><i /><i /></span>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>
      <footer className="chooser-footer">
        <div>
          <span className="small-label">
            {t('COBA LANGSUNG', 'MAKE YOURSELF AT HOME')}
          </span>
          <p>
            {t(
              'Buka kartu. Balik flashcard. Tanya catatan.',
              'Pick a direction. Flip a card. Ask your notes.',
            )}
          </p>
        </div>
        <div className="chooser-includes">
          <span>
            <Icon name="home" size={15} />
            {t('4 layar lengkap', '4 complete screens')}
          </span>
          <span>
            <Icon name="web" size={15} />
            {t('Desktop & seluler', 'Desktop & mobile')}
          </span>
          <span className="demo-label">
            <i />
            {t('Data contoh', 'Sample data')}
          </span>
        </div>
      </footer>
    </main>
  );
}
