import { Ionicons } from '@expo/vector-icons';
import { forwardRef, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Animated,
  Easing,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type TextInputProps,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { tap, type IconName } from '../ui/kit';
import { radius } from '../ui/theme';
import { makeStyles, useTheme } from '../ui/ThemeContext';
import { GAUGE_MAX, GAUGE_MIN, gaugePosition } from './logic';

/* ---------- Shell ---------- */

/**
 * One question per screen. Header: back, section label, animated progress. Body slides in on
 * every step change. Footer stays pinned above the keyboard.
 */
export function SetupShell({
  stepKey,
  section,
  progress,
  onBack,
  onSkip,
  hero,
  title,
  subtitle,
  children,
  footer,
  scroll = true,
}: {
  stepKey: string;
  section: string;
  progress: number;
  onBack?: () => void;
  onSkip?: () => void;
  hero?: ReactNode;
  title: string;
  subtitle?: string;
  children?: ReactNode;
  footer?: ReactNode;
  scroll?: boolean;
}) {
  const st = useStyles();
  const { colors: c } = useTheme();
  const insets = useSafeAreaInsets();
  const bar = useRef(new Animated.Value(progress)).current;
  const enter = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(bar, { toValue: progress, duration: 420, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
  }, [progress, bar]);
  useEffect(() => {
    enter.setValue(0);
    Animated.timing(enter, { toValue: 1, duration: 360, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [stepKey, enter]);
  const body = (
    <Animated.View
      style={{ gap: 18, opacity: enter, transform: [{ translateX: enter.interpolate({ inputRange: [0, 1], outputRange: [28, 0] }) }] }}
    >
      {hero}
      <View style={{ gap: 8 }}>
        <Text style={st.title} accessibilityRole="header">
          {title}
        </Text>
        {subtitle ? <Text style={st.subtitle}>{subtitle}</Text> : null}
      </View>
      {children}
    </Animated.View>
  );
  return (
    <KeyboardAvoidingView style={st.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={[st.header, { paddingTop: insets.top + 8 }]}>
        <View style={st.headerRow}>
          <Pressable onPress={onBack} disabled={!onBack} hitSlop={12} style={[st.round, !onBack && { opacity: 0 }]} accessibilityLabel="Back">
            <Ionicons name="chevron-back" size={20} color={c.text} />
          </Pressable>
          <Text style={st.section}>{section}</Text>
          <Pressable onPress={onSkip} disabled={!onSkip} hitSlop={12} style={[st.skipWrap, !onSkip && { opacity: 0 }]}>
            <Text style={st.skip}>Skip</Text>
          </Pressable>
        </View>
        <View style={st.track}>
          <Animated.View style={[st.fill, { width: bar.interpolate({ inputRange: [0, 1], outputRange: ['4%', '100%'] }) }]} />
        </View>
      </View>
      {scroll ? (
        <ScrollView contentContainerStyle={st.body} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          {body}
        </ScrollView>
      ) : (
        <View style={[st.body, { flex: 1 }]}>{body}</View>
      )}
      {footer ? <View style={[st.footer, { paddingBottom: insets.bottom + 14 }]}>{footer}</View> : null}
    </KeyboardAvoidingView>
  );
}

/* ---------- Hero art ---------- */

/** Soft layered circle with an icon: the illustration slot at the top of a step. */
export function HeroIcon({ icon, tint, size = 112, badge }: { icon: IconName; tint?: string; size?: number; badge?: IconName }) {
  const { colors: c } = useTheme();
  const color = tint ?? c.primary;
  const pulse = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 1600, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: 1600, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);
  const scale = pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.08] });
  return (
    <View style={{ alignItems: 'flex-start' }}>
      <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        <Animated.View style={{ position: 'absolute', width: size, height: size, borderRadius: size / 2, backgroundColor: color, opacity: 0.1, transform: [{ scale }] }} />
        <View style={{ width: size * 0.7, height: size * 0.7, borderRadius: size * 0.24, backgroundColor: color, alignItems: 'center', justifyContent: 'center', transform: [{ rotate: '-6deg' }] }}>
          <Ionicons name={icon} size={size * 0.34} color="#FFFFFF" />
        </View>
        {badge ? (
          <View style={{ position: 'absolute', right: 2, bottom: 6, width: 34, height: 34, borderRadius: 17, backgroundColor: c.lime, alignItems: 'center', justifyContent: 'center', borderWidth: 3, borderColor: c.bg }}>
            <Ionicons name={badge} size={16} color="#FFFFFF" />
          </View>
        ) : null}
      </View>
    </View>
  );
}

/* ---------- Choices ---------- */

/** Large tappable card. Single-choice screens advance on tap (Duolingo style). */
export function BigChoice({
  title,
  subtitle,
  icon,
  emoji,
  selected,
  onPress,
  multi = false,
  compact = false,
}: {
  title: string;
  subtitle?: string;
  icon?: IconName;
  emoji?: string;
  selected: boolean;
  onPress: () => void;
  multi?: boolean;
  compact?: boolean;
}) {
  const st = useStyles();
  const { colors: c } = useTheme();
  const scale = useRef(new Animated.Value(1)).current;
  const press = () => {
    tap();
    Animated.sequence([
      Animated.timing(scale, { toValue: 0.96, duration: 70, useNativeDriver: true }),
      Animated.spring(scale, { toValue: 1, friction: 4, useNativeDriver: true }),
    ]).start();
    onPress();
  };
  return (
    <Animated.View style={[{ transform: [{ scale }] }, compact && { flexBasis: '47%', flexGrow: 1 }]}>
      <Pressable
        onPress={press}
        accessibilityRole={multi ? 'checkbox' : 'radio'}
        accessibilityState={multi ? { checked: selected } : { selected }}
        style={[st.choice, compact && st.choiceCompact, selected && st.choiceOn]}
      >
        {emoji ? <Text style={{ fontSize: compact ? 30 : 24 }}>{emoji}</Text> : null}
        {icon ? (
          <View style={[st.choiceIcon, selected && { backgroundColor: c.primary }]}>
            <Ionicons name={icon} size={22} color={selected ? c.onPrimary : c.primary} />
          </View>
        ) : null}
        <View style={compact ? { gap: 2 } : { flex: 1, gap: 2 }}>
          <Text style={st.choiceTitle}>{title}</Text>
          {subtitle ? <Text style={st.choiceSub}>{subtitle}</Text> : null}
        </View>
        {compact ? null : (
          <View style={[st.tick, multi && { borderRadius: 7 }, selected && { backgroundColor: c.primary, borderColor: c.primary }]}>
            {selected ? <Ionicons name="checkmark" size={15} color={c.onPrimary} /> : null}
          </View>
        )}
        {compact && selected ? (
          <View style={st.cornerTick}>
            <Ionicons name="checkmark" size={14} color={c.onPrimary} />
          </View>
        ) : null}
      </Pressable>
    </Animated.View>
  );
}

/** Two-option pill switch for units. */
export function UnitToggle<T extends string>({ options, value, onChange }: { options: readonly [T, T]; value: T; onChange: (v: T) => void }) {
  const st = useStyles();
  return (
    <View style={st.unit}>
      {options.map((o) => (
        <Pressable
          key={o}
          onPress={() => {
            tap();
            onChange(o);
          }}
          style={[st.unitItem, value === o && st.unitOn]}
          accessibilityRole="button"
          accessibilityState={{ selected: value === o }}
        >
          <Text style={[st.unitText, value === o && st.unitTextOn]}>{o}</Text>
        </Pressable>
      ))}
    </View>
  );
}

/* ---------- Ruler picker ---------- */

const TICK = 12;

/**
 * Horizontal ruler (Apple Health / Fitbod style). Scroll to pick; snaps to `step`.
 * Values are in the ruler's own unit; the parent converts.
 */
export function Ruler({
  min,
  max,
  step = 1,
  value,
  onChange,
  majorEvery = 10,
  label,
}: {
  min: number;
  max: number;
  step?: number;
  value: number;
  onChange: (v: number) => void;
  majorEvery?: number;
  label: (v: number) => string;
}) {
  const st = useStyles();
  const { colors: c } = useTheme();
  const { width } = useWindowDimensions();
  const ref = useRef<ScrollView>(null);
  const count = Math.round((max - min) / step) + 1;
  const pad = width / 2 - 20;
  const last = useRef(value);
  const ticks = useMemo(() => Array.from({ length: count }, (_, i) => min + i * step), [count, min, step]);
  const toX = (v: number) => Math.round((v - min) / step) * TICK;
  // Jump to the starting value once; the ruler is re-keyed when the unit changes.
  const initialX = useRef(toX(value)).current;
  useEffect(() => {
    const id = setTimeout(() => ref.current?.scrollTo({ x: initialX, animated: false }), 0);
    return () => clearTimeout(id);
  }, [initialX]);
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const i = Math.min(count - 1, Math.max(0, Math.round(e.nativeEvent.contentOffset.x / TICK)));
    const v = Math.round((min + i * step) * 10) / 10;
    if (v !== last.current) {
      last.current = v;
      if (Math.round(v / step) % majorEvery === 0) tap();
      onChange(v);
    }
  };
  return (
    <View style={{ gap: 6 }}>
      <Text style={st.rulerValue} accessibilityLiveRegion="polite">
        {label(value)}
      </Text>
      <View style={{ marginHorizontal: -20 }}>
        <ScrollView
          ref={ref}
          horizontal
          showsHorizontalScrollIndicator={false}
          snapToInterval={TICK}
          decelerationRate="fast"
          onScroll={onScroll}
          scrollEventThrottle={16}
          contentContainerStyle={{ paddingHorizontal: pad, alignItems: 'flex-end', height: 86 }}
          accessibilityRole="adjustable"
          accessibilityLabel={label(value)}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={(e) => {
            const next = e.nativeEvent.actionName === 'increment' ? Math.min(max, value + step) : Math.max(min, value - step);
            onChange(Math.round(next * 10) / 10);
            ref.current?.scrollTo({ x: toX(next), animated: true });
          }}
        >
          {ticks.map((v, i) => {
            const major = i % majorEvery === 0;
            const half = !major && majorEvery % 2 === 0 && i % (majorEvery / 2) === 0;
            return (
              <View key={v} style={{ width: TICK, alignItems: 'center', justifyContent: 'flex-end' }}>
                {major ? (
                  <Text style={st.tickLabel} numberOfLines={1}>
                    {Math.round(v)}
                  </Text>
                ) : null}
                <View style={{ width: major ? 2.5 : 1.5, height: major ? 34 : half ? 24 : 16, borderRadius: 2, backgroundColor: major ? c.text : c.textFaint }} />
              </View>
            );
          })}
        </ScrollView>
        <View pointerEvents="none" style={[st.needle, { left: width / 2 - 2 }]} />
      </View>
    </View>
  );
}

