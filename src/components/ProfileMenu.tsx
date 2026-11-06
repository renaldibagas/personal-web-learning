import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import { useAuth } from '../context/AuthContext';
import { copy, useI18n, type Localized } from '../i18n';
import { Button, Dialog, Icon } from '../ui';
import { supabase } from '../lib/supabase';
import './ProfileMenu.css';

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

function Avatar({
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
        <img src={url} alt="" onError={() => setFailed(true)} />
      ) : (
        <span>{initialsFor(name)}</span>
      )}
    </span>
  );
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
          <Avatar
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
  notify,
}: {
  variant?: 'nav' | 'bar';
  showOnDesktop?: boolean;
  onOpenSettings?: () => void;
  onOpenChooser?: () => void;
  notify?: (message: Localized) => void;
}) {
  const { user, profile, signOut } = useAuth();
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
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
    void signOut();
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
        <Avatar url={profile?.avatar_url} name={displayName} />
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
        <Avatar url={profile?.avatar_url} name={displayName} />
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
              <Avatar url={profile?.avatar_url} name={displayName} />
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
    </>
  );
}
