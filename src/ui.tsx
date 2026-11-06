import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from 'react';
import katex from 'katex';
import { createPortal } from 'react-dom';
import { materials, type Source } from './data';
import { useI18n, type Localized } from './i18n';

export type IconName =
  | 'arrow'
  | 'arrowUp'
  | 'back'
  | 'home'
  | 'cards'
  | 'book'
  | 'people'
  | 'plus'
  | 'close'
  | 'check'
  | 'chevron'
  | 'clock'
  | 'leaf'
  | 'file'
  | 'math'
  | 'code'
  | 'shield'
  | 'web'
  | 'info'
  | 'flip'
  | 'bookmark'
  | 'ghost'
  | 'settings'
  | 'upload'
  | 'question'
  | 'link'
  | 'trash'
  | 'sun'
  | 'moon'
  | 'user'
  | 'logout'
  | 'palette'
  | 'image';
const paths: Record<IconName, ReactNode> = {
  arrow: (
    <>
      <path d="M4 12h15m-6-6 6 6-6 6" />
    </>
  ),
  arrowUp: (
    <>
      <path d="M6 18 18 6M6 6h12v12" />
    </>
  ),
  back: (
    <>
      <path d="M20 12H5m6-6-6 6 6 6" />
    </>
  ),
  home: (
    <>
      <path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z" />
    </>
  ),
  cards: (
    <>
      <rect x="7" y="5" width="13" height="16" rx="2" />
      <path d="M4 17H3V2h13v1M11 10h5m-5 4h3" />
    </>
  ),
  book: (
    <>
      <path d="M12 5c-3-2-6-2-9-1v15c3-1 6-1 9 1 3-2 6-2 9-1V4c-3-1-6-1-9 1Zm0 0v15" />
    </>
  ),
  people: (
    <>
      <circle cx="9" cy="7" r="3" />
      <path d="M3 21v-3a6 6 0 0 1 12 0v3m2-17a3 3 0 0 1 0 6m2 11v-3a5 5 0 0 0-3-4" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  close: <path d="m6 6 12 12M6 18 18 6" />,
  check: <path d="m5 12 4 4L19 6" />,
  chevron: <path d="m8 5 7 7-7 7" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  leaf: (
    <>
      <path d="M20 3C10 2 3 7 5 14s14 7 15-11ZM4 21 15 10m-6 6v-5m0 5h5" />
    </>
  ),
  file: (
    <>
      <path d="M14 3H5v18h14V8Zm0 0v5h5M8 12h8m-8 4h5" />
    </>
  ),
  math: (
    <>
      <path d="M18 4H6l7 8-7 8h12" />
    </>
  ),
  code: (
    <>
      <path d="m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16" />
    </>
  ),
  shield: (
    <>
      <path d="m12 2 8 4v6c0 5-8 10-8 10S4 17 4 12V6Zm-4 10 3 3 5-6" />
    </>
  ),
  web: (
    <>
      <rect x="2" y="3" width="20" height="18" rx="2" />
      <path d="M2 8h20M8 8v13M5 5.5h.01m3 0h.01m3 0h.01" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v6m0-10h.01" />
    </>
  ),
  flip: (
    <>
      <path d="M20 8a8 8 0 0 0-14-3L3 8m0-5v5h5m-4 8a8 8 0 0 0 14 3l3-3m0 5v-5h-5" />
    </>
  ),
  bookmark: <path d="M6 3h12v18l-6-4-6 4Z" />,
  ghost: (
    <>
      <path d="M5 20V9a7 7 0 0 1 14 0v11l-3-2-4 3-4-3Zm4-11h.01M15 9h.01" />
      <path d="M9 13c2 1 4 1 6 0" />
    </>
  ),
  settings: (
    <>
      <path d="M4 7h16M4 17h16" />
      <circle cx="9" cy="7" r="3" />
      <circle cx="16" cy="17" r="3" />
    </>
  ),
  upload: (
    <>
      <path d="M12 16V3m-5 5 5-5 5 5M4 16v5h16v-5" />
    </>
  ),
  question: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9 9a3 3 0 1 1 4 3c-1 .4-1 1-1 2m0 3h.01" />
    </>
  ),
  link: (
    <>
      <path d="m10 14 4-4m-7 3-2 2a3 3 0 0 0 4 4l3-3m0-8 3-3a3 3 0 0 1 4 4l-2 2" />
    </>
  ),
  trash: (
    <>
      <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1" />
    </>
  ),
  moon: <path d="M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11Z" />,
  user: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </>
  ),
  logout: (
    <>
      <path d="M9 4H5v16h4M16 8l4 4-4 4m4-4H9" />
    </>
  ),
  palette: (
    <>
      <path d="M12 3a9 9 0 1 0 0 18h1.5a2 2 0 0 0 0-4H13a2 2 0 0 1 0-4h4.5A3.5 3.5 0 0 0 21 9.5 8.5 8.5 0 0 0 12 3Z" />
      <circle cx="7.5" cy="10" r="1" />
      <circle cx="10" cy="6.5" r="1" />
      <circle cx="15" cy="6.5" r="1" />
    </>
  ),
  image: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <circle cx="9" cy="9" r="2" />
      <path d="m21 15-4.5-4.5L7 20" />
    </>
  ),
};