/* ---------- BMI gauge ---------- */

const BANDS = [
  { to: 18.5, label: 'Under', key: 'underweight' },
  { to: 23, label: 'Healthy', key: 'healthy' },
  { to: 25, label: 'Over', key: 'overweight' },
  { to: GAUGE_MAX, label: 'Obese', key: 'obese' },
] as const;

export function BmiGauge({ bmi }: { bmi: number }) {
  const st = useStyles();
  const { colors: c } = useTheme();
  const [w, setW] = useState(0);
  const pos = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.spring(pos, { toValue: gaugePosition(bmi), friction: 7, tension: 40, useNativeDriver: false }).start();
  }, [bmi, pos]);
  const colors = [c.info, c.success, c.warning, c.danger];
  let from: number = GAUGE_MIN;
  return (
    <View style={{ gap: 8 }}>
      <View style={st.gauge} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
        {BANDS.map((b, i) => {
          const flex = b.to - from;
          from = b.to;
          return <View key={b.key} style={{ flex, backgroundColor: colors[i], opacity: 0.85 }} />;
        })}
      </View>
      {w > 0 ? (
        <Animated.View style={[st.marker, { transform: [{ translateX: pos.interpolate({ inputRange: [0, 1], outputRange: [-9, w - 9] }) }] }]}>
          <Ionicons name="caret-up" size={18} color={c.text} />
        </Animated.View>
      ) : null}
      <View style={{ flexDirection: 'row' }}>
        {(() => {
          let f: number = GAUGE_MIN;
          return BANDS.map((b) => {
            const flex = b.to - f;
            f = b.to;
            return (
              <Text key={b.key} style={[st.band, { flex }]} numberOfLines={1}>
                {b.label}
              </Text>
            );
          });
        })()}
      </View>
    </View>
  );
}

