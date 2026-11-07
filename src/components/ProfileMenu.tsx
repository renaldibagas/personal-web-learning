import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import { useAuth } from '../context/AuthContext';
import { copy, profileBorderNames, profileGradientNames, profileText, useI18n, type Localized } from '../i18n';
import { Button, Dialog, Icon } from '../ui';
import { supabase } from '../lib/supabase';
import type { BannerGradient, BannerKind, BorderStyle, Database } from '../../supabase/types';
import './ProfileMenu.css';
import '../community.css';

const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
const AVATAR_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return parts
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase();
}

export function ProfileAvatar({
  url,
  name,
  className = '',
}: {
  url: string | null | undefined;
  name: string;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);
  return (
    <span className={`avatar ${className}`.trim()}>
      {url && !failed ? (
        <img src={url} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      ) : (
        <span>{initialsFor(name)}</span>
      )}
    </span>
  );
}

// Mirrors community.sql's enums and XP unlocks; the RPC remains authoritative.
const borderThresholds: Record<BorderStyle, number> = {
  none: 0, brass: 0, silver: 900, gold: 2500, emerald: 6400, legend: 10000,
};
const borderStyles = Object.keys(profileBorderNames) as BorderStyle[];
const bannerGradients = Object.keys(profileGradientNames) as BannerGradient[];
const bannerKinds: BannerKind[] = ['gradient', 'image'];
type AppearanceResult = Database['public']['Functions']['update_profile_appearance']['Returns'][number];

// PostgreSQL btrim(text) removes ASCII spaces, not all JavaScript whitespace.
function trimBio(value: string): string {
  let start = 0;
  let end = value.length;
  while (value[start] === ' ') start += 1;
  while (end > start && value[end - 1] === ' ') end -= 1;
  return value.slice(start, end);
}

export function profileBannerUrl(userId: string, path: string | null | undefined): string | null {
  if (!path || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(userId)) return null;
  const match = new RegExp(`^${userId}/[^/]+\\.(png|jpe?g|webp)$`).exec(path);
  // JS `$` can match before a final newline; SQL's anchor is absolute here.
  if (match?.[0] !== path) return null;
  // SQL stores "id/file.png"; the bucket policies require both id folders.
  return supabase.storage.from('banners').getPublicUrl(`${userId}/${path}`).data.publicUrl;
}

export function ProfileBanner({ userId, kind, gradient, imagePath }: {
  userId: string;
  kind?: BannerKind;
  gradient?: BannerGradient;
  imagePath?: string | null;
}) {
  const { local } = useI18n();
  const url = kind === 'image' ? profileBannerUrl(userId, imagePath) : null;
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);
  const color = gradient && bannerGradients.includes(gradient) ? gradient : 'dawn';
  return <div className={`profile-banner profile-gradient-${color}`}>
    {url && !failed && <img src={url} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)} />}
    {kind === 'image' && (!url || failed) && <span className="profile-banner-fallback">{local(profileText.imageFallback)}</span>}
  </div>;
}

