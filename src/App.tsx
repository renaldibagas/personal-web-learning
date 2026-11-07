import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  directions,
  isCheerful,
  materials as initialMaterials,
  navigation,
  subjects,
  type Direction,
  type Material,
  type Screen,
  type StudyTab,
  type SubjectFilter,
  type SavedInsight,
} from './data';
import { copy, useI18n, type Localized } from './i18n';
import { Button, Dialog, Icon, Logo, Toast, useStoredState } from './ui';
import Chooser from './screens/Chooser';
import Dashboard from './screens/Dashboard';
import Study from './screens/Study';
import Notes from './screens/Notes';
import Community from './screens/Community';
import PublicProfile from './screens/PublicProfile';
import Admin from './screens/Admin';
import Settings from './screens/Settings';
import UploadDialog from './screens/UploadDialog';
import { GardenNote } from './cheerful';
import { AuthProvider, useAuth } from './context/AuthContext';
import { CelebrationToast } from './components/Gamification';
import ProfileMenu from './components/ProfileMenu';
import { supabase } from './lib/supabase';
import SignInScreen from './screens/SignIn';
import SignUpScreen from './screens/SignUp';
import './screens/auth.css';

type AppScreen = Screen | 'admin' | 'public-profile';

function LanguageSwitch() {
  const { language, setLanguage, t } = useI18n();
  const { user, updateProfile } = useAuth();
  const changeLanguage = (next: 'id' | 'en') => {
    setLanguage(next);
    // Keep the saved profile language in sync for the next device/session.
    if (user) void updateProfile({ lang: next }).catch(() => {
      /* Language sync failure is non-fatal; UI already reflects the choice. */
    });
  };
  return (
    <div
      className="language-switch"
      role="group"
      aria-label={t('Bahasa tampilan', 'Display language')}
    >
      <button
        lang="id"
        className={language === 'id' ? 'active' : ''}
        aria-pressed={language === 'id'}
        aria-label="Bahasa Indonesia"
        onClick={() => changeLanguage('id')}
      >
        ID
      </button>
      <button
        lang="en"
        className={language === 'en' ? 'active' : ''}
        aria-pressed={language === 'en'}
        aria-label="English"
        onClick={() => changeLanguage('en')}
      >
        EN
      </button>
    </div>
  );
}

function LabBar({
  direction,
  onChoose,
  onReset,
  darkMode,
  onDarkModeChange,
  onSettings,
  onOpenPublicProfile,
  notify,
}: {
  direction: Direction | null;
  onChoose: (direction: Direction | null) => void;
  onReset: () => void;
  darkMode: boolean;
  onDarkModeChange: (value: boolean) => void;
  onSettings: () => void;
  onOpenPublicProfile: (userId: string) => void;
  notify: (message: Localized) => void;
}) {
  const { t } = useI18n();
  return (
    <header className={direction === null ? 'labbar chooser-labbar' : 'labbar'}>
      <div className="labbar-inner">
        <button
          className="lab-home"
          onClick={() => (direction ? onReset() : onChoose(null))}
          aria-label={direction
            ? t('Kembali ke pemilih arah visual', 'Back to the visual direction chooser')
            : t(
                'Kembali ke pemilih arah visual',
                'Back to the visual direction chooser',
              )}
        >
          {direction ? <Icon name="back" size={16} /> : <Logo compact />}
          <span>
            LazyStudy <span className="lab-home-divider">/</span>{' '}
            <span className="lab-home-caption">
              {t('Lab desain', 'Design lab')}
            </span>
          </span>
        </button>
        <div className="labbar-end">
          <span className="lab-status">
            {t('PRATINJAU INTERAKTIF', 'INTERACTIVE PREVIEW')}
          </span>
          <ProfileMenu
            variant="bar"
            showOnDesktop={direction === null}
            onOpenSettings={onSettings}
            onOpenChooser={onReset}
            onOpenPublicProfile={onOpenPublicProfile}
            notify={notify}
          />
          <button
            className="icon-button"
            aria-label={t('Pengaturan', 'Settings')}
            onClick={onSettings}
          >
            <Icon name="settings" size={17} />
          </button>
          <button
            className="icon-button"
            aria-pressed={darkMode}
            aria-label={darkMode
              ? t('Mode terang', 'Light mode')
              : t('Mode gelap', 'Dark mode')}
            onClick={() => onDarkModeChange(!darkMode)}
          >
            <Icon name={darkMode ? 'sun' : 'moon'} size={17} />
          </button>
          <LanguageSwitch />
        </div>
      </div>
    </header>
  );
}

