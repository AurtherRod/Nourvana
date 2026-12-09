import { Ionicons } from '@expo/vector-icons';
import { TIER_LABELS, type Tier } from '@fitbro/shared';
import { useState, type ReactNode } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { tap, type IconName } from './kit';
import { TIER_COLORS, radius } from './theme';
import { makeStyles, useTheme } from './ThemeContext';

/** Square checkbox with a wrapped label; the whole row is tappable. */
export function Checkbox({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode }) {
  const st = useStyles();
  const { colors: c } = useTheme();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      onPress={() => {
        tap();
        onChange(!checked);
      }}
      style={st.checkRow}
    >
      <View style={[st.box, checked && { backgroundColor: c.primary, borderColor: c.primary }]}>
        {checked ? <Ionicons name="checkmark" size={16} color={c.onPrimary} /> : null}
      </View>
      <Text style={st.checkLabel}>{label}</Text>
    </Pressable>
  );
}

/** Selectable tile used for language, sex and reward categories. */
export function ChoiceTile({
  selected,
  onPress,
  title,
  subtitle,
  icon,
  disabled,
  right,
}: {
  selected: boolean;
  onPress?: () => void;
  title: string;
  subtitle?: string;
  icon?: IconName;
  disabled?: boolean;
  right?: ReactNode;
}) {
  const st = useStyles();
  const { colors: c } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={() => {
        tap();
        onPress?.();
      }}
      style={({ pressed }) => [st.tile, selected && st.tileOn, disabled && { opacity: 0.45 }, pressed && { opacity: 0.85 }]}
    >
      {icon ? (
        <View style={[st.tileIcon, selected && { backgroundColor: c.primary }]}>
          <Ionicons name={icon} size={20} color={selected ? c.onPrimary : c.primary} />
        </View>
      ) : null}
      <View style={{ flex: 1 }}>
        <Text style={st.tileTitle}>{title}</Text>
        {subtitle ? <Text style={st.tileSub}>{subtitle}</Text> : null}
      </View>
      {right ?? <Ionicons name={selected ? 'radio-button-on' : 'radio-button-off'} size={22} color={selected ? c.primary : c.textFaint} />}
    </Pressable>
  );
}

/** Field-looking button that opens a searchable list in a bottom sheet. */
export function Picker({
  label,
  value,
  placeholder,
  options,
  onChange,
  icon,
}: {
  label: string;
  value: string;
  placeholder: string;
  options: readonly string[];
  onChange: (v: string) => void;
  icon?: IconName;
}) {
  const st = useStyles();
  const { colors: c } = useTheme();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      <Text style={st.fieldLabel}>{label}</Text>
      <Pressable onPress={() => setOpen(true)} style={st.pickerField} accessibilityRole="button" accessibilityLabel={label}>
        {icon ? <Ionicons name={icon} size={19} color="#8C8FA3" /> : null}
        <Text style={[st.pickerText, !value && { color: '#8C8FA3' }]} numberOfLines={1}>
          {value || placeholder}
        </Text>
        <Ionicons name="chevron-down" size={18} color="#8C8FA3" />
      </Pressable>
      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <Pressable style={[st.overlay, { backgroundColor: c.overlay }]} onPress={() => setOpen(false)} />
        <View style={[st.sheet, { paddingBottom: insets.bottom + 12 }]}>
          <View style={st.grabber} />
          <Text style={st.sheetTitle}>{label}</Text>
          <FlatList
            data={options as string[]}
            keyExtractor={(o) => o}
            style={{ maxHeight: 420 }}
            renderItem={({ item }) => (
              <Pressable
                onPress={() => {
                  tap();
                  onChange(item);
                  setOpen(false);
                }}
                style={st.option}
              >
                <Text style={[st.optionText, item === value && { color: c.primary, fontWeight: '800' }]}>{item}</Text>
                {item === value ? <Ionicons name="checkmark" size={18} color={c.primary} /> : null}
              </Pressable>
            )}
          />
        </View>
      </Modal>
    </View>
  );
}

export function TierBadge({ tier, size = 'md' }: { tier: Tier; size?: 'sm' | 'md' }) {
  const col = TIER_COLORS[tier];
  const small = size === 'sm';
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: col.bg, borderRadius: 999, paddingHorizontal: small ? 8 : 12, paddingVertical: small ? 3 : 6, alignSelf: 'flex-start' }}>
      <Ionicons name="leaf" size={small ? 11 : 14} color={col.fg} />
      <Text style={{ color: col.fg, fontWeight: '800', fontSize: small ? 11 : 13 }}>{TIER_LABELS[tier]}</Text>
    </View>
  );
}

/** Thin segmented progress used at the top of the setup flow. */
export function StepDots({ total, index }: { total: number; index: number }) {
  const { colors: c } = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: 4 }}>
      {Array.from({ length: total }, (_, i) => (
        <View key={i} style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: i <= index ? c.primary : c.border }} />
      ))}
    </View>
  );
}

/** Brand mark: a leaf inside a soft rounded square. */
export function BrandMark({ size = 56 }: { size?: number }) {
  const t = useTheme();
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.32, backgroundColor: t.dark ? t.colors.primarySoft : t.colors.primary, alignItems: 'center', justifyContent: 'center' }}>
      <Ionicons name="leaf" size={size * 0.5} color={t.dark ? t.colors.primary : '#F2CC8F'} />
    </View>
  );
}

const useStyles = makeStyles((t) => {
  const c = t.colors;
  return StyleSheet.create({
    checkRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingVertical: 6 },
    box: { width: 24, height: 24, borderRadius: 7, borderWidth: 2, borderColor: c.textFaint, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
    checkLabel: { flex: 1, color: c.text, fontSize: 15, lineHeight: 21, fontWeight: '600' },
    tile: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: radius.md, backgroundColor: c.surface, borderWidth: 1.5, borderColor: c.border },
    tileOn: { borderColor: c.primary, backgroundColor: c.primarySoft },
    tileIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: c.surfaceAlt, alignItems: 'center', justifyContent: 'center' },
    tileTitle: { color: c.text, fontSize: 16, fontWeight: '700' },
    tileSub: { color: c.textMuted, fontSize: 13, marginTop: 2 },
    fieldLabel: { fontSize: 14, fontWeight: '700', color: c.text },
    pickerField: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: c.inputBg, borderRadius: radius.md, borderWidth: 1.5, borderColor: t.dark ? 'transparent' : c.border, paddingHorizontal: 16, minHeight: 54 },
    pickerText: { flex: 1, fontSize: 16, color: '#23263A' },
    overlay: { ...StyleSheet.absoluteFillObject },
    sheet: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: c.surface, borderTopLeftRadius: 26, borderTopRightRadius: 26, paddingHorizontal: 20, paddingTop: 10 },
    grabber: { alignSelf: 'center', width: 42, height: 5, borderRadius: 3, backgroundColor: c.border, marginBottom: 10 },
    sheetTitle: { color: c.text, fontSize: 18, fontWeight: '800', marginBottom: 8 },
    option: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.border },
    optionText: { color: c.text, fontSize: 16 },
  });
});