function AppearanceEditor({ onClose, notify }: {
  onClose: () => void;
  notify?: (message: Localized) => void;
}) {
  const { user, profile, refreshProfile } = useAuth();
  const { t, local, number } = useI18n();
  const id = useId();
  const [bio, setBio] = useState(profile?.bio ?? '');
  const [border, setBorder] = useState<BorderStyle>(profile?.border_style ?? 'none');
  const [kind, setKind] = useState<BannerKind>(profile?.banner_kind ?? 'gradient');
  const [gradient, setGradient] = useState<BannerGradient>(profile?.banner_gradient ?? 'dawn');
  const [imagePath, setImagePath] = useState(profile?.banner_image_url ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Localized | null>(null);
  const [invalidField, setInvalidField] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const userId = user?.id ?? '';
  const name = profile?.display_name?.trim() || t('Teman belajar', 'Study friend');
  const bioLength = Array.from(trimBio(bio)).length;

  useEffect(() => () => { request.current?.abort(); request.current = null; }, [userId]);
  useEffect(() => {
    if (invalidField && !busy) document.getElementById(`${id}-${invalidField}`)?.focus();
  }, [id, invalidField, busy]);

  const invalid = (field: string, message: Localized) => {
    setInvalidField(field);
    setError(message);
    document.getElementById(`${id}-${field}`)?.focus();
  };
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (request.current) return;
    setError(null);
    setInvalidField(null);
    if (!userId || !profile) { setError(profileText.signIn); return; }
    if (bioLength > 280) { invalid('bio', profileText.bioError); return; }
    if (!borderStyles.includes(border) || profile.xp < borderThresholds[border]) {
      invalid('border', profileText.borderError); return;
    }
    if (!bannerKinds.includes(kind) || !bannerGradients.includes(gradient)) {
      invalid('kind', profileText.bannerError); return;
    }
    if (kind === 'image' && imagePath && !profileBannerUrl(userId, imagePath)) {
      invalid('image', profileText.imageError); return;
    }
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    try {
      // SQL declares no argument defaults. Send all five named parameters.
      // NULL preserves bio/image; '' clears bio, gradient clears saved image.
      const { data, error: failure } = await supabase.rpc('update_profile_appearance', {
        p_bio: trimBio(bio), p_border_style: border, p_banner_kind: kind,
        p_banner_gradient: gradient, p_banner_image_url: kind === 'image' && imagePath ? imagePath : null,
      }).abortSignal(controller.signal).single<AppearanceResult>();
      if (failure || !data) throw failure ?? new Error('appearance_not_saved');
      if (controller.signal.aborted) return;
      refreshProfile();
      notify?.(profileText.saved);
      onClose();
    } catch (cause: unknown) {
      if (controller.signal.aborted) return;
      const code = cause && typeof cause === 'object' && 'message' in cause ? cause.message : '';
      if (code === 'invalid_bio') invalid('bio', profileText.bioError);
      else if (code === 'border_locked' || code === 'invalid_border_style') invalid('border', profileText.borderError);
      else if (code === 'invalid_banner_image') invalid('image', profileText.imageError);
      else if (code === 'invalid_banner_kind' || code === 'invalid_banner_gradient') invalid('kind', profileText.bannerError);
      else setError(code === 'sign_in_required' ? profileText.signIn : profileText.failed);
    } finally {
      if (request.current === controller) {
        request.current = null;
        if (!controller.signal.aborted) setBusy(false);
      }
    }
  };

  return <Dialog title={local(profileText.appearance)} onClose={() => { if (!busy) onClose(); }}>
    <form className="profile-appearance-editor" onSubmit={(event) => void save(event)} noValidate>
      <section className="profile-appearance-preview" aria-label={local(profileText.preview)}>
        <ProfileBanner userId={userId} kind={kind} gradient={gradient} imagePath={imagePath || profile?.banner_image_url} />
        <div className="profile-appearance-identity"><ProfileAvatar url={profile?.avatar_url} name={name}
          className={`avatar-large profile-border-${borderStyles.includes(border) ? border : 'none'}`} />
          <div><strong>{name}</strong><p>{trimBio(bio) || t('Satu hal dalam satu waktu.', 'One thing at a time.')}</p></div></div>
      </section>
      <fieldset disabled={busy}>
        <label className="community-field" htmlFor={`${id}-bio`}><span>{local(profileText.bio)}</span>
          <textarea id={`${id}-bio`} rows={3} value={bio} aria-invalid={invalidField === 'bio' || bioLength > 280}
            aria-describedby={`${id}-bio-help ${id}-bio-count${invalidField === 'bio' ? ` ${id}-error` : ''}`}
            onChange={(event) => { setBio(event.target.value); setError(null); setInvalidField(null); }} />
          <span className="community-char-count" id={`${id}-bio-count`}>{number(bioLength)} / {number(280)}</span>
          <span className="community-help" id={`${id}-bio-help`}>{local(profileText.bioHelp)}</span></label>
        <label className="community-field" htmlFor={`${id}-border`}><span>{local(profileText.border)}</span>
          <select id={`${id}-border`} value={border} aria-invalid={invalidField === 'border'}
            aria-describedby={`${id}-border-help${invalidField === 'border' ? ` ${id}-error` : ''}`}
            onChange={(event) => { setBorder(event.target.value as BorderStyle); setError(null); setInvalidField(null); }}>
            {borderStyles.map((style) => <option key={style} value={style} disabled={(profile?.xp ?? 0) < borderThresholds[style]}>
              {local(profileBorderNames[style])}{borderThresholds[style] > 0 ? ` · ${number(borderThresholds[style])} XP` : ''}
              {(profile?.xp ?? 0) < borderThresholds[style] ? ` · ${t('Terkunci', 'Locked')}` : ''}
            </option>)}
          </select><span className="community-help" id={`${id}-border-help`}>{local(profileText.borderHelp)}</span></label>
        <label className="community-field" htmlFor={`${id}-kind`}><span>{local(profileText.bannerKind)}</span>
          <select id={`${id}-kind`} value={kind} aria-invalid={invalidField === 'kind'}
            aria-describedby={invalidField === 'kind' ? `${id}-error` : undefined}
            onChange={(event) => { setKind(event.target.value as BannerKind); setError(null); setInvalidField(null); }}>
            <option value="gradient">{local(profileText.gradient)}</option><option value="image">{local(profileText.image)}</option>
          </select></label>
        <fieldset className="profile-gradient-choices"><legend>{local(profileText.colors)}</legend>
          {bannerGradients.map((color) => <label key={color} className="profile-gradient-choice">
            <input type="radio" name={`${id}-gradient`} value={color} checked={gradient === color} onChange={() => setGradient(color)} />
            <span className={`profile-gradient-swatch profile-gradient-${color}`} aria-hidden="true" />
            <span>{local(profileGradientNames[color])}</span>
          </label>)}
        </fieldset>
        {kind === 'image' && <label className="community-field" htmlFor={`${id}-image`}><span>{local(profileText.imagePath)}</span>
          <input id={`${id}-image`} value={imagePath} autoComplete="off" spellCheck={false} placeholder={`${userId}/banner.webp`}
            aria-invalid={invalidField === 'image'} aria-describedby={`${id}-image-help${invalidField === 'image' ? ` ${id}-error` : ''}`}
            onChange={(event) => { setImagePath(event.target.value); setError(null); setInvalidField(null); }} />
          <span className="community-help" id={`${id}-image-help`}>{local(profileText.imageHelp)}</span></label>}
      </fieldset>
      {error && <p className="profile-editor-error" id={`${id}-error`} role="alert">{local(error)}</p>}
      {busy && <p className="community-help" role="status">{t('Menyimpan…', 'Saving…')}</p>}
      <div className="dialog-actions"><Button type="button" disabled={busy} onClick={onClose}>{t('Batalkan', 'Cancel')}</Button>
        <Button type="submit" variant="primary" disabled={busy || !profile}>{local(profileText.save)}</Button></div>
    </form>
  </Dialog>;
}

