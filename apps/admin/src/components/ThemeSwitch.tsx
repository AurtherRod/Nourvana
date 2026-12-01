import { useThemePreference, type ThemePreference } from '../theme.js';
import { Icon, type IconName } from './Icon.js';

const OPTIONS: ReadonlyArray<{ value: ThemePreference; icon: IconName; label: string }> = [
  { value: 'light', icon: 'sun', label: 'Light theme' },
  { value: 'system', icon: 'monitor', label: 'System theme' },
  { value: 'dark', icon: 'moon', label: 'Dark theme' },
];

/** Three-way light / system / dark toggle; the choice is stored in this browser. */
export function ThemeSwitch({ className = '' }: { className?: string }) {
  const [pref, setPref] = useThemePreference();
  return (
    <div className={`theme-switch ${className}`} role="group" aria-label="Color theme">
      {OPTIONS.map((o) => (
        <button key={o.value} type="button" aria-label={o.label} title={o.label} aria-pressed={pref === o.value} onClick={() => setPref(o.value)}>
          <Icon name={o.icon} size={15} />
        </button>
      ))}
    </div>
  );
}
