import { useState, type FormEvent } from 'react';
import { TextConfirm } from '../components/TextConfirm.js';
import { sendJson } from '../components/sendJson.js';
import { useApiData } from '../components/useApiData.js';
import { useAuth } from '../auth/AuthContext.js';
import { REASON_MAX, REASON_MIN, reasonError } from './UserDetail.js';

export const EARNING_RATE_MIN = 1;
export const EARNING_RATE_MAX = 100_000;
export const DAILY_CAP_MIN = 0;
export const DAILY_CAP_MAX = 10_000;

interface SystemConfig {
  earningRate: number;
  dailyCap: number;
  updatedAt: string;
}

const intInRange = (text: string, min: number, max: number): number | null => {
  if (!/^\d+$/.test(text.trim())) return null;
  const n = Number(text);
  return Number.isSafeInteger(n) && n >= min && n <= max ? n : null;
};

/** Returns field errors for the draft values (22.2, 22.3). */
export function validateConfig(rate: string, cap: string): { earningRate?: string; dailyCap?: string } {
  const out: { earningRate?: string; dailyCap?: string } = {};
  if (intInRange(rate, EARNING_RATE_MIN, EARNING_RATE_MAX) === null)
    out.earningRate = `Earning rate must be a whole number from ${EARNING_RATE_MIN} to ${EARNING_RATE_MAX.toLocaleString('en-US')}.`;
  if (intInRange(cap, DAILY_CAP_MIN, DAILY_CAP_MAX) === null)
    out.dailyCap = `Daily cap must be a whole number from ${DAILY_CAP_MIN} to ${DAILY_CAP_MAX.toLocaleString('en-US')}.`;
  return out;
}

function ConfigForm({ config, onSaved }: { config: SystemConfig; onSaved: () => void }) {
  const { api } = useAuth();
  const [rate, setRate] = useState(String(config.earningRate));
  const [cap, setCap] = useState(String(config.dailyCap));
  const [confirming, setConfirming] = useState(false);
  const errors = validateConfig(rate, cap);
  const valid = !errors.earningRate && !errors.dailyCap;
  const unchanged = rate === String(config.earningRate) && cap === String(config.dailyCap);

  if (confirming) {
    return (
      <TextConfirm
        title="Confirm configuration change"
        fieldLabel="Reason"
        validate={reasonError}
        summary={[
          { label: 'Earning rate', value: `${config.earningRate} → ${Number(rate)} steps per coin` },
          { label: 'Daily cap', value: `${config.dailyCap} → ${Number(cap)} coins per day` },
          { label: 'Effect', value: 'Applies to future awards only; past awards are not changed.' },
        ]}
        confirmLabel="Save configuration"
        onCancel={() => setConfirming(false)}
        onSubmit={async (reason) => {
          await sendJson(api, 'PUT', '/config', { earningRate: Number(rate), dailyCap: Number(cap), reason });
          setConfirming(false);
          onSaved();
        }}
      />
    );
  }
  return (
    <form
      aria-label="System configuration"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        if (valid && !unchanged) setConfirming(true);
      }}
    >
      <label>
        Earning rate (steps per coin, {EARNING_RATE_MIN}-{EARNING_RATE_MAX.toLocaleString('en-US')})
        <input inputMode="numeric" value={rate} onChange={(e) => setRate(e.target.value)} />
      </label>
      {errors.earningRate ? <p role="alert">{errors.earningRate}</p> : null}
      <label>
        Daily cap (coins per day, {DAILY_CAP_MIN}-{DAILY_CAP_MAX.toLocaleString('en-US')})
        <input inputMode="numeric" value={cap} onChange={(e) => setCap(e.target.value)} />
      </label>
      {errors.dailyCap ? <p role="alert">{errors.dailyCap}</p> : null}
      <p>
        A reason ({REASON_MIN}-{REASON_MAX} characters) is required in the next step.
      </p>
      <button type="submit" disabled={!valid || unchanged}>
        Review change
      </button>
    </form>
  );
}

export function Config() {
  const { data, error, loading, reload } = useApiData<SystemConfig>('/config');
  return (
    <section>
      <h2>Config</h2>
      <p className="page-sub">Changes apply prospectively: they affect awards made after saving and never alter past awards.</p>
      {error ? <p role="alert">{error}</p> : null}
      {loading && !data ? <p className="loading">Loading…</p> : null}
      {data ? (
        <>
          <p>Last updated: {data.updatedAt}</p>
          <ConfigForm key={data.updatedAt} config={data} onSaved={reload} />
        </>
      ) : null}
    </section>
  );
}
