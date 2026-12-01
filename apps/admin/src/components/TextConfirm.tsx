import { useState, type ReactNode } from 'react';
import { ConfirmDialog } from './ConfirmDialog.js';
import { errMsg } from './sendJson.js';

export interface TextConfirmProps {
  title: string;
  /** Label of the text field (also used as the summary row label). */
  fieldLabel: string;
  /** Returns an error message, or null when the text is acceptable. */
  validate: (text: string) => string | null;
  summary?: ReadonlyArray<{ label: string; value: ReactNode }>;
  confirmLabel: string;
  onSubmit: (text: string) => Promise<void>;
  onCancel: () => void;
}

/** Two-step action: enter validated text, then confirm in a dialog that echoes it. */
export function TextConfirm({ title, fieldLabel, validate, summary = [], confirmLabel, onSubmit, onCancel }: TextConfirmProps) {
  const [text, setText] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const invalid = validate(text);

  if (!confirming) {
    return (
      <form
        aria-label={title}
        onSubmit={(e) => {
          e.preventDefault();
          if (!invalid) setConfirming(true);
        }}
      >
        <h3>{title}</h3>
        <label>
          {fieldLabel}
          <textarea value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        {text !== '' && invalid ? <p role="alert">{invalid}</p> : null}
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" disabled={invalid !== null}>
          Continue
        </button>
      </form>
    );
  }
  return (
    <ConfirmDialog
      title={title}
      summary={[...summary, { label: fieldLabel, value: text }]}
      confirmLabel={confirmLabel}
      busy={busy}
      error={error}
      onCancel={onCancel}
      onConfirm={() => {
        setBusy(true);
        setError(null);
        onSubmit(text)
          .catch((e: unknown) => setError(errMsg(e)))
          .finally(() => setBusy(false));
      }}
    />
  );
}
