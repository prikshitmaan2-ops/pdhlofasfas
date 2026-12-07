import { ReactNode } from 'react';
import { Check, Minus } from 'lucide-react';

export function PencilMascot({ bubble = 'Step 1 of 3. Drop your files!' }: { bubble?: string }) {
  return (
    <div className="mascot-wrap" aria-hidden="true">
      <svg
        className="mascot-svg"
        width="64"
        height="64"
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        {/* Shadow */}
        <rect x="18" y="54" width="28" height="4" fill="var(--ink)" opacity="0.2" />
        {/* Pencil body */}
        <g transform="rotate(-14 32 32)">
          {/* Eraser */}
          <rect x="24" y="6" width="16" height="9" fill="var(--red)" stroke="var(--ink)" strokeWidth="2.2" />
          {/* Ferrule */}
          <rect x="24" y="14" width="16" height="6" fill="var(--sheet)" stroke="var(--ink)" strokeWidth="2.2" />
          <line x1="27" y1="17" x2="37" y2="17" stroke="var(--ink)" strokeWidth="1.5" />
          {/* Shaft */}
          <rect x="24" y="20" width="16" height="26" fill="var(--hl)" stroke="var(--ink)" strokeWidth="2.2" />
          {/* Eyes & smile */}
          <circle cx="29" cy="30" r="1.7" fill="var(--on-hl)" />
          <circle cx="35" cy="30" r="1.7" fill="var(--on-hl)" />
          <path d="M29 34.5 C30.5 36.2 33.5 36.2 35 34.5" stroke="var(--on-hl)" strokeWidth="1.8" strokeLinecap="round" />
          {/* Wood cone */}
          <polygon points="24,46 40,46 32,57" fill="var(--sheet)" stroke="var(--ink)" strokeWidth="2.2" strokeLinejoin="round" />
          {/* Graphite nib */}
          <polygon points="29.5,52.5 34.5,52.5 32,57" fill="var(--ink)" />
        </g>
      </svg>
      {bubble && <div className="mascot-bubble">{bubble}</div>}
    </div>
  );
}

interface EmptyStateProps {
  heading?: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
  showStepsStrip?: boolean;
  bubble?: string;
  extra?: ReactNode;
}

export function OnboardingEmpty({
  heading = "Let's start with your syllabus or notes",
  description = "Upload PDFs or photos and I'll map every topic.",
  actionLabel = 'Upload files',
  onAction,
  showStepsStrip = true,
  bubble = 'Step 1 of 3. Drop your files!',
  extra,
}: EmptyStateProps) {
  return (
    <section className="sheet empty-stage" aria-label={heading}>
      <PencilMascot bubble={bubble} />
      <h2 className="empty-stage-title">{heading}</h2>
      <p className="empty-stage-desc">{description}</p>
      {onAction && (
        <button type="button" className="btn-cta" onClick={onAction}>
          {actionLabel}
        </button>
      )}
      {extra}
      {showStepsStrip && (
        <ol className="step-strip" aria-label="Getting started steps">
          <li>
            <span className="step-strip-num">1</span> Upload
          </li>
          <li aria-hidden="true" className="step-strip-sep">
            &gt;
          </li>
          <li>
            <span className="step-strip-num">2</span> We map topics
          </li>
          <li aria-hidden="true" className="step-strip-sep">
            &gt;
          </li>
          <li>
            <span className="step-strip-num">3</span> Start studying
          </li>
        </ol>
      )}
    </section>
  );
}

export function StatusBadge({
  status,
  label,
}: {
  status: 'covered' | 'partial' | 'missing';
  label?: string;
}) {
  const text = label || (status === 'covered' ? 'Covered' : status === 'partial' ? 'Partial' : 'Missing');
  return (
    <span className={`status-badge status-badge-${status}`}>
      {status === 'covered' && <Check size={12} strokeWidth={2.6} aria-hidden="true" />}
      {status === 'partial' && (
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <circle cx="6" cy="6" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d="M6 1.4 A4.6 4.6 0 0 1 6 10.6 Z" fill="currentColor" />
        </svg>
      )}
      {status === 'missing' && <Minus size={12} strokeWidth={2.6} aria-hidden="true" />}
      <span>{text}</span>
    </span>
  );
}

/** Normalize ALL-CAPS OCR strings into clean readable sentence case while preserving short acronyms. */
export function toSentenceCaseText(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const letters = trimmed.replace(/[^a-zA-Z]/g, '');
  if (!letters) return trimmed;
  const upperCount = (trimmed.match(/[A-Z]/g) || []).length;
  const mostlyUpper = upperCount / letters.length > 0.72 && letters.length > 6;
  if (!mostlyUpper) return trimmed;
  const lowered = trimmed.toLowerCase();
  return lowered.replace(/(^\s*[a-z])|([.!?]\s+[a-z])/g, (m) => m.toUpperCase());
}
