import { useId, useState, type FormEvent } from 'react';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n';
import { Button, Icon } from '../ui';

export default function SignUpScreen({ onSignIn }: { onSignIn: () => void }) {
  const { language, setLanguage, t } = useI18n();
  const { signUp, loading, error } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [confirmationEmail, setConfirmationEmail] = useState<string | null>(null);
  const [unexpectedFailure, setUnexpectedFailure] = useState(false);
  const id = useId();
  const busy = loading || pending;
  const errorMessage = error ?? (unexpectedFailure
    ? t('Akun belum dapat dibuat. Periksa koneksimu, lalu coba lagi.', 'Your account could not be created. Check your connection, then try again.')
    : null);

  const register = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const address = email.trim();
    setPending(true);
    setUnexpectedFailure(false);
    try {
      // The only public signup role is member, regardless of any form manipulation.
      // AuthProvider forwards the selected i18n language through the existing helper.
      const { data, error: requestError } = await signUp(address, password, 'member');
      if (!requestError) {
        setPassword('');
        if (!data.session) setConfirmationEmail(address);
      }
    } catch {
      setUnexpectedFailure(true);
    } finally {
      setPending(false);
    }
  };

  return (
    <section className="auth-card" aria-labelledby={`${id}-title`}>
      <header className="auth-card-heading">
        <span className="eyebrow">{t('DAFTAR', 'SIGN UP')}</span>
        <h1 className="auth-title" id={`${id}-title`}>
          {t('Buat ruang belajarmu.', 'Make room for learning.')}
        </h1>
        <p className="auth-description">
          {t('Mulai dengan satu langkah kecil. Buat akun untuk menyimpan materi dan kemajuanmu.', 'Start with one small step. Create an account for your materials and progress.')}
        </p>
      </header>

      {errorMessage && (
        <div className="auth-message auth-error" role="alert" id={`${id}-error`}>
          <Icon name="info" size={18} />
          <p>{errorMessage}</p>
        </div>
      )}
      {loading && !pending && (
        <p className="auth-hint" role="status">
          {t('Menyiapkan sesi masuk…', 'Preparing your sign-in session…')}
        </p>
      )}

      {confirmationEmail ? (
        <div className="auth-message auth-success" role="status">
          <Icon name="check" size={18} />
          <div>
            <p>{t('Periksa emailmu di', 'Check your email at')} <strong>{confirmationEmail}</strong>.</p>
            <p>{t('Buka tautan konfirmasi untuk menyelesaikan pendaftaran, lalu masuk ke ruang belajarmu.', 'Open the confirmation link to finish signing up, then sign in to your study space.')}</p>
          </div>
        </div>
      ) : (
        <form className="auth-form" onSubmit={register} aria-busy={busy}>
          <label className="auth-field" htmlFor={`${id}-email`}>
            {t('Email', 'Email')}
            <input
              id={`${id}-email`}
              name="email"
              type="email"
              autoComplete="email"
              inputMode="email"
              placeholder={t('nama@kampus.ac.id', 'you@university.edu')}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
              disabled={busy}
              aria-describedby={errorMessage ? `${id}-error` : undefined}
            />
          </label>
          <label className="auth-field" htmlFor={`${id}-password`}>
            {t('Kata sandi', 'Password')}
            <input
              id={`${id}-password`}
              name="password"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              minLength={8}
              required
              disabled={busy}
              aria-describedby={`${id}-password-hint`}
            />
          </label>
          <p className="auth-hint" id={`${id}-password-hint`}>
            {t('Gunakan minimal 8 karakter untuk kata sandimu.', 'Use at least 8 characters for your password.')}
          </p>
          <div className="auth-inline-fields">
            <label className="auth-field" htmlFor={`${id}-role`}>
              {t('Peran', 'Role')}
              <select id={`${id}-role`} name="role" defaultValue="member" disabled aria-describedby={`${id}-role-hint`}>
                <option value="member">{t('Anggota', 'Member')}</option>
              </select>
            </label>
            <label className="auth-field" htmlFor={`${id}-language`}>
              {t('Bahasa', 'Language')}
              <select
                id={`${id}-language`}
                name="language"
                value={language}
                onChange={(event) => {
                  const next = event.target.value;
                  if (next === 'id' || next === 'en') setLanguage(next);
                }}
                disabled={busy}
              >
                <option value="id">Bahasa Indonesia</option>
                <option value="en">English</option>
              </select>
            </label>
          </div>
          <p className="auth-hint" id={`${id}-role-hint`}>
            {t('Semua akun baru dimulai sebagai anggota. Peran admin dan generator hanya ditetapkan oleh pengelola.', 'All new accounts start as members. Admin and generator roles are assigned only by the administrator.')}
          </p>
          <Button type="submit" variant="primary" disabled={busy}>
            {pending ? t('Membuat akun…', 'Creating your account…') : t('Daftar', 'Sign up')}
            <Icon name="arrow" size={17} />
          </Button>
        </form>
      )}
      <p className="auth-switch">
        {t('Sudah punya akun?', 'Already have an account?')}{' '}
        <button type="button" className="auth-link" onClick={onSignIn} disabled={busy}>
          {t('Masuk', 'Sign in')}
        </button>
      </p>
    </section>
  );
}
