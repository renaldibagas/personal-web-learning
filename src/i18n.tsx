import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';

export type Language = 'id' | 'en';
export type Localized = { id: string; en: string };
export const copy = (id: string, en: string): Localized => ({ id, en });

// Additive inline pairs shared by the appearance editor and public profile.
export const profileText = {
  appearance: copy('Tampilan profil', 'Profile appearance'),
  preview: copy('Pratinjau profil', 'Profile preview'),
  bio: copy('Tentang kamu', 'About you'),
  bioHelp: copy('Maksimal 280 karakter. Kosongkan untuk menghapus bio.', 'Up to 280 characters. Leave this blank to remove your bio.'),
  bioError: copy('Bio tidak boleh melebihi 280 karakter.', 'Your bio must not exceed 280 characters.'),
  border: copy('Bingkai avatar', 'Avatar border'),
  borderHelp: copy('Bingkai terbuka sesuai XP totalmu. Pilihan ini tidak mengubah XP.', 'Borders unlock with your lifetime XP. This choice does not change your XP.'),
  borderError: copy('Pilih bingkai yang sudah terbuka untukmu.', 'Choose a border you have unlocked.'),
  bannerKind: copy('Jenis sampul', 'Banner type'),
  gradient: copy('Gradasi', 'Gradient'),
  image: copy('Gambar', 'Image'),
  colors: copy('Warna sampul', 'Banner colors'),
  bannerError: copy('Pilih jenis dan warna sampul yang tersedia.', 'Choose an available banner type and color.'),
  imagePath: copy('Lokasi gambar sampul', 'Banner image path'),
  imageHelp: copy('Gunakan lokasi berkas di folder sampul akunmu: ID akun/nama.png (juga .jpg, .jpeg, atau .webp, huruf kecil). URL eksternal tidak diterima. Kosongkan untuk mempertahankan gambar tersimpan; pilih gradasi untuk menghapusnya.',
    'Use a file path in your account’s banners folder: account ID/name.png (also lowercase .jpg, .jpeg, or .webp). External URLs are not accepted. Leave blank to keep the saved image; choose gradient to remove it.'),
  imageError: copy('Gunakan ID akunmu diikuti satu nama berkas .png, .jpg, .jpeg, atau .webp. Gambar hanya dapat disimpan pada jenis sampul gambar.',
    'Use your account ID followed by one .png, .jpg, .jpeg, or .webp filename. An image can only be saved with the image banner type.'),
  imageFallback: copy('Gambar belum tersedia. Gradasi ditampilkan sebagai pengganti.', 'The image is unavailable. A gradient is shown instead.'),
  signIn: copy('Sesi masukmu belum tersedia. Silakan masuk kembali.', 'Your sign-in session is unavailable. Please sign in again.'),
  save: copy('Simpan tampilan', 'Save appearance'),
  saved: copy('Tampilan profil diperbarui.', 'Profile appearance updated.'),
  failed: copy('Tampilan belum dapat disimpan. Periksa koneksimu, lalu coba lagi.', 'Your appearance could not be saved. Check your connection, then try again.'),
  view: copy('Lihat profil publik', 'View public profile'),
  title: copy('Ruang seorang pelajar.', 'A learner’s study space.'),
  intro: copy('Jejak belajar dan catatan yang dibagikan, sesuai ritmenya.', 'A learning journey and shared notes, at their own pace.'),
  hiddenTitle: copy('Ruang ini tetap pribadi.', 'This space stays private.'),
  hidden: copy('Profil ini tidak ditampilkan. Kamu tetap bisa menjelajahi catatan di rak bersama.', 'This profile is not shown. You can still explore notes on the shared shelf.'),
  loading: copy('Memuat profil…', 'Loading profile…'),
  loadError: copy('Profil belum dapat dimuat. Periksa koneksimu, lalu coba lagi.', 'The profile could not be loaded. Check your connection, then try again.'),
  notes: copy('Catatan yang dibagikan', 'Shared notes'),
  ownNotes: copy('Profilmu juga menampilkan catatan yang telah kamu tarik. Catatan itu tidak terlihat oleh pelajar lain.', 'Your own profile also lists notes you have withdrawn. Other learners cannot see those notes.'),
  noNotes: copy('Belum ada catatan untuk ditampilkan di sini.', 'There are no notes to show here yet.'),
  notesError: copy('Catatan belum dapat dimuat. Coba lagi.', 'The notes could not be loaded. Try again.'),
  unavailable: copy('Catatan ini sudah tidak tersedia.', 'This note is no longer available.'),
  back: copy('Kembali ke ruang bersama', 'Back to the community'),
  badges: copy('Lencana yang diraih', 'Earned badges'),
  noBadges: copy('Setiap langkah kecil tetap berarti.', 'Every small step still counts.'),
  mastery: copy('Latihan yang dipahami', 'Understood practice items'),
  ownGhost: copy('Mode senyap aktif. Hanya kamu yang dapat melihat profil ini.', 'Ghost mode is on. Only you can see this profile.'),
} satisfies Record<string, Localized>;

export const profileBorderNames = {
  none: copy('Tanpa bingkai', 'No border'),
  brass: copy('Kuningan', 'Brass'),
  silver: copy('Perak', 'Silver'),
  gold: copy('Emas', 'Gold'),
  emerald: copy('Zamrud', 'Emerald'),
  legend: copy('Legenda', 'Legend'),
} satisfies Record<string, Localized>;

export const profileGradientNames = {
  dawn: copy('Fajar', 'Dawn'),
  forest: copy('Hutan', 'Forest'),
  ocean: copy('Samudra', 'Ocean'),
  dusk: copy('Senja', 'Dusk'),
  aurora: copy('Aurora', 'Aurora'),
  ember: copy('Bara', 'Ember'),
  lilac: copy('Lila', 'Lilac'),
  mono: copy('Monokrom', 'Monochrome'),
} satisfies Record<string, Localized>;

export const profileRankNames = [
  copy('Pemula', 'Beginner'), copy('Penjelajah', 'Explorer'),
  copy('Ahli', 'Expert'), copy('Guru', 'Master'), copy('Legenda', 'Legend'),
];

type I18nValue = {
  language: Language;
  setLanguage: (language: Language) => void;
  t: (id: string, en: string) => string;
  local: (value: Localized) => string;
  number: (value: number) => string;
};

const I18nContext = createContext<I18nValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState<Language>(() => {
    try {
      return localStorage.getItem('lazystudy.language') === 'en' ? 'en' : 'id';
    } catch {
      return 'id';
    }
  });

  useEffect(() => {
    document.documentElement.lang = language;
    document.title =
      language === 'id'
        ? 'LazyStudy — belajar dengan tenang'
        : 'LazyStudy — room to learn';
    try {
      localStorage.setItem('lazystudy.language', language);
    } catch {
      /* Session-only in private storage. */
    }
  }, [language]);

  return (
    <I18nContext.Provider
      value={{
        language,
        setLanguage,
        t: (id, en) => (language === 'id' ? id : en),
        local: (value) => value[language],
        number: (value) =>
          new Intl.NumberFormat(language === 'id' ? 'id-ID' : 'en-GB').format(
            value,
          ),
      }}
    >
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n() {
  const context = useContext(I18nContext);
  if (!context) throw new Error('useI18n must be used inside I18nProvider');
  return context;
}