function storagePathFromPublicUrl(url: string): string | null {
  const marker = '/storage/v1/object/public/avatars/';
  const index = url.indexOf(marker);
  if (index === -1) return null;
  const path = url.slice(index + marker.length).split('?')[0];
  return path ? decodeURIComponent(path) : null;
}

function ProfileEditor({
  onClose,
  notify,
}: {
  onClose: () => void;
  notify?: (message: Localized) => void;
}) {
  const { user, profile, updateProfile } = useAuth();
  const { t } = useI18n();
  const id = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const fallbackName =
    profile?.display_name?.trim() ||
    (typeof user?.user_metadata.full_name === 'string'
      ? user.user_metadata.full_name.trim()
      : '') ||
    user?.email?.split('@')[0] ||
    '';
  const [name, setName] = useState(fallbackName);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameError = name.trim().length === 0 || name.trim().length > 60;

  useEffect(() => {
    if (!file) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const chooseFile = (event: ChangeEvent<HTMLInputElement>) => {
    const next = event.target.files?.[0] ?? null;
    event.target.value = '';
    if (!next) return;
    setError(null);
    if (!AVATAR_TYPES.has(next.type)) {
      setError(
        t(
          'Pilih gambar JPG, PNG, WebP, atau GIF.',
          'Choose a JPG, PNG, WebP, or GIF image.',
        ),
      );
      return;
    }
    if (next.size > MAX_AVATAR_BYTES) {
      setError(
        t('Ukuran gambar maksimal 2 MB.', 'The image must be 2 MB or smaller.'),
      );
      return;
    }
    setFile(next);
  };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || nameError) return;
    if (!user) {
      setError(t('Sesi masuk sudah berakhir.', 'Your session has ended.'));
      return;
    }
    setBusy(true);
    setError(null);
    let uploadedPath: string | null = null;
    try {
      let avatarUrl = profile?.avatar_url ?? null;
      if (file) {
        const extension =
          file.name.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') ||
          'jpg';
        uploadedPath = `${user.id}/avatar-${Date.now()}.${extension}`;
        const upload = await supabase.storage
          .from('avatars')
          .upload(uploadedPath, file, {
            cacheControl: '3600',
            contentType: file.type,
            upsert: false,
          });
        if (upload.error) throw upload.error;
        avatarUrl = supabase.storage
          .from('avatars')
          .getPublicUrl(uploadedPath).data.publicUrl;
      }

      const result = await updateProfile({
        display_name: name.trim(),
        avatar_url: avatarUrl,
      });
      if (result.error) throw result.error;

      if (profile?.avatar_url && avatarUrl !== profile.avatar_url) {
        const previousPath = storagePathFromPublicUrl(profile.avatar_url);
        if (previousPath && previousPath.startsWith(`${user.id}/`)) {
          void supabase.storage.from('avatars').remove([previousPath]);
        }
      }

      notify?.(copy('Profil diperbarui.', 'Profile updated.'));
      onClose();
    } catch {
      if (uploadedPath) {
        void supabase.storage.from('avatars').remove([uploadedPath]);
      }
      setError(
        t(
          'Profil belum dapat disimpan. Coba lagi.',
          'Your profile could not be saved. Try again.',
        ),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={t('Profilmu', 'Your profile')}
      eyebrow={t('PENGATURAN AKUN', 'ACCOUNT SETTINGS')}
      onClose={onClose}
    >
      <form className="profile-editor" onSubmit={save}>
        <div className="profile-editor-avatar">
          <ProfileAvatar
            url={preview ?? profile?.avatar_url}
            name={name.trim() || fallbackName || '?'}
            className="avatar-large"
          />
          <div>
            <strong>{t('Foto profil', 'Profile photo')}</strong>
            <p>
              {t(
                'JPG, PNG, WebP, atau GIF. Maksimal 2 MB.',
                'JPG, PNG, WebP, or GIF. Maximum 2 MB.',
              )}
            </p>
            <div className="profile-editor-photo-actions">
              <Button
                type="button"
                variant="ghost"
                onClick={() => fileRef.current?.click()}
                disabled={busy}
              >
                <Icon name="image" size={16} />
                {t('Pilih gambar', 'Choose image')}
              </Button>
              {file && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => setFile(null)}
                  disabled={busy}
                >
                  {t('Batalkan', 'Cancel')}
                </button>
              )}
            </div>
            <input
              ref={fileRef}
              className="sr-only"
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              onChange={chooseFile}
              tabIndex={-1}
            />
          </div>
        </div>

        <label className="profile-editor-field" htmlFor={`${id}-name`}>
          {t('Nama tampilan', 'Display name')}
          <input
            id={`${id}-name`}
            name="display_name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={60}
            autoComplete="name"
            placeholder={t('Nama yang kamu pakai', 'The name you use')}
            disabled={busy}
            aria-invalid={nameError}
          />
        </label>
        <div className="profile-editor-meta">
          <span>
            {t('Email', 'Email')}: <strong>{user?.email ?? '—'}</strong>
          </span>
          <span>
            {t('Peran', 'Role')}:{' '}
            <strong>
              {profile?.role === 'admin'
                ? 'Admin'
                : profile?.role === 'generator'
                  ? 'Generator'
                  : t('Anggota', 'Member')}
            </strong>
          </span>
        </div>

        {error && (
          <p className="profile-editor-error" role="alert">
            {error}
          </p>
        )}

        <div className="dialog-actions">
          <Button type="button" onClick={onClose} disabled={busy}>
            {t('Batal', 'Cancel')}
          </Button>
          <Button
            type="submit"
            variant="primary"
            disabled={busy || nameError}
          >
            {busy ? t('Menyimpan…', 'Saving…') : t('Simpan profil', 'Save profile')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export default function ProfileMenu({
  variant = 'nav',
  showOnDesktop = false,
  onOpenSettings,
  onOpenChooser,
  onOpenPublicProfile,
  notify,
}: {
  variant?: 'nav' | 'bar';
  showOnDesktop?: boolean;
  onOpenSettings?: () => void;
  onOpenChooser?: () => void;
  onOpenPublicProfile?: (userId: string) => void;
  notify?: (message: Localized) => void;
}) {
  const { user, profile, signOut } = useAuth();
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const displayName =
    profile?.display_name?.trim() ||
    (typeof user?.user_metadata.full_name === 'string' &&
    user.user_metadata.full_name.trim()
      ? user.user_metadata.full_name.trim()
      : '') ||
    user?.email?.split('@')[0] ||
    t('Teman belajar', 'Study friend');
  const roleLabel =
    profile?.role === 'admin'
      ? 'Admin'
      : profile?.role === 'generator'
        ? 'Generator'
        : t('Anggota', 'Member');

  useEffect(() => {
    if (!open) return;
    const pointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const keyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', pointerDown);
    document.addEventListener('keydown', keyDown);
    return () => {
      document.removeEventListener('pointerdown', pointerDown);
      document.removeEventListener('keydown', keyDown);
    };
  }, [open]);

  const openEditor = () => {
    setOpen(false);
    setEditing(true);
  };
  const openChooser = () => {
    setOpen(false);
    onOpenChooser?.();
  };
  const openSettings = () => {
    setOpen(false);
    onOpenSettings?.();
  };
  const logout = () => {
    setOpen(false);
    const failed = () => notify?.(copy(
      'Keluar belum berhasil. Periksa koneksimu, lalu coba lagi.',
      'Logout was unsuccessful. Check your connection, then try again.',
    ));
    void signOut().then(({ error }) => {
      if (error) failed();
    }).catch(failed);
  };

  const trigger =
    variant === 'nav' ? (
      <button
        type="button"
        className="profile profile-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('Buka menu profil', 'Open profile menu')}
        onClick={() => setOpen((value) => !value)}
      >
        <ProfileAvatar url={profile?.avatar_url} name={displayName} />
        <div className="profile-copy">
          <strong>{displayName}</strong>
          <span>{roleLabel}</span>
        </div>
        <span className="profile-dot" aria-hidden="true" />
      </button>
    ) : (
      <button
        type="button"
        className={`profile-bar-trigger ${showOnDesktop ? 'is-desktop' : ''}`.trim()}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('Buka menu profil', 'Open profile menu')}
        onClick={() => setOpen((value) => !value)}
      >
        <ProfileAvatar url={profile?.avatar_url} name={displayName} />
      </button>
    );

  return (
    <>
      <div
        className={`profile-menu-root ${variant === 'bar' ? 'profile-menu-root-bar' : ''}`.trim()}
        ref={rootRef}
      >
        {trigger}
        {open && (
          <div
            className="profile-menu"
            role="menu"
            aria-label={t('Menu profil', 'Profile menu')}
          >
            <div className="profile-menu-head">
              <ProfileAvatar url={profile?.avatar_url} name={displayName} />
              <div>
                <strong>{displayName}</strong>
                <span>{user?.email ?? roleLabel}</span>
              </div>
            </div>
            <div className="profile-menu-rule" />
            <button type="button" role="menuitem" onClick={openEditor}>
              <Icon name="user" size={17} />
              <span>{t('Ubah profil', 'Edit profile')}</span>
            </button>
            <button type="button" role="menuitem" disabled={!profile} onClick={() => { setOpen(false); setAppearanceOpen(true); }}>
              <Icon name="image" size={17} /><span>{t('Tampilan profil', 'Profile appearance')}</span>
            </button>
            {user && onOpenPublicProfile && <button type="button" role="menuitem" onClick={() => { setOpen(false); onOpenPublicProfile(user.id); }}>
              <Icon name="people" size={17} /><span>{t('Lihat profil publik', 'View public profile')}</span>
            </button>}
            <button type="button" role="menuitem" onClick={openChooser}>
              <Icon name="palette" size={17} />
              <span>{t('Ganti tema', 'Change theme')}</span>
            </button>
            <button type="button" role="menuitem" onClick={openSettings}>
              <Icon name="settings" size={17} />
              <span>{t('Pengaturan', 'Settings')}</span>
            </button>
            <div className="profile-menu-rule" />
            <button
              type="button"
              role="menuitem"
              className="profile-menu-logout"
              onClick={logout}
            >
              <Icon name="logout" size={17} />
              <span>{t('Keluar', 'Log out')}</span>
            </button>
          </div>
        )}
      </div>
      {editing && (
        <ProfileEditor onClose={() => setEditing(false)} notify={notify} />
      )}
      {appearanceOpen && <AppearanceEditor key={user?.id} onClose={() => setAppearanceOpen(false)} notify={notify} />}
    </>
  );
}
