import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Circle, Defs, LinearGradient as SvgGradient, Stop } from 'react-native-svg';
const AnimatedCircle = Animated.createAnimatedComponent(Circle);
import { font, radius, space, type Theme } from './theme';
import { makeStyles, useTheme } from './ThemeContext';



export type IconName = ComponentProps<typeof Ionicons>['name'];

export function tap(): void {
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
}

/* ---------- Typography ---------- */

export function T({
  children,
  variant = 'body',
  color,
  style,
  numberOfLines,
  selectable,
}: {
  children: ReactNode;
  variant?: keyof typeof font | 'muted';
  color?: string;
  style?: StyleProp<TextStyle>;
  numberOfLines?: number;
  selectable?: boolean;
}) {
  const { colors } = useTheme();
  const base = variant === 'muted' ? { ...font.small, color: colors.textMuted } : { ...font[variant], color: colors.text };
  return (
    <Text style={[base, color ? { color } : null, style]} numberOfLines={numberOfLines} selectable={selectable}>
      {children}
    </Text>
  );
}

/* ---------- Layout ---------- */

export function Screen({
  children,
  scroll = true,
  refreshing,
  onRefresh,
  contentStyle,
}: {
  children: ReactNode;
  scroll?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  contentStyle?: StyleProp<ViewStyle>;
}) {
  const st = useStyles();
  const { colors } = useTheme();
  return (
    <SafeAreaView style={st.screen} edges={['top']}>
      {scroll ? (
        <ScrollView
          contentContainerStyle={[st.content, contentStyle]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          refreshControl={
            onRefresh ? (
              <RefreshControl
                refreshing={refreshing ?? false}
                onRefresh={onRefresh}
                tintColor={colors.primary}
                colors={[colors.primary]}
                progressBackgroundColor={colors.surface}
              />
            ) : undefined
          }
        >
          {children}
        </ScrollView>
      ) : (
        <View style={[st.content, { flex: 1 }, contentStyle]}>{children}</View>
      )}
    </SafeAreaView>
  );
}

/** FitBody-style header: purple title, small caption, optional actions on the right. */
export function Header({ title, subtitle, right, back }: { title: string; subtitle?: string; right?: ReactNode; back?: () => void }) {
  const st = useStyles();
  const { colors } = useTheme();
  return (
    <View style={st.header}>
      {back ? (
        <Pressable onPress={back} hitSlop={12} accessibilityLabel="Back">
          <Ionicons name="chevron-back" size={24} color={colors.lime} />
        </Pressable>
      ) : null}
      <View style={{ flex: 1 }}>
        <Text style={st.headerTitle}>{title}</Text>
        {subtitle ? <Text style={st.headerSub}>{subtitle}</Text> : null}
      </View>
      {right}
    </View>
  );
}

export function HeaderIcon({ icon, onPress, label }: { icon: IconName; onPress?: () => void; label: string }) {
  const { colors } = useTheme();
  return (
    <Pressable onPress={onPress} hitSlop={8} accessibilityLabel={label} style={({ pressed }) => [{ padding: 6 }, pressed && { opacity: 0.6 }]}>
      <Ionicons name={icon} size={22} color={colors.primary} />
    </Pressable>
  );
}

export function SectionTitle({ title, action, onAction }: { title: string; action?: string; onAction?: () => void }) {
  const st = useStyles();
  const { colors } = useTheme();
  return (
    <View style={st.sectionRow}>
      <Text style={st.sectionTitle}>{title}</Text>
      {action ? (
        <Pressable onPress={onAction} hitSlop={10} style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
          <Text style={st.sectionAction}>{action}</Text>
          <Ionicons name="caret-forward" size={12} color={colors.lime} />
        </Pressable>
      ) : null}
    </View>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const st = useStyles();
  return <View style={[st.card, style]}>{children}</View>;
}

/** Full-bleed lavender band (FitBody hero strip). Use inside a Screen with negative margins via `bleed`. */
export function Band({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const st = useStyles();
  const t = useTheme();
  if (t.dark) {
    // Dark theme: matte panel with a chromatic hairline instead of the lavender strip.
    return (
      <View style={[st.matte, style]}>
        <LinearGradient colors={[...t.chroma]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={st.matteLine} />
        {children}
      </View>
    );
  }
  return <View style={[st.band, style]}>{children}</View>;
}

export function GradientCard({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const st = useStyles();
  const t = useTheme();
  return (
    <LinearGradient colors={t.gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[st.gradientCard, style]}>
      {children}
    </LinearGradient>
  );
}

/* ---------- Controls ---------- */

type ButtonVariant = 'primary' | 'lime' | 'secondary' | 'outline' | 'danger' | 'dark';

export function Button({
  title,
  onPress,
  variant = 'primary',
  icon,
  loading = false,
  disabled = false,
  small = false,
  style,
}: {
  title: string;
  onPress?: () => void;
  variant?: ButtonVariant;
  icon?: IconName;
  loading?: boolean;
  disabled?: boolean;
  small?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const st = useStyles();
  const t = useTheme();
  const c = t.colors;
  const inactive = disabled || loading;
  const scheme: Record<ButtonVariant, { bg: string; fg: string; border?: string }> = {
    primary: t.dark ? { bg: '#F2F2F4', fg: '#0A0A0C' } : { bg: c.primary, fg: c.white },
    lime: { bg: c.lime, fg: c.onLime },
    secondary: t.dark ? { bg: c.surfaceAlt, fg: c.text } : { bg: c.primarySoft, fg: c.primaryDark },
    outline: { bg: 'transparent', fg: c.text, border: t.dark ? c.white : c.border },
    danger: { bg: c.danger, fg: c.white },
    dark: { bg: t.dark ? '#3A3A3D' : c.black, fg: c.white, border: t.dark ? c.white : undefined },
  };
  const v = scheme[variant];
  const inner = (
    <View style={[st.btnInner, small && st.btnSmall]}>
      {loading ? (
        <ActivityIndicator color={v.fg} />
      ) : (
        <>
          {icon ? <Ionicons name={icon} size={small ? 16 : 18} color={v.fg} /> : null}
          <Text style={[st.btnText, small && { fontSize: 14 }, { color: v.fg }]}>{title}</Text>
        </>
      )}
    </View>
  );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: inactive }}
      disabled={inactive}
      onPress={() => {
        tap();
        onPress?.();
      }}
      style={({ pressed }) => [
        st.btn,
        { backgroundColor: v.bg },
        v.border ? { borderWidth: 1.5, borderColor: v.border } : null,
        variant === 'primary' && !inactive ? st.btnGlow : null,
        inactive && { opacity: 0.5 },
        pressed && { transform: [{ scale: 0.98 }], opacity: 0.9 },
        style,
      ]}
    >
      {variant === 'primary' ? (
        <LinearGradient colors={t.gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ borderRadius: radius.pill }}>
          {inner}
        </LinearGradient>
      ) : (
        inner
      )}
    </Pressable>
  );
}

/** FitBody input: white rounded field (on any background) with a dark label above. */
export function TextField({
  label,
  icon,
  error,
  secure = false,
  labelColor,
  style,
  ...props
}: TextInputProps & { label?: string; icon?: IconName; error?: string | null; secure?: boolean; labelColor?: string }) {
  const st = useStyles();
  const { colors } = useTheme();
  const [focused, setFocused] = useState(false);
  const [hidden, setHidden] = useState(secure);
  return (
    <View style={{ gap: 6 }}>
      {label ? <Text style={[st.fieldLabel, labelColor ? { color: labelColor } : null]}>{label}</Text> : null}
      <View style={[st.field, focused && st.fieldFocused, error ? { borderColor: colors.danger } : null]}>
        {icon ? <Ionicons name={icon} size={19} color={focused ? colors.primary : '#9A96AC'} /> : null}
        <TextInput
          placeholderTextColor="#9A96AC"
          selectionColor={colors.primary}
          {...props}
          secureTextEntry={hidden}
          onFocus={(e) => {
            setFocused(true);
            props.onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            props.onBlur?.(e);
          }}
          style={[st.fieldInput, style]}
        />
        {secure ? (
          <Pressable onPress={() => setHidden((h) => !h)} hitSlop={10} accessibilityLabel="Toggle password visibility">
            <Ionicons name={hidden ? 'eye-outline' : 'eye-off-outline'} size={19} color="#9A96AC" />
          </Pressable>
        ) : null}
      </View>
      {error ? <Text style={st.fieldError}>{error}</Text> : null}
    </View>
  );
}

/** Pill tabs (FitBody "Breakfast / Lunch / Dinner" chips). */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T;
  onChange: (v: T) => void;
}) {
  const st = useStyles();
  return (
    <View style={st.segment}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <Pressable
            key={o.value}
            onPress={() => {
              tap();
              onChange(o.value);
            }}
            style={[st.segmentItem, active && st.segmentActive]}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
          >
            <Text style={[st.segmentText, active && st.segmentTextActive]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/* ---------- Data display ---------- */

export function ProgressRing({
  size = 200,
  stroke = 16,
  progress,
  trackColor,
  from,
  to,
  children,
}: {
  size?: number;
  stroke?: number;
  /** 0..1 */
  progress: number;
  trackColor?: string;
  from?: string;
  to?: string;
  children?: ReactNode;
}) {
  const { colors } = useTheme();
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const p = Math.max(0, Math.min(1, progress));
  const anim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(anim, { toValue: p, duration: 900, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
  }, [p, anim]);
  const offset = anim.interpolate({ inputRange: [0, 1], outputRange: [c, 0] });
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
        <Defs>
          <SvgGradient id="ring" x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor={from ?? colors.lime} />
            <Stop offset="1" stopColor={to ?? '#C8F04A'} />
          </SvgGradient>
        </Defs>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={trackColor ?? 'rgba(255,255,255,0.22)'} strokeWidth={stroke} fill="none" />
        {p > 0 ? (
          <AnimatedCircle
            cx={size / 2}
            cy={size / 2}
            r={r}
            stroke="url(#ring)"
            strokeWidth={stroke}
            strokeLinecap="round"
            fill="none"
            strokeDasharray={`${c} ${c}`}
            strokeDashoffset={offset}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
          />
        ) : null}
      </Svg>
      {children}
    </View>
  );
}

export function IconBubble({ name, color, bg, size = 40 }: { name: IconName; color?: string; bg?: string; size?: number }) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2.6,
        backgroundColor: bg ?? colors.primarySoft,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Ionicons name={name} size={size * 0.5} color={color ?? colors.primary} />
    </View>
  );
}