export function Icon({
  name,
  size = 20,
  className = '',
}: {
  name: IconName;
  size?: number;
  className?: string;
}) {
  return (
    <svg
      className={`icon ${className}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <span className="logo">
      <svg
        className="logo-mark"
        width="30"
        height="30"
        viewBox="0 0 32 32"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M5 5v19h10V13C15 7 10 5 5 5Zm22 0v19H17V13c0-6 5-8 10-8Z"
          stroke="currentColor"
          strokeWidth="1.6"
        />
        <path
          d="M11 28h10M9 10c2 1 3 2 3 4m11-4c-2 1-3 2-3 4"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
      </svg>
      {!compact && (
        <span className="logo-word">
          LazyStudy<span className="logo-dot">.</span>
        </span>
      )}
    </span>
  );
}

export function Button({
  children,
  variant = 'secondary',
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost';
}) {
  return (
    <button className={`button button-${variant} ${className}`} {...props}>
      {children}
    </button>
  );
}

export function PageHeading({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow: string;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <header className="page-heading">
      <div>
        <div className="eyebrow">{eyebrow}</div>
        <h1 className="page-title">{title}</h1>
        {description && <p className="page-description">{description}</p>}
      </div>
      {action && <div className="page-action">{action}</div>}
    </header>
  );
}

export function SectionHeading({
  number,
  children,
  aside,
}: {
  number: string;
  children: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <div className="section-heading">
      <h2>
        <span className="section-number">{number}</span>
        {children}
      </h2>
      {aside && <div className="section-aside">{aside}</div>}
    </div>
  );
}

export function MathBlock({
  formula,
  inline = false,
  className = '',
}: {
  formula: string;
  inline?: boolean;
  className?: string;
}) {
  const html = useMemo(
    () =>
      katex.renderToString(formula, {
        throwOnError: false,
        displayMode: !inline,
        output: 'htmlAndMathml',
        trust: false,
      }),
    [formula, inline],
  );
  const Tag = inline ? 'span' : 'div';
  return (
    <Tag
      className={`math-block ${inline ? 'math-inline' : ''} ${className}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

// A deliberately small tokenizer; all text remains React-escaped.
export function CodeBlock({
  code,
  language = 'javascript',
}: {
  code: string;
  language?: string;
}) {
  const tokens = code.split(
    /(\/\/[^\n]*|"[^"\n]*"|'[^'\n]*'|\b(?:const|let|return|function|if|else|true|false|new)\b|\b\d+(?:px)?\b|\b(?:filter|map|reduce|log)\b)/g,
  );
  return (
    <div className="code-block">
      <div className="code-language">{language}</div>
      <pre>
        <code>
          {tokens.map((token, index) => {
            const kind = /^\/\//.test(token)
              ? 'comment'
              : /^["']/.test(token)
                ? 'string'
                : /^(const|let|return|function|if|else|true|false|new)$/.test(
                      token,
                    )
                  ? 'keyword'
                  : /^\d/.test(token)
                    ? 'number'
                    : /^(filter|map|reduce|log)$/.test(token)
                      ? 'function'
                      : 'plain';
            return (
              <span className={`syntax-${kind}`} key={index}>
                {token}
              </span>
            );
          })}
        </code>
      </pre>
    </div>
  );
}

export function SourceChip({
  source,
  onClick,
}: {
  source: Source;
  onClick?: () => void;
}) {
  const { t } = useI18n();
  const material = materials.find((item) => item.id === source.materialId)!;
  const content = (
    <>
      <Icon name="file" size={14} />
      <span>{material.filename}</span>
      <span className="source-page">
        {t('hlm.', 'p.')} {source.page}
      </span>
      {onClick && <Icon name="arrowUp" size={13} />}
    </>
  );
  return onClick ? (
    <button
      className="source-chip"
      onClick={onClick}
      aria-label={`${t('Buka sumber', 'Open source')}: ${material.filename}, ${t('halaman', 'page')} ${source.page}`}
    >
      {content}
    </button>
  ) : (
    <span className="source-chip">{content}</span>
  );
}

export function Progress({
  value,
  label,
  className = '',
}: {
  value: number;
  label: string;
  className?: string;
}) {
  return (
    <div
      className={`progress ${className}`}
      role="progressbar"
      aria-valuenow={Math.round(Math.min(100, Math.max(0, value)))}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
    >
      <span style={{ width: `${Math.min(100, Math.max(0, value))}%` }} />
    </div>
  );
}

export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
  id,
}: {
  tabs: { id: T; label: string; icon?: IconName }[];
  value: T;
  onChange: (value: T) => void;
  label: string;
  id: string;
}) {
  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {tabs.map((tab, index) => (
        <button
          key={tab.id}
          id={`${id}-${tab.id}`}
          type="button"
          role="tab"
          aria-selected={value === tab.id}
          aria-controls={`${id}-panel`}
          tabIndex={value === tab.id ? 0 : -1}
          className={value === tab.id ? 'active' : ''}
          onClick={() => onChange(tab.id)}
          onKeyDown={(event) => {
            let next = index;
            if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
            else if (event.key === 'ArrowLeft')
              next = (index - 1 + tabs.length) % tabs.length;
            else if (event.key === 'Home') next = 0;
            else if (event.key === 'End') next = tabs.length - 1;
            else return;
            event.preventDefault();
            onChange(tabs[next].id);
            document.getElementById(`${id}-${tabs[next].id}`)?.focus();
          }}
        >
          {tab.icon && <Icon name={tab.icon} size={17} />}
          {tab.label}
        </button>
      ))}
    </div>
  );
}

export function Dialog({
  title,
  eyebrow,
  children,
  onClose,
  drawer = false,
}: {
  title: string;
  eyebrow?: string;
  children: ReactNode;
  onClose: () => void;
  drawer?: boolean;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const { t } = useI18n();

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    const background = document.getElementById('app-content');
    const wasInert = background?.inert ?? false;
    if (background) background.inert = true;
    document.body.style.overflow = 'hidden';
    dialogRef.current
      ?.querySelector<HTMLElement>('button, input, select, [tabindex="0"]')
      ?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeRef.current();
      }
      if (event.key !== 'Tab') return;
      const items = Array.from(
        dialogRef.current?.querySelectorAll<HTMLElement>(
          'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]',
        ) ?? [],
      ).filter((el) => el.getClientRects().length > 0);
      if (!items.length) {
        event.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (
        event.shiftKey &&
        (document.activeElement === first ||
          !dialogRef.current?.contains(document.activeElement))
      ) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', keydown);
    return () => {
      document.body.style.overflow = previousOverflow;
      if (background) background.inert = wasInert;
      document.removeEventListener('keydown', keydown);
      if (previous?.isConnected) previous.focus();
    };
  }, []);

  return createPortal(
    <div
      className={`dialog-overlay ${drawer ? 'drawer-overlay' : ''}`}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className={`dialog ${drawer ? 'drawer' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        ref={dialogRef}
        tabIndex={-1}
      >
        <div className="dialog-header">
          <div>
            {eyebrow && <div className="eyebrow">{eyebrow}</div>}
            <h2 id={titleId}>{title}</h2>
          </div>
          <button
            className="icon-button"
            onClick={onClose}
            aria-label={t('Tutup panel', 'Close panel')}
          >
            <Icon name="close" />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.getElementById('overlay-root') ?? document.body,
  );
}

export function Toast({
  message,
  onDismiss,
}: {
  message: Localized | null;
  onDismiss: () => void;
}) {
  const { t, local } = useI18n();
  return (
    <div
      className={`toast ${message ? 'toast-visible' : ''}`}
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      {message && (
        <>
          <Icon name="check" size={18} />
          <span>{local(message)}</span>
          <button
            aria-label={t('Tutup pemberitahuan', 'Dismiss notification')}
            onClick={onDismiss}
          >
            <Icon name="close" size={15} />
          </button>
        </>
      )}
    </div>
  );
}

export function StudySketch() {
  return (
    <svg
      className="study-sketch"
      width="240"
      height="210"
      viewBox="0 0 240 210"
      fill="none"
      aria-hidden="true"
    >
      <path className="sketch-axis" d="M24 171H219M57 193V24" />
      <path
        className="sketch-grid"
        d="M57 59h152M57 97h152M57 134h152M95 24v147m38-147v147m38-147v147m38-147v147"
      />
      <path
        className="sketch-curve"
        d="M35 156c31-4 56-2 80-19 31-22 51-61 85-108"
      />
      <path className="sketch-tangent" d="m101 170 76-100" />
      <circle className="sketch-point" cx="136" cy="124" r="6" />
      <circle className="sketch-ring" cx="136" cy="124" r="21" />
      <text x="196" y="108" className="sketch-label">
        f′(x)
      </text>
      <text x="215" y="189" className="sketch-label">
        x
      </text>
      <text x="39" y="24" className="sketch-label">
        y
      </text>
      <path className="sketch-axis" d="m215 167 5 4-5 4m-162-146 4-5 4 5" />
    </svg>
  );
}

export function useStoredState<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const stored = localStorage.getItem(key);
      return stored ? (JSON.parse(stored) as T) : initial;
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* In-memory state remains usable. */
    }
  }, [key, value]);
  return [value, setValue] as const;
}
