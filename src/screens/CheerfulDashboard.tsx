import { useState } from 'react';
import {
  exams, subjects,
  type CheerfulDirection, type Material, type SubjectFilter, type StudyTab,
} from '../data';
import { useI18n } from '../i18n';
import { Button, Icon, Progress } from '../ui';
import { CafeStillLife, EnergyCheckIn, GardenSprig } from '../cheerful';

type Props = {
  direction: CheerfulDirection;
  materials: Material[];
  onStartStudy: (subject?: SubjectFilter, tab?: StudyTab) => void;
  onNotes: () => void;
  onUpload: () => void;
  onOpenMaterial: (id: string) => void;
};

export default function CheerfulDashboard({
  direction, materials, onStartStudy, onNotes, onUpload, onOpenMaterial,
}: Props) {
  const { t, local, number } = useI18n();
  const [showAll, setShowAll] = useState(false);
  const garden = direction === 'taman';
  const rally = direction === 'sorak';
  const weekdays = t('S S R K J S M', 'M T W T F S S').split(' ');
  const days = t('Senin,Selasa,Rabu,Kamis,Jumat,Sabtu,Minggu', 'Monday,Tuesday,Wednesday,Thursday,Friday,Saturday,Sunday').split(',');

  return (
    <div className="daybook">
      <header className="daybook-heading">
        <div className="daybook-heading-copy">
          <div className="daybook-date"><span className="daybook-date-mark" aria-hidden="true" />{t('KAMIS, 5 NOVEMBER 2026', 'THURSDAY, 5 NOVEMBER 2026')}<span> / 05</span></div>
          <h1>{garden ? t('Selamat tumbuh,', 'Room to grow,') : rally ? t('Ayo, satu langkah lagi.', 'Let’s take one more step.') : t('Duduk dulu,', 'Settle in,')}{!rally && <> <em>Nadia.</em></>}</h1>
          <p>{garden ? t('Tak harus banyak. Yang penting, dirawat.', 'It doesn’t have to be much. Just a little care.') : rally ? t('Hai, Nadia. Usaha kecilmu pantas dapat tempat besar.', 'Hey, Nadia. Your small efforts deserve a little spotlight.') : t('Mejamu sudah siap. Mau belajar apa hari ini?', 'Your table is ready. What would you like to learn today?')}</p>
        </div>
        <Button onClick={onUpload}><Icon name="plus" size={17} />{t('Tambah materi', 'Add material')}</Button>
      </header>

      <div className="daybook-grid">
        <section className="daybook-session" aria-labelledby="daybook-session-title">
          <div className="session-label-row">
            <span className="daybook-label">{garden ? t('SEMAI PEMAHAMAN', 'PLANT AN IDEA') : rally ? t('MULAI DARI SINI', 'START RIGHT HERE') : t('SAJIAN HARI INI', 'TODAY’S SPECIAL')}</span>
            <span className="session-ticket">{garden ? '01 / 05' : rally ? t('BISA, KOK.', 'YOU’VE GOT THIS.') : 'No. 003'}</span>
          </div>
          <div className="session-composition">
            <div className="session-wording">
              <span className="session-subject">{t('MATEMATIKA · KALKULUS II', 'MATHEMATICS · CALCULUS II')}</span>
              <h2 id="daybook-session-title">{garden ? <>{t('Satu kartu.', 'One card.')}<br /><em>{t('Satu akar baru.', 'One new root.')}</em></> : rally ? <>{t('Sedikit usaha.', 'A little effort.')}<br /><em>{t('Makin paham.', 'A little clearer.')}</em></> : <>{t('Aturan rantai,', 'The chain rule,')}<br /><em>{t('pelan-pelan.', 'at your leisure.')}</em></>}</h2>
              <p>{t('3 kartu menunggu untuk diulang. Mulai dari satu, lalu lihat ke mana rasa ingin tahumu membawa.', '3 cards are ready to revisit. Start with one and see where your curiosity takes you.')}</p>
              <div className="session-actions">
                <Button variant="primary" onClick={() => onStartStudy()}>{t('Mulai sesi singkat', 'Start a short session')}<Icon name="arrow" size={18} /></Button>
                <span><Icon name="clock" size={14} />{t('8 menit', '8 minutes')}</span>
              </div>
            </div>
            {garden ? (
              <div className="session-seed-packet" aria-hidden="true"><span>{t('BENIH PENGETAHUAN', 'SEEDS OF KNOWLEDGE')}</span><GardenSprig /><b>03</b><span>{t('ATURAN RANTAI', 'THE CHAIN RULE')}</span></div>
            ) : rally ? (
              <div className="session-big-eight" aria-hidden="true"><span>08</span><small>{t('MENIT UNTUK MENCOBA', 'MINUTES TO GIVE IT A GO')}</small><i className="rally-asterisk" /></div>
            ) : (
              <div className="session-cafe-art"><CafeStillLife /><span>{t('Disajikan sesuai ritmemu.', 'Served at your pace.')}</span></div>
            )}
          </div>
          <div className="session-foot"><span><Icon name="cards" size={15} />{t('5 kartu · tanpa terburu-buru', '5 cards · no need to rush')}</span><button className="text-button" onClick={onNotes}>{t('Baca catatan dulu', 'Read the notes first')}<Icon name="arrowUp" size={14} /></button></div>
        </section>

        <EnergyCheckIn />

        <section className="daybook-rhythm" aria-labelledby="daybook-rhythm-title">
          <div className="rhythm-label-row"><h2 className="daybook-label" id="daybook-rhythm-title">{garden ? t('SUDAH BERAKAR', 'TAKING ROOT') : rally ? t('USAHA ITU TERLIHAT', 'LOOK AT YOU GO') : t('LANGGANAN BELAJAR', 'A REGULAR AT LEARNING')}</h2><Icon name={rally ? 'arrowUp' : 'leaf'} size={20} /></div>
          <div className="daybook-streak"><strong>12</strong><span>{t('hari beruntun', 'day streak')}<small>{t('Jeda juga bagian dari proses.', 'Rest is part of the process.')}</small></span></div>
          <div className="daybook-week">
            {weekdays.map((day, index) => <div key={index} className={index < 4 ? 'is-tended' : ''} aria-label={`${days[index]} — ${index < 4 ? t('selesai', 'complete') : t('belum dijadwalkan', 'unscheduled')}`}><span>{day}</span><i>{index < 4 && <Icon name="check" size={12} />}</i></div>)}
          </div>
          <div className="daybook-xp"><span>{t('Rasa ingin tahu · Level 4', 'Curiosity · Level 4')}</span><strong>{number(840)} <span>/ {number(1000)} XP</span></strong></div>
          <Progress value={84} label={t('Kemajuan XP menuju level 5', 'XP progress towards level 5')} />
          <div className="daybook-earned"><span className="earned-seal"><Icon name="bookmark" size={16} />{t('Teliti', 'Thoughtful')}</span><span>{t('7 sesi, sepenuh perhatian.', '7 sessions, fully present.')}</span></div>
        </section>

        <section className="daybook-subjects" aria-labelledby="daybook-subjects-title">
          <div className="daybook-section-heading"><div><span className="daybook-label">{garden ? t('KEBUN KECILMU', 'YOUR LITTLE GARDEN') : rally ? t('PILIH TANTANGANMU', 'PICK YOUR NEXT THING') : t('DARI DAPUR PENGETAHUAN', 'FROM THE KNOWLEDGE KITCHEN')}</span><h2 id="daybook-subjects-title">{garden ? t('Yang sedang kamu rawat', 'What you’re growing') : rally ? t('Mau mulai dari mana?', 'Where shall we start?') : t('Menu belajar', 'The study menu')}</h2></div><span className="daybook-count">04</span></div>
          <div className="daybook-subject-grid">
            {subjects.map((subject, index) => (
              <button className={`daybook-subject seed-${index + 1}`} key={subject.id} onClick={() => onStartStudy(subject.id)}>
                <span className="daybook-subject-top"><span className="subject-seed-number">0{index + 1}</span><Icon name={subject.icon} size={24} /><Icon name="arrowUp" className="seed-arrow" size={17} /></span>
                <span className="daybook-subject-name"><strong>{local(subject.name)}</strong><span>{local(subject.topic)}</span></span>
                <span className="daybook-subject-meta"><span><b>{subject.cards}</b> {t('kartu', 'cards')}<small> · {subject.notes} {t('catatan', 'notes')}</small></span><span className="daybook-subject-coverage">{subject.coverage}<small>%</small></span></span>
                <Progress value={subject.coverage} label={`${local(subject.name)}: ${t('cakupan materi', 'material coverage')}`} />
              </button>
            ))}
          </div>
          {!garden && !rally && <p className="menu-footnote">{t('Semua disajikan dalam porsi kecil. Boleh tambah nanti.', 'Everything comes in small servings. You can always come back for more.')}</p>}
        </section>

        <section className="daybook-exams" aria-labelledby="daybook-exams-title">
          <div className="daybook-section-heading"><div><span className="daybook-label">{t('DI KALENDER', 'ON THE CALENDAR')}</span><h2 id="daybook-exams-title">{t('Sebentar lagi', 'Coming up')}</h2></div><Icon name="clock" size={20} /></div>
          <div className="daybook-exam-list">
            {exams.map((exam) => (
              <button className="daybook-exam" key={exam.id} onClick={() => exam.subject === 'math' ? onNotes() : onStartStudy(exam.subject)}>
                <span className="daybook-exam-days"><strong>{String(exam.days).padStart(2, '0')}</strong><span>{t('hari lagi', 'days left')}</span></span>
                <span className="daybook-exam-copy"><span>{local(exam.date)}</span><strong>{local(exam.name)}</strong><span>{local(exam.scope)}</span></span>
                <Icon name="arrowUp" size={17} />
                <span className="daybook-exam-coverage">{t('Materi tercakup', 'Material covered')}<b>{exam.coverage}%</b></span>
                <Progress value={exam.coverage} label={`${local(exam.name)}: ${t('cakupan materi', 'material coverage')}`} />
              </button>
            ))}
          </div>
        </section>

        <section className="daybook-materials" aria-labelledby="daybook-materials-title">
          <div className="daybook-section-heading"><div><span className="daybook-label">{t('MASIH HANGAT DI INGATAN', 'FRESH IN YOUR MIND')}</span><h2 id="daybook-materials-title">{t('Terakhir kamu buka', 'Where you left off')}</h2></div><button className="text-button" onClick={() => setShowAll((previous) => !previous)} aria-expanded={showAll}>{showAll ? t('Lebih sedikit', 'Show less') : t('Lihat semua', 'View all')}<Icon name={showAll ? 'back' : 'arrow'} size={14} /></button></div>
          <div className="daybook-material-list">
            {materials.slice(0, showAll ? materials.length : 3).map((material) => (
              <button className="daybook-material" key={material.id} onClick={() => onOpenMaterial(material.id)}>
                <span className="daybook-file-type"><Icon name="file" size={21} /><span>{material.type}</span></span>
                <span className="daybook-file-name"><strong>{local(material.title)}</strong><span>{local(subjects.find((subject) => subject.id === material.subject)!.name)} · {material.pages > 0 ? `${material.pages} ${t('halaman', 'pages')}` : t('Berkas lokal', 'Local file')}</span></span>
                <span className="daybook-file-time">{local(material.opened)}</span><Icon name="arrowUp" size={17} />
              </button>
            ))}
          </div>
        </section>

        <aside className="daybook-fill">
          <span className="daybook-fill-mark"><Icon name="plus" size={20} /></span>
          <div><h2>{t('Sedikit lagi, makin lengkap.', 'A little more rounds it out.')}</h2><p>{t('2 topik integral masih butuh contoh soal. Punya bahannya?', '2 integral topics could use a worked example. Have the material?')}</p></div>
          <button className="text-button" onClick={onUpload}>{t('Lengkapi materi', 'Add material')}<Icon name="arrowUp" size={15} /></button>
        </aside>
      </div>
    </div>
  );
}