function Navigation({
  screen,
  onNavigate,
  direction,
  onOpenSettings,
  onOpenChooser,
  onOpenPublicProfile,
  notify,
}: {
  screen: AppScreen;
  onNavigate: (screen: AppScreen) => void;
  direction?: Direction;
  onOpenSettings: () => void;
  onOpenChooser: () => void;
  onOpenPublicProfile: (userId: string) => void;
  notify: (message: Localized) => void;
}) {
  const { t, local } = useI18n();
  const { profile } = useAuth();
  const baseNavigation = navigation.map((item) => item.id === 'community'
    ? { ...item, label: copy('Papan mingguan', 'Weekly board'), shortLabel: copy('Papan', 'Board') } : item);
  const visibleNavigation = profile?.role === 'admin' ? [...baseNavigation, {
    id: 'admin' as const, label: copy('Kelola ruang', 'Admin'), shortLabel: copy('Admin', 'Admin'), icon: 'shield' as const, number: '06',
  }] : baseNavigation;
  return (
    <>
      <aside className="navigation">
        <div className="navigation-brand">
          <Logo />
          <span className="navigation-edition">
            {t('RUANG BELAJAR PRIBADI', 'YOUR PERSONAL STUDY SPACE')}
          </span>
        </div>
        <nav
          className="nav-list"
          aria-label={t('Navigasi utama', 'Main navigation')}
        >
          {visibleNavigation.map((item) => (
            <button
              key={item.id}
              className={`nav-item ${screen === item.id || (screen === 'public-profile' && item.id === 'community') ? 'active' : ''}`}
              aria-current={screen === item.id || (screen === 'public-profile' && item.id === 'community') ? 'page' : undefined}
              onClick={() => onNavigate(item.id)}
            >
              <span className="nav-order">{item.number}</span>
              <Icon name={item.icon} size={20} />
              <span>{local(item.label)}</span>
            </button>
          ))}
        </nav>
        <div className="navigation-bottom">
          {isCheerful(direction) && direction === 'taman' && <GardenNote />}
          <div className="desk-note">
            <Icon name="moon" size={20} />
            <span>
              {t('Satu hal dalam', 'One thing')}
              <br />
              {t('satu waktu.', 'at a time.')}
            </span>
            <div className="desk-note-time">
              20:14 <span>WIB</span>
            </div>
          </div>
          <ProfileMenu
            onOpenSettings={onOpenSettings}
            onOpenChooser={onOpenChooser}
            onOpenPublicProfile={onOpenPublicProfile}
            notify={notify}
          />
        </div>
      </aside>
      <nav
        className={`mobile-navigation ${profile?.role === 'admin' ? 'has-admin-navigation' : ''}`}
        aria-label={t('Navigasi seluler', 'Mobile navigation')}
      >
        {visibleNavigation.map((item) => (
          <button
            key={item.id}
            className={screen === item.id || (screen === 'public-profile' && item.id === 'community') ? 'active' : ''}
            aria-current={screen === item.id || (screen === 'public-profile' && item.id === 'community') ? 'page' : undefined}
            aria-label={local(item.label)}
            onClick={() => onNavigate(item.id)}
          >
            <Icon name={item.icon} size={20} />
            <span>{local(item.shortLabel)}</span>
          </button>
        ))}
      </nav>
    </>
  );
}

