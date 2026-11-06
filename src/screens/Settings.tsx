import { useState } from 'react';
import { directions, isCheerful, type Direction } from '../data';
import { useI18n } from '../i18n';
import { Button, Icon, PageHeading } from '../ui';
import {
  PaperSpecimen,
  NightSpecimen,
  SignalSpecimen,
  CheerfulSpecimen,
} from './Specimens';

function ThemeOption({
  direction,
  active,
  selected,
  previewing,
  onChoose,
}: {
  direction: (typeof directions)[number];
  active: boolean;
  selected: boolean;
  previewing: boolean;
  onChoose: (id: Direction) => void;
}) {
  const { language, local, t } = useI18n();
  return (
    <button
      type="button"
      className={`theme-option theme-option-${direction.id} ${active ? 'active' : ''} ${
        previewing ? 'previewing' : ''
      }`}
      aria-pressed={selected}
      onClick={() => onChoose(direction.id)}
    >
      <span className="theme-dot" aria-hidden="true" />
      <div>
        <strong className="theme-name">{local(direction.name)}</strong>
        <span className="theme-name-id">
          {language === 'id' ? direction.name.en : direction.name.id}
        </span>
      </div>
      {active && <Icon name="check" size={16} className="theme-check" />}
      {previewing && (
        <span className="theme-preview-badge">{t('Pratinjau', 'Preview')}</span>
      )}
    </button>
  );
}

export function ThemePreview({
  direction,
  darkMode,
}: {
  direction: Direction;
  darkMode: boolean;
}) {
  const { t, local } = useI18n();
  const dir = directions.find((item) => item.id === direction) ?? directions[0];

  return (
    <div
      className="theme-preview-card"
      data-theme={direction}
      data-mode={darkMode ? 'dark' : 'light'}
      role="region"
      aria-label={t('Pratinjau tampilan', 'Appearance preview')}
    >
      <div className="theme-preview-surface">
        <div className="theme-preview-header">
          <span className="theme-preview-dot" />
          <span className="theme-preview-label">
            {local(dir.name)}
          </span>
          <span className="theme-preview-mode">
            <Icon name={darkMode ? 'moon' : 'sun'} size={14} />
            {darkMode ? t('Gelap', 'Dark') : t('Terang', 'Light')}
          </span>
        </div>
        <div className="theme-preview-specimen">
          {direction === 'kertas' && <PaperSpecimen />}
          {direction === 'malam' && <NightSpecimen />}
          {direction === 'sinyal' && <SignalSpecimen />}
          {isCheerful(direction) && <CheerfulSpecimen direction={direction} />}
        </div>
        <div className="theme-preview-footer">
          {local(dir.descriptor)}
        </div>
      </div>
    </div>
  );
}

export default function Settings({
  direction,
  darkMode,
  onDarkModeChange,
  previewDirection,
  onPreviewTheme,
  onApplyTheme,
  onCancelTheme,
}: {
  direction: Direction | null;
  darkMode: boolean;
  onDarkModeChange: (value: boolean) => void;
  previewDirection: Direction | null;
  onPreviewTheme: (id: Direction) => void;
  onApplyTheme: () => void;
  onCancelTheme: () => void;
}) {
  const { t } = useI18n();
  const selected = previewDirection ?? direction ?? 'kertas';
  const isPreviewing = previewDirection !== null;

  return (
    <section className="settings-page">
      <PageHeading
        eyebrow={t('PENGATURAN', 'SETTINGS')}
        title={t('Tampilan aplikasi', 'App appearance')}
        description={t(
          'Pilih arah visual dan atur mode terang atau gelap.',
          'Pick your visual direction and set light or dark mode.',
        )}
      />

      <div className="settings-section">
        <h2 className="settings-section-title">
          {t('Mode tampilan', 'Display mode')}
        </h2>
        <p className="settings-section-desc">
          {t(
            'Ubah keseluruhan antarmuka menjadi terang atau gelap.',
            'Switch the whole interface between light and dark.',
          )}
        </p>
        <div className="settings-toggle-group">
          <button
            type="button"
            className={`mode-toggle ${!darkMode ? 'active' : ''}`}
            aria-pressed={!darkMode}
            onClick={() => onDarkModeChange(false)}
          >
            <Icon name="sun" size={18} />
            <span>{t('Terang', 'Light')}</span>
          </button>
          <button
            type="button"
            className={`mode-toggle ${darkMode ? 'active' : ''}`}
            aria-pressed={darkMode}
            onClick={() => onDarkModeChange(true)}
          >
            <Icon name="moon" size={18} />
            <span>{t('Gelap', 'Dark')}</span>
          </button>
        </div>
      </div>

      <div className="settings-appearance-grid">
        <div className="settings-section">
          <h2 className="settings-section-title">
            {t('Arah visual', 'Visual direction')}
          </h2>
          <p className="settings-section-desc">
            {t(
              'Pilih suasana belajar yang paling nyaman bagi kamu.',
              'Choose the study atmosphere that feels most comfortable.',
            )}
          </p>
          <div className="theme-picker">
            {directions.map((dir) => (
              <ThemeOption
                key={dir.id}
                direction={dir}
                active={dir.id === direction}
                selected={dir.id === selected}
                previewing={isPreviewing && selected === dir.id}
                onChoose={onPreviewTheme}
              />
            ))}
          </div>
          <p className="settings-hint">
            {isCheerful(selected)
              ? t(
                  'Arah ceria. Konfeti dan penanda energi hanya muncul di sini.',
                  'Cheerful direction. Confetti and energy check-in appear here.',
                )
              : t(
                  'Arah tenang. Arus kerja yang damai, tanpa tekanan.',
                  'Calm direction. Peaceful flow, no pressure.',
                )}
          </p>
        </div>
        <div className="settings-section settings-preview">
          <h2 className="settings-section-title">
            {t('Pratinjau tema', 'Theme preview')}
          </h2>
          <ThemePreview key={selected} direction={selected} darkMode={darkMode} />
          <p className="settings-hint" role="status" aria-live="polite">
            {isPreviewing
              ? t(
                  'Perubahan belum disimpan. Terapkan untuk menggunakannya.',
                  'Changes are not saved yet. Apply to use this appearance.',
                )
              : direction
                ? t(
                    'Tampilan yang digunakan saat ini.',
                    'Your currently applied appearance.',
                  )
                : t(
                    'Pilih tema untuk mencoba tampilannya.',
                    'Choose a theme to preview its appearance.',
                  )}
          </p>
          <div className="theme-preview-actions">
            <Button
              type="button"
              variant="secondary"
              onClick={onCancelTheme}
            >
              {t('Batalkan', 'Cancel')}
            </Button>
            <Button
              type="button"
              variant="primary"
              onClick={onApplyTheme}
              disabled={!isPreviewing}
            >
              {t('Terapkan', 'Apply')}
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
