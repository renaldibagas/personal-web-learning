import type { ReactNode } from 'react';
import { useI18n } from '../i18n';
import type { StudyMaterial } from '../lib/study-data';
import { Button, CodeBlock, Dialog, Icon, MathBlock } from '../ui';
import '../screens/pipeline.css';

// Render the supported Markdown/KaTeX subset without ever trusting stored HTML.
export function StudyContent({ text, inline = false, className = '' }: {
  text: string;
  inline?: boolean;
  className?: string;
}) {
  const parts: ReactNode[] = [];
  const tokens = /```[^\n`]*\n[\s\S]*?```|\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|\$[^$\n]+?\$|`[^`\n]+`|\*\*[\s\S]+?\*\*/g;
  let end = 0;
  for (const match of text.matchAll(tokens)) {
    const start = match.index ?? 0;
    if (start > end) parts.push(text.slice(end, start));
    const token = match[0];
    const key = `${start}-${token.length}`;
    if (token.startsWith('```')) {
      const newline = token.indexOf('\n');
      const code = token.slice(newline + 1, -3).replace(/\n$/, '');
      parts.push(inline ? <code key={key}>{code}</code>
        : <CodeBlock key={key} code={code} language={token.slice(3, newline).trim() || 'text'} />);
    } else if (token.startsWith('**')) {
      parts.push(<strong key={key}><StudyContent text={token.slice(2, -2)} inline /></strong>);
    } else if (token.startsWith('`')) {
      parts.push(<code key={key}>{token.slice(1, -1)}</code>);
    } else {
      const display = token.startsWith('$$') || token.startsWith('\\[');
      const width = token.startsWith('$') && !display ? 1 : 2;
      parts.push(<MathBlock key={key} formula={token.slice(width, -width).trim()} inline={inline || !display} />);
    }
    end = start + token.length;
  }
  if (end < text.length) parts.push(text.slice(end));
  const Tag = inline ? 'span' : 'div';
  return <Tag className={`pipeline-content ${className}`}>{parts}</Tag>;
}

export function MaterialSource({ material, page, onOpen }: {
  material: StudyMaterial;
  page?: number | null;
  onOpen?: () => void;
}) {
  const { t } = useI18n();
  const content = <>
    <Icon name="file" size={14} />
    <span>{material.filename}</span>
    {page != null && <span className="source-page">{t('hlm.', 'p.')} {page}</span>}
    {onOpen && <Icon name="arrowUp" size={13} />}
  </>;
  return onOpen ? <button className="source-chip" type="button" onClick={onOpen}
    aria-label={`${t('Buka sumber', 'Open source')}: ${material.filename}${page != null ? `, ${t('halaman', 'page')} ${page}` : ''}`}>
    {content}
  </button> : <span className="source-chip">{content}</span>;
}

export function MaterialPreview({ material, onClose, onStudy }: {
  material: StudyMaterial;
  onClose: () => void;
  onStudy?: () => void;
}) {
  const { t } = useI18n();
  return <Dialog title={material.title} eyebrow={t('SUMBER MATERI', 'SOURCE MATERIAL')} onClose={onClose}>
    <div className="material-preview">
      <div className="material-preview-file">
        <Icon name="file" size={28} />
        <div><strong>{material.filename}</strong><span>{material.pages > 0 ? `${material.pages} ${t('halaman', 'pages')}` : t('Tanpa nomor halaman', 'Unpaginated')}</span></div>
      </div>
      <h3>{t('Sekilas isi materi', 'Inside this material')}</h3>
      <StudyContent text={material.excerpt || t('Belum ada kutipan untuk materi ini.', 'No excerpt is available for this material yet.')} />
      <div className="dialog-actions">
        <Button onClick={onClose}>{t('Tutup', 'Close')}</Button>
        {onStudy && <Button variant="primary" onClick={onStudy}>{t('Latih topik ini', 'Practice this topic')}<Icon name="arrow" size={16} /></Button>}
      </div>
    </div>
  </Dialog>;
}

export function DataNotice({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return <div className={`pipeline-notice ${error ? 'pipeline-notice-error' : ''}`} role={error ? 'alert' : 'status'}>
    <Icon name="info" size={18} /><div>{children}</div>
  </div>;
}