function StudyApp() {
  const { t, local } = useI18n();
  const {
    user,
    profile,
    loading: authLoading,
    error: authError,
    refreshProfile,
    updateProfile,
  } = useAuth();
  const [storedDirection, setDirection] = useStoredState<Direction | null>(
    'lazystudy.direction',
    'kertas',
  );
  const [chooserOpen, setChooserOpen] = useState(false);
  const [onboardingDone, setOnboardingDone] = useState(false);
  const [darkMode, setDarkMode] = useStoredState<boolean>(
    'lazystudy.darkMode',
    false,
  );
  // New accounts see the theme chooser exactly once. Returning accounts land on
  // the dashboard, even with a missing/invalid locally saved theme.
  const needsOnboarding =
    profile !== null && !profile.theme_selected_at && !onboardingDone;
  const direction =
    chooserOpen || needsOnboarding
      ? null
      : directions.find((item) => item.id === storedDirection)?.id ?? 'kertas';
  const [screen, setScreen] = useState<AppScreen>('dashboard');
  const [publicProfileUserId, setPublicProfileUserId] = useState<string | null>(null);
  const [studySubject, setStudySubject] = useState<SubjectFilter>('all');
  const [studyTab, setStudyTab] = useState<StudyTab>('flashcards');
  const [localMaterials, setLocalMaterials] = useStoredState<Material[]>(
    'lazystudy.materials',
    [],
  );
  const [savedInsights, setSavedInsights] = useStoredState<SavedInsight[]>(
    'lazystudy.insights',
    [],
  );
  const [cheatSheetSaved, setCheatSheetSaved] = useStoredState(
    'lazystudy.cheatsheet',
    false,
  );
  const [uploadOpen, setUploadOpen] = useState(false);
  const [openedMaterial, setOpenedMaterial] = useState<Material | null>(null);
  const [toast, setToast] = useState<Localized | null>(null);
  const [previewDirection, setPreviewDirection] = useState<Direction | null>(
    null,
  );
  const effectiveDirection = direction ?? 'kertas';
  const effectiveDarkMode = darkMode;
  const mainRef = useRef<HTMLElement>(null);
  const allMaterials = [...localMaterials, ...initialMaterials];

  useEffect(() => {
    const controller = new AbortController();
    // Only a server-verified email can accept a matching, admin-created invite.
    // Client-controlled signup metadata is never used for role assignment.
    void supabase.rpc('accept_invite').abortSignal(controller.signal).then(({ data, error }) => {
      if (!controller.signal.aborted && !error && data) refreshProfile();
    });
    return () => controller.abort();
  }, [user?.id, refreshProfile]);

  useEffect(() => {
    if (screen === 'admin' && !authLoading && profile?.role !== 'admin') setScreen('dashboard');
  }, [screen, authLoading, profile?.role]);

  // The account is the source of truth for the chosen theme across devices.
  // Deliberately do not re-run when the chooser closes: the freshly chosen
  // local theme must not be replaced by the previous profile value while the
  // save is still in flight.
  useLayoutEffect(() => {
    if (!profile?.theme || chooserOpen) return;
    if (!directions.some((item) => item.id === profile.theme)) return;
    setDirection(profile.theme);
  }, [profile?.id, profile?.theme, setDirection]);

  // Dark mode is part of the saved appearance. Only restore it after onboarding,
  // so a new account still begins with this device's local preference until it
  // picks a theme (which saves both values together).
  useLayoutEffect(() => {
    if (!profile?.theme_selected_at) return;
    setDarkMode(profile.dark_mode);
  }, [profile?.id, profile?.dark_mode, profile?.theme_selected_at, setDarkMode]);

  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  useEffect(() => {
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute(
        'content',
        effectiveDarkMode
          ? '#0B0C0E'
          : effectiveDirection === 'malam'
            ? '#F6F3EA'
            : effectiveDirection === 'sinyal'
              ? '#F7F7F4'
              : effectiveDirection === 'taman'
                ? '#FFFDF6'
                : effectiveDirection === 'sorak'
                  ? '#FFF7DF'
                  : effectiveDirection === 'kopi'
                    ? '#FFF6EC'
                    : '#F6F1E7',
      );
  }, [effectiveDirection, effectiveDarkMode]);

  const navigate = (next: AppScreen) => {
    if (next === 'admin' && profile?.role !== 'admin') return;
    setScreen(next);
    window.scrollTo({ top: 0, behavior: 'instant' });
    requestAnimationFrame(() =>
      mainRef.current?.focus({ preventScroll: true }),
    );
  };
  const openPublicProfile = (userId: string) => {
    setPublicProfileUserId(userId);
    navigate('public-profile');
  };
  const openSettings = () => {
    setPreviewDirection(null);
    navigate('settings');
  };
  const resetDirection = () => {
    setDirection(null);
    setChooserOpen(true);
    setPreviewDirection(null);
    navigate('dashboard');
  };
  const persistTheme = (
    theme: Direction,
    dark: boolean,
    completeOnboarding: boolean,
  ) => {
    void updateProfile({
      theme,
      dark_mode: dark,
      ...(completeOnboarding
        ? { theme_selected_at: new Date().toISOString() }
        : {}),
    }).then(({ error }) => {
      if (error) {
        setToast(
          copy(
            'Tema tersimpan di perangkat ini, tetapi belum tersinkron ke akunmu.',
            'The theme is saved on this device but not synced to your account.',
          ),
        );
      }
    }).catch(() => {
      setToast(
        copy(
          'Tema tersimpan di perangkat ini, tetapi belum tersinkron ke akunmu.',
          'The theme is saved on this device but not synced to your account.',
        ),
      );
    });
  };
  const chooseDirection = (next: Direction | null) => {
    setDirection(next);
    setChooserOpen(next === null);
    setPreviewDirection(null);
    if (next) {
      setOnboardingDone(true);
      persistTheme(next, darkMode, !profile?.theme_selected_at);
    }
    navigate('dashboard');
  };
  const changeDarkMode = (next: boolean) => {
    setDarkMode(next);
    const syncFailed = () => setToast(copy(
      'Mode tampilan tersimpan di perangkat ini, tetapi belum tersinkron ke akunmu.',
      'The display mode is saved on this device but not synced to your account.',
    ));
    if (profile) void updateProfile({ dark_mode: next }).then(({ error }) => {
      if (error) syncFailed();
    }).catch(syncFailed);
  };
  const cancelTheme = () => {
    setPreviewDirection(null);
    navigate('dashboard');
  };
  const applyTheme = () => {
    if (!previewDirection) return;
    setDirection(previewDirection);
    setChooserOpen(false);
    setOnboardingDone(true);
    persistTheme(
      previewDirection,
      darkMode,
      !profile?.theme_selected_at,
    );
    navigate('dashboard');
  };
  const startStudy = (
    subject: SubjectFilter = 'all',
    tab: StudyTab = 'flashcards',
  ) => {
    setStudySubject(subject);
    setStudyTab(tab);
    navigate('study');
  };
  const openMaterial = (id: string) =>
    setOpenedMaterial(allMaterials.find((item) => item.id === id) ?? null);

  if (!profile) {
    return (
      <div className="app theme-kertas is-light is-auth">
        <div id="app-content">
          <main className="auth-shell" id="main-content">
            <p className="auth-intro" role={authLoading ? 'status' : 'alert'}>
              {authLoading
                ? t('Menyiapkan ruang belajarmu…', 'Preparing your study space…')
                : authError ?? t('Profilmu belum dapat dimuat.', 'Your profile could not be loaded.')}
            </p>
            {!authLoading && <Button type="button" onClick={refreshProfile}>
              {t('Coba lagi', 'Retry')}
            </Button>}
          </main>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`app theme-${effectiveDirection} ${effectiveDarkMode ? 'is-dark' : 'is-light'} ${direction || screen === 'settings' || screen === 'public-profile' ? 'is-preview' : 'is-chooser'}`}
    >
      <div id="app-content">
        <a className="skip-link" href="#main-content">
          {t('Langsung ke isi', 'Skip to content')}
        </a>
        <LabBar
          direction={direction}
          onChoose={chooseDirection}
          onReset={resetDirection}
          darkMode={effectiveDarkMode}
          onDarkModeChange={changeDarkMode}
          onSettings={openSettings}
          onOpenPublicProfile={openPublicProfile}
          notify={setToast}
        />
        {direction || screen === 'settings' || screen === 'public-profile' ? (
          <div
            className={
              direction ? 'workspace' : 'workspace workspace-onboarding'
            }
          >
            {direction && (
              <Navigation
                screen={screen}
                onNavigate={(next) => next === 'settings' ? openSettings() : navigate(next)}
                direction={effectiveDirection}
                onOpenSettings={openSettings}
                onOpenChooser={resetDirection}
                onOpenPublicProfile={openPublicProfile}
                notify={setToast}
              />
            )}
            <main
              className={`main-content screen-${screen}`}
              id="main-content"
              tabIndex={-1}
              ref={mainRef}
            >
              <div className="page-enter" key={screen}>
                {screen === 'dashboard' && (
                  <Dashboard
                    direction={effectiveDirection}
                    materials={allMaterials}
                    onStartStudy={startStudy}
                    onNotes={() => navigate('notes')}
                    onUpload={() => setUploadOpen(true)}
                    onOpenMaterial={openMaterial}
                  />
                )}
                {screen === 'study' && (
                  <Study
                    direction={effectiveDirection}
                    cheerful={isCheerful(effectiveDirection)}
                    subject={studySubject}
                    onSubjectChange={setStudySubject}
                    tab={studyTab}
                    onTabChange={setStudyTab}
                    onOpenMaterial={openMaterial}
                    notify={setToast}
                  />
                )}
                {screen === 'notes' && (
                  <Notes
                    direction={effectiveDirection}
                    cheerful={isCheerful(effectiveDirection)}
                    savedInsights={savedInsights}
                    onSaveInsight={(insight) =>
                      setSavedInsights((previous) => [...previous, insight])
                    }
                    onRemoveInsight={(key) =>
                      setSavedInsights((previous) =>
                        previous.filter(
                          (item) => `${item.topic}-${item.variant}` !== key,
                        ),
                      )
                    }
                    cheatSheetSaved={cheatSheetSaved}
                    onSaveCheatSheet={() => setCheatSheetSaved(true)}
                    notify={setToast}
                    onStartStudy={() => startStudy('math')}
                  />
                )}
                {screen === 'community' && (
                  <Community
                    direction={effectiveDirection}
                    cheerful={isCheerful(effectiveDirection)}
                    notify={setToast}
                    onOpenAdmin={() => navigate('admin')}
                    onOpenPublicProfile={openPublicProfile}
                  />
                )}
                {screen === 'admin' && <Admin notify={setToast} />}
                {screen === 'public-profile' && publicProfileUserId && <PublicProfile key={publicProfileUserId}
                  userId={publicProfileUserId} onBack={() => navigate('community')} />}
                {screen === 'settings' && (
                  <Settings
                    direction={direction}
                    darkMode={effectiveDarkMode}
                    onDarkModeChange={changeDarkMode}
                    previewDirection={previewDirection}
                    onPreviewTheme={setPreviewDirection}
                    onApplyTheme={applyTheme}
                    onCancelTheme={cancelTheme}
                  />
                )}
              </div>
              <footer className="workspace-footer">
                <span>
                  LazyStudy <span>—</span>{' '}
                  {t('cukup satu hal dulu.', 'one thing is enough for now.')}
                </span>
                <span className="demo-label">
                  <i />
                  {t(
                    'Ruang contoh · 5 Nov 2026',
                    'Sample workspace · 5 Nov 2026',
                  )}
                </span>
              </footer>
            </main>
          </div>
        ) : (
          <Chooser onChoose={chooseDirection} />
        )}
      </div>
      <div id="overlay-root" />
      {uploadOpen && (
        <UploadDialog
          onClose={() => setUploadOpen(false)}
          onAdd={(material) => {
            setLocalMaterials((previous) => [material, ...previous.filter((item) => item.id !== material.id)]);
            setToast(
              copy(
                'Materi berhasil diproses dan ditambahkan ke meja belajarmu.',
                'Material processed and added to your study desk.',
              ),
            );
          }}
          onContinue={(material, destination) => {
            setUploadOpen(false);
            if (destination === 'notes') navigate('notes');
            else startStudy(material.subject);
          }}
        />
      )}
      {openedMaterial && (
        <Dialog
          title={local(openedMaterial.title)}
          eyebrow={t('SUMBER MATERI', 'SOURCE MATERIAL')}
          onClose={() => setOpenedMaterial(null)}
        >
          <div className="material-preview">
            <div className="material-preview-file">
              <Icon name="file" size={28} />
              <div>
                <strong>{openedMaterial.filename}</strong>
                <span>
                  {openedMaterial.pages > 0
                    ? `${openedMaterial.pages} ${t('halaman', 'pages')} · `
                    : ''}
                  {local(
                    subjects.find(
                      (subject) => subject.id === openedMaterial.subject,
                    )!.name,
                  )}
                </span>
              </div>
            </div>
            <h3>{t('Sekilas isi materi', 'Inside this material')}</h3>
            <p>{local(openedMaterial.excerpt)}</p>
            <div className="material-preview-caption">
              {initialMaterials.some((material) => material.id === openedMaterial.id)
                ? t(
                    'Kutipan materi contoh untuk menjelajahi alur belajar.',
                    'A sample material excerpt for exploring the study flow.',
                  )
                : t(
                    'Pratinjau teks yang diekstrak dari berkasmu.',
                    'A preview of the text extracted from your file.',
                  )}
            </div>
            <div className="dialog-actions">
              {openedMaterial.subject === 'math' && (
                <Button
                  onClick={() => {
                    setOpenedMaterial(null);
                    navigate('notes');
                  }}
                >
                  <Icon name="book" size={17} />
                  {t('Buka catatan', 'Open notes')}
                </Button>
              )}
              <Button
                variant="primary"
                onClick={() => {
                  const subject = openedMaterial.subject;
                  setOpenedMaterial(null);
                  startStudy(subject);
                }}
              >
                {t('Latih topik ini', 'Practice this topic')}
                <Icon name="arrow" size={17} />
              </Button>
            </div>
          </div>
        </Dialog>
      )}
      <Toast message={toast} onDismiss={() => setToast(null)} />
      <CelebrationToast userId={user?.id ?? null} xp={profile?.xp ?? null} />
    </div>
  );
}