/* ---------- Digit boxes (date of birth) ---------- */

export const DigitInput = forwardRef<TextInput, TextInputProps & { label: string; flex?: number }>(function DigitInput({ label, flex = 1, style, ...props }, ref) {
  const st = useStyles();
  const { colors: c } = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ flex, gap: 6 }}>
      <Text style={st.digitLabel}>{label}</Text>
      <TextInput
        ref={ref}
        keyboardType="number-pad"
        placeholderTextColor={c.textFaint}
        selectionColor={c.primary}
        {...props}
        onFocus={(e) => {
          setFocused(true);
          props.onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          props.onBlur?.(e);
        }}
        style={[st.digit, focused && { borderColor: c.primary }, style]}
        accessibilityLabel={label}
      />
    </View>
  );
});

/* ---------- Confetti ---------- */

export function Confetti({ run }: { run: boolean }) {
  const { width, height } = useWindowDimensions();
  const { colors: c } = useTheme();
  const pieces = useMemo(
    () =>
      Array.from({ length: 36 }, (_, i) => ({
        x: Math.random() * width,
        delay: Math.random() * 500,
        rot: Math.random() * 720 - 360,
        size: 6 + Math.random() * 8,
        color: [c.lime, c.primary, c.highlight, '#F2CC8F', '#81B29A'][i % 5]!,
        v: new Animated.Value(0),
      })),
    [width, c.lime, c.primary, c.highlight],
  );
  useEffect(() => {
    if (!run) return;
    Animated.stagger(
      12,
      pieces.map((p) => Animated.timing(p.v, { toValue: 1, duration: 2200, delay: p.delay, easing: Easing.out(Easing.quad), useNativeDriver: true })),
    ).start();
  }, [run, pieces]);
  if (!run) return null;
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {pieces.map((p, i) => (
        <Animated.View
          key={i}
          style={{
            position: 'absolute',
            left: p.x,
            top: -20,
            width: p.size,
            height: p.size * 0.5,
            borderRadius: 2,
            backgroundColor: p.color,
            opacity: p.v.interpolate({ inputRange: [0, 0.8, 1], outputRange: [1, 1, 0] }),
            transform: [
              { translateY: p.v.interpolate({ inputRange: [0, 1], outputRange: [0, height * 0.75] }) },
              { rotate: p.v.interpolate({ inputRange: [0, 1], outputRange: ['0deg', `${p.rot}deg`] }) },
            ],
          }}
        />
      ))}
    </View>
  );
}

