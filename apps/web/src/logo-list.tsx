// The logos whose history the browser keeps: each to reopen or delete, and
// what the visitor should know about where that history is.
import { useState } from 'preact/hooks';
import type { Logos } from './protocol.ts';
import { capSize } from './saving-note.ts';

export interface LogoListProps {
  logos: Logos;
  /** The size cap in bytes. */
  cap: number;
  onReopen: (id: string) => void;
  onDelete: (id: string) => void;
}

const when = (time: number) => new Date(time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function LogoList({ logos, cap, onReopen, onDelete }: LogoListProps) {
  // The logo whose Delete was pressed, waiting for the visitor to confirm.
  const [confirming, setConfirming] = useState<string | null>(null);
  if (logos.logos.length === 0) return null;
  return (
    <section class="logos" aria-labelledby="logos-heading" data-testid="logos">
      <h2 id="logos-heading">Your logos</h2>
      {logos.kept ? (
        <p data-testid="logos-note">
          Their history is kept in this browser, on this computer, and never uploaded. The browser may clear it on its own: when the disk
          runs low, or in Safari after a week of use without a visit. History is kept under {capSize(cap)}; past that, the logos used
          longest ago are removed first. Delete removes a logo’s history from this browser.
        </p>
      ) : (
        <p data-testid="logos-note">These are kept only until the page closes: this browser isn’t letting the page store anything.</p>
      )}
      <ul>
        {logos.logos.map((logo) => (
          <li key={logo.id} data-testid="logo" data-id={logo.id} data-open={String(logo.open)}>
            <span class="logo-name">{logo.name}</span>{' '}
            <span class="logo-detail">
              {logo.open ? 'open now' : `last used ${when(logo.used)}`} · {logo.versions === 1 ? '1 version' : `${logo.versions} versions`}
            </span>
            {confirming === logo.id ? (
              <span class="logo-actions" role="group" aria-label={`Delete ${logo.name}?`}>
                Delete this logo’s history from this browser?{' '}
                <button
                  type="button"
                  data-testid="logo-delete-confirm"
                  onClick={() => {
                    setConfirming(null);
                    onDelete(logo.id);
                  }}
                >
                  Delete
                </button>{' '}
                <button type="button" data-testid="logo-delete-cancel" onClick={() => setConfirming(null)}>
                  Keep
                </button>
              </span>
            ) : (
              <span class="logo-actions">
                {!logo.open && (
                  <button type="button" data-testid="logo-open" onClick={() => onReopen(logo.id)}>
                    Open
                  </button>
                )}{' '}
                <button type="button" data-testid="logo-delete" onClick={() => setConfirming(logo.id)}>
                  Delete
                </button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