function AuthScreens() {
  const { t } = useI18n();
  const [screen, setScreen] = useState<'sign-in' | 'sign-up'>('sign-in');
  const [darkMode, setDarkMode] = useStoredState<boolean>(
    'lazystudy.darkMode',
    false,
  );
  const mainRef = useRef<HTMLElement>(null);

  const navigate = (next: 'sign-in' | 'sign-up') => {
    setScreen(next);
    window.scrollTo({ top: 0, behavior: 'instant' });
    requestAnimationFrame(() => mainRef.current?.focus({ preventScroll: true }));
  };

  return (
    <div className={`app theme-kertas ${darkMode ? 'is-dark' : 'is-light'} is-auth`}>
      <div id="app-content">
        <a className="skip-link" href="#main-content">
          {t('Langsung ke isi', 'Skip to content')}
        </a>
        <main className="auth-shell" id="main-content" tabIndex={-1} ref={mainRef}>
          <header className="auth-masthead">
            <Logo />
            <div className="auth-preferences">
              <button
                type="button"
                className="icon-button"
                aria-pressed={darkMode}
                aria-label={darkMode
                  ? t('Mode terang', 'Light mode')
                  : t('Mode gelap', 'Dark mode')}
                onClick={() => setDarkMode(!darkMode)}
              >
                <Icon name={darkMode ? 'sun' : 'moon'} size={17} />
              </button>
              <LanguageSwitch />
            </div>
          </header>
          <p className="auth-intro">
            {t('Ruang untuk belajar, tanpa terburu-buru.', 'Room to learn, at your own pace.')}
          </p>
          {screen === 'sign-in' ? (
            <SignInScreen onSignUp={() => navigate('sign-up')} />
          ) : (
            <SignUpScreen onSignIn={() => navigate('sign-in')} />
          )}
          <footer className="auth-footer">
            <Icon name="shield" size={17} />
            <span>
              {t(
                'Materimu tetap pribadi sampai kamu memilih untuk membagikannya.',
                'Your materials stay private until you choose to share them.',
              )}
            </span>
          </footer>
        </main>
      </div>
    </div>
  );
}

function AuthGate() {
  const { session } = useAuth();
  // Production Supabase Auth > URL Configuration: set Site URL to
  // https://lazystudy.pages.dev/ (or your custom domain) and allow that exact
  // redirect URL plus localhost/approved preview URLs. Auth helpers return to
  // the current origin/path, where the client detects the session automatically.
  // Keep the auth forms mounted during pending actions: loading also tracks requests.
  // A confirmed session opens StudyApp; brand-new profiles are routed to the
  // theme chooser, while returning profiles land on the dashboard.
  return session ? <StudyApp key={session.user.id} /> : <AuthScreens />;
}

export default function App() {
  // main.tsx already mounts App inside I18nProvider.
  return (
    <AuthProvider>
      <AuthGate />
    </AuthProvider>
  );
}