export function StatTile({ icon, label, value, color, bg }: { icon: IconName; label: string; value: string | number; color?: string; bg?: string }) {
  const st = useStyles();
  const t = useTheme();
  return (
    <View style={st.tile}>
      <IconBubble name={icon} color={t.dark ? t.colors.lime : color} bg={t.dark ? t.colors.surfaceAlt : bg} size={36} />
      <Text style={st.tileValue} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      <Text style={st.tileLabel} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

export type Tone = 'purple' | 'lime' | 'green' | 'amber' | 'red' | 'blue' | 'gray';

function toneColors(t: Theme, tone: Tone): [string, string] {
  const c = t.colors;
  switch (tone) {
    case 'purple':
      return [c.primarySoft, t.dark ? c.primaryLight : c.primaryDark];
    case 'lime':
      return [t.dark ? c.limeSoft : c.lime, t.dark ? c.lime : c.onLime];
    case 'green':
      return [c.successSoft, c.success];
    case 'amber':
      return [c.warningSoft, c.warning];
    case 'red':
      return [c.dangerSoft, c.danger];
    case 'blue':
      return [c.infoSoft, c.info];
    default:
      return [c.surfaceAlt, c.textMuted];
  }
}

export function Badge({ label, tone = 'purple', icon }: { label: string; tone?: Tone; icon?: IconName }) {
  const st = useStyles();
  const [bg, fg] = toneColors(useTheme(), tone);
  return (
    <View style={[st.badge, { backgroundColor: bg }]}>
      {icon ? <Ionicons name={icon} size={12} color={fg} /> : null}
      <Text style={[st.badgeText, { color: fg }]}>{label}</Text>
    </View>
  );
}

/** Coin amount with a lime coin glyph. */
export function CoinAmount({ value, size = 15, color }: { value: number | string; size?: number; color?: string }) {
  const { colors } = useTheme();
  const d = size + 4;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
      <View style={{ width: d, height: d, borderRadius: d / 2, backgroundColor: colors.lime, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name="flash" size={size * 0.7} color={colors.onLime} />
      </View>
      <Text style={{ fontSize: size, fontWeight: '800', color: color ?? colors.text }}>{value}</Text>
    </View>
  );
}

export function ProgressBar({ progress, color, track }: { progress: number; color?: string; track?: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ height: 8, borderRadius: 4, overflow: 'hidden', backgroundColor: track ?? colors.surfaceAlt }}>
      <View
        style={{
          height: 8,
          borderRadius: 4,
          width: `${Math.round(Math.max(0, Math.min(1, progress)) * 100)}%`,
          backgroundColor: color ?? colors.primary,
        }}
      />
    </View>
  );
}

export function EmptyState({ icon, title, message, action }: { icon: IconName; title: string; message?: string; action?: ReactNode }) {
  const { colors } = useTheme();
  return (
    <View style={{ alignItems: 'center', gap: 10, paddingVertical: 36, paddingHorizontal: 24 }}>
      <IconBubble name={icon} size={64} />
      <Text style={[font.heading, { color: colors.text, textAlign: 'center' }]}>{title}</Text>
      {message ? <Text style={[font.small, { color: colors.textMuted, textAlign: 'center' }]}>{message}</Text> : null}
      {action}
    </View>
  );
}

export function Banner({ text, tone = 'purple', icon }: { text: string; tone?: Tone; icon?: IconName }) {
  const st = useStyles();
  const [bg, fg] = toneColors(useTheme(), tone);
  return (
    <View style={[st.banner, { backgroundColor: bg }]}>
      <Ionicons
        name={icon ?? (tone === 'red' ? 'alert-circle' : tone === 'green' ? 'checkmark-circle' : 'information-circle')}
        size={20}
        color={fg}
      />
      <Text style={[st.bannerText, { color: fg }]}>{text}</Text>
    </View>
  );
}

export function ListRow({
  icon,
  title,
  subtitle,
  right,
  onPress,
  danger = false,
}: {
  icon: IconName;
  title: string;
  subtitle?: string;
  right?: ReactNode;
  onPress?: () => void;
  danger?: boolean;
}) {
  const st = useStyles();
  const { colors } = useTheme();
  const content = (
    <View style={st.listRow}>
      <IconBubble
        name={icon}
        size={38}
        color={danger ? colors.danger : colors.white}
        bg={danger ? colors.dangerSoft : colors.primary}
      />
      <View style={{ flex: 1 }}>
        <Text style={[st.listTitle, danger && { color: colors.danger }]}>{title}</Text>
        {subtitle ? <Text style={st.listSub}>{subtitle}</Text> : null}
      </View>
      {right ?? (onPress ? <Ionicons name="caret-forward" size={16} color={colors.lime} /> : null)}
    </View>
  );
  return onPress ? (
    <Pressable onPress={onPress} style={({ pressed }) => pressed && { opacity: 0.7 }}>
      {content}
    </Pressable>
  ) : (
    content
  );
}

export function Divider() {
  const { colors } = useTheme();
  return <View style={{ height: 1, backgroundColor: colors.border, marginLeft: 50 }} />;
}

const useStyles = makeStyles((t) => {
  const c = t.colors;
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.bg },
    content: { padding: space.xl, paddingBottom: 120, gap: space.lg },
    header: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginBottom: 2 },
    headerTitle: { fontSize: 24, fontWeight: '800', color: c.primary, letterSpacing: -0.3 },
    headerSub: { fontSize: 13, color: c.text, fontWeight: '600', marginTop: 2 },
    sectionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 },
    sectionTitle: { fontSize: 17, fontWeight: '700', color: c.highlight },
    sectionAction: { color: c.text, fontWeight: '600', fontSize: 13 },
    card: { backgroundColor: c.surface, borderRadius: radius.lg, padding: space.lg, gap: space.md, ...t.card },
    matte: { backgroundColor: c.surface, borderRadius: radius.xl, padding: space.xl, gap: space.md, overflow: 'hidden', ...t.card },
    matteLine: { position: 'absolute', top: 0, left: 0, right: 0, height: 3 },
    band: { backgroundColor: c.band, marginHorizontal: -space.xl, paddingHorizontal: space.xl, paddingVertical: space.xl, gap: space.md },
    gradientCard: { borderRadius: radius.xl, padding: space.xl, overflow: 'hidden' },
    btn: { borderRadius: radius.pill, overflow: 'visible' },
    btnGlow: { shadowColor: c.primary, shadowOpacity: 0.45, shadowRadius: 16, shadowOffset: { width: 0, height: 8 }, elevation: 6 },
    btnInner: { minHeight: 54, paddingHorizontal: 24, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
    btnSmall: { minHeight: 40, paddingHorizontal: 16 },
    btnText: { fontSize: 16, fontWeight: '800', letterSpacing: 0.2 },
    fieldLabel: { fontSize: 14, fontWeight: '700', color: c.text },
    field: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      backgroundColor: c.inputBg,
      borderRadius: radius.md,
      borderWidth: 1.5,
      borderColor: t.dark ? 'transparent' : c.border,
      paddingHorizontal: 16,
      minHeight: 54,
    },
    fieldFocused: { borderColor: c.primary },
    fieldInput: { flex: 1, fontSize: 16, color: '#232323', paddingVertical: 13 },
    fieldError: { color: c.danger, fontSize: 13, fontWeight: '600' },
    segment: { flexDirection: 'row', gap: 8 },
    segmentItem: { flex: 1, paddingVertical: 10, borderRadius: radius.pill, alignItems: 'center', backgroundColor: c.white, borderWidth: t.dark ? 0 : 1, borderColor: c.border },
    segmentActive: { backgroundColor: c.primary, borderColor: c.primary },
    segmentText: { fontWeight: '700', color: c.primaryDark, fontSize: 14 },
    segmentTextActive: { color: c.white },
    tile: { flex: 1, backgroundColor: c.surface, borderRadius: radius.lg, padding: 14, gap: 8, ...t.card },
    tileValue: { fontSize: 22, fontWeight: '800', color: c.text, letterSpacing: -0.4 },
    tileLabel: { fontSize: 12, fontWeight: '600', color: c.textMuted },
    badge: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.pill, alignSelf: 'flex-start' },
    badgeText: { fontSize: 12, fontWeight: '800' },
    banner: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14, borderRadius: radius.md },
    bannerText: { flex: 1, fontWeight: '600', fontSize: 14 },
    listRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
    listTitle: { fontSize: 15, fontWeight: '700', color: c.text },
    listSub: { fontSize: 13, color: c.textMuted, marginTop: 1 },
  });
});