/* ---------- Small pieces ---------- */

/** "Why we ask" note under a question (builds trust, Noom/Monzo style). */
export function WhyNote({ text, icon = 'information-circle-outline' }: { text: string; icon?: IconName }) {
  const st = useStyles();
  const { colors: c } = useTheme();
  return (
    <View style={st.why}>
      <Ionicons name={icon} size={18} color={c.textMuted} />
      <Text style={st.whyText}>{text}</Text>
    </View>
  );
}

/** Benefit bullets used on permission priming screens. */
export function Benefit({ icon, title, body }: { icon: IconName; title: string; body: string }) {
  const st = useStyles();
  const { colors: c } = useTheme();
  return (
    <View style={st.benefit}>
      <View style={st.benefitIcon}>
        <Ionicons name={icon} size={18} color={c.primary} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={st.benefitTitle}>{title}</Text>
        <Text style={st.benefitBody}>{body}</Text>
      </View>
    </View>
  );
}

const useStyles = makeStyles((t) => {
  const c = t.colors;
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.bg },
    header: { paddingHorizontal: 20, gap: 12, paddingBottom: 6 },
    headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    round: { width: 36, height: 36, borderRadius: 18, backgroundColor: c.surface, alignItems: 'center', justifyContent: 'center', ...t.card },
    section: { color: c.textMuted, fontSize: 13, fontWeight: '800', letterSpacing: 1, textTransform: 'uppercase' },
    skipWrap: { width: 44, alignItems: 'flex-end' },
    skip: { color: c.textMuted, fontSize: 14, fontWeight: '700' },
    track: { height: 6, borderRadius: 3, backgroundColor: c.border, overflow: 'hidden' },
    fill: { height: 6, borderRadius: 3, backgroundColor: c.primary },
    body: { paddingHorizontal: 20, paddingTop: 22, paddingBottom: 28 },
    title: { color: c.text, fontSize: 30, fontWeight: '800', letterSpacing: -0.7, lineHeight: 36 },
    subtitle: { color: c.textMuted, fontSize: 16, lineHeight: 23 },
    footer: { paddingHorizontal: 20, paddingTop: 12, gap: 10, backgroundColor: c.bg },
    choice: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16, borderRadius: radius.lg, backgroundColor: c.surface, borderWidth: 2, borderColor: c.border },
    choiceCompact: { flexDirection: 'column', alignItems: 'flex-start', minHeight: 124, justifyContent: 'space-between' },
    choiceOn: { borderColor: c.primary, backgroundColor: c.primarySoft },
    choiceIcon: { width: 44, height: 44, borderRadius: 14, backgroundColor: c.surfaceAlt, alignItems: 'center', justifyContent: 'center' },
    choiceTitle: { color: c.text, fontSize: 17, fontWeight: '800' },
    choiceSub: { color: c.textMuted, fontSize: 13, lineHeight: 18 },
    tick: { width: 26, height: 26, borderRadius: 13, borderWidth: 2, borderColor: c.textFaint, alignItems: 'center', justifyContent: 'center' },
    cornerTick: { position: 'absolute', top: 12, right: 12, width: 24, height: 24, borderRadius: 12, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center' },
    unit: { flexDirection: 'row', alignSelf: 'center', backgroundColor: c.surfaceAlt, borderRadius: 999, padding: 4 },
    unitItem: { paddingHorizontal: 22, paddingVertical: 8, borderRadius: 999 },
    unitOn: { backgroundColor: c.surface, ...t.card },
    unitText: { color: c.textMuted, fontWeight: '800', fontSize: 14 },
    unitTextOn: { color: c.text },
    rulerValue: { color: c.text, fontSize: 56, fontWeight: '900', letterSpacing: -2, textAlign: 'center' },
    tickLabel: { position: 'absolute', top: 0, width: 40, textAlign: 'center', color: c.textMuted, fontSize: 12, fontWeight: '700' },
    needle: { position: 'absolute', bottom: 0, width: 4, height: 54, borderRadius: 2, backgroundColor: c.lime },
    gauge: { flexDirection: 'row', height: 14, borderRadius: 7, overflow: 'hidden' },
    marker: { position: 'absolute', top: 12, left: 0 },
    band: { color: c.textMuted, fontSize: 11, fontWeight: '700', textAlign: 'center', marginTop: 10 },
    digitLabel: { color: c.textMuted, fontSize: 12, fontWeight: '800', letterSpacing: 0.6, textTransform: 'uppercase' },
    digit: { height: 64, borderRadius: radius.md, borderWidth: 2, borderColor: c.border, backgroundColor: c.surface, color: c.text, fontSize: 26, fontWeight: '800', textAlign: 'center' },
    why: { flexDirection: 'row', gap: 8, alignItems: 'flex-start', backgroundColor: c.surfaceAlt, borderRadius: 14, padding: 12 },
    whyText: { flex: 1, color: c.textMuted, fontSize: 13, lineHeight: 19 },
    benefit: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
    benefitIcon: { width: 36, height: 36, borderRadius: 12, backgroundColor: c.primarySoft, alignItems: 'center', justifyContent: 'center' },
    benefitTitle: { color: c.text, fontSize: 15, fontWeight: '800' },
    benefitBody: { color: c.textMuted, fontSize: 13, lineHeight: 19, marginTop: 1 },
  });
});
