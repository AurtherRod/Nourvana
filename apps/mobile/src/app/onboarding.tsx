import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useRef, useState } from 'react';
import { Animated, Dimensions, Easing, FlatList, Linking, Pressable, StyleSheet, Text, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { saveStepGoal } from '../home/stepGoal';
import { ONBOARDING_PAGES } from '../onboarding/content';
import { expoNotificationPermission } from '../onboarding/notifications';
import { useOnboarding } from '../onboarding/OnboardingContext';
import { requestOnboardingPermissions, STEP_PERMISSION_EXPLANATION } from '../onboarding/permissions';
import { getStepPermissionRequester } from '../onboarding/providers';
import { Banner, Button, tap, type IconName } from '../ui/kit';
import { radius } from '../ui/theme';
import { makeStyles, useTheme } from '../ui/ThemeContext';

const { width: W } = Dimensions.get('window');

const LEVELS: Array<{ key: string; icon: IconName; title: string; body: string; goal: number }> = [
  { key: 'sedentary', icon: 'cafe', title: 'Just starting', body: 'Mostly sitting, little exercise', goal: 5000 },
  { key: 'light', icon: 'walk', title: 'Lightly active', body: 'Exercise 1-3 days a week', goal: 7000 },
  { key: 'moderate', icon: 'bicycle', title: 'Moderately active', body: 'Exercise 3-5 days a week', goal: 9000 },
  { key: 'very', icon: 'barbell', title: 'Very active', body: 'Exercise 6-7 days a week', goal: 12000 },
  { key: 'athlete', icon: 'trophy', title: 'Athlete', body: 'Physical job or daily training', goal: 15000 },
];

type Slide =
  | { kind: 'intro'; index: number }
  | { kind: 'level' }
  | { kind: 'permissions' };

const SLIDES: Slide[] = [
  ...ONBOARDING_PAGES.map((_, index): Slide => ({ kind: 'intro', index })),
  { kind: 'level' },
  { kind: 'permissions' },
];

const PAGE_CHIPS: Array<Array<{ icon: IconName; text: string }>> = [
  [{ icon: 'trophy', text: 'Rewards' }, { icon: 'flame', text: '7-day streak' }],
  [{ icon: 'footsteps', text: '8,420 steps' }, { icon: 'pulse', text: 'Auto sync' }],
  [{ icon: 'flash', text: '+8 coins' }, { icon: 'speedometer', text: 'Daily cap 10' }],
  [{ icon: 'gift', text: 'Vouchers' }, { icon: 'cafe', text: 'Free coffee' }],
];

function IntroArt({ icon, chips, index, scrollX }: { icon: IconName; chips: Array<{ icon: IconName; text: string }>; index: number; scrollX: Animated.Value }) {
  const st = useStyles();
  const t = useTheme();
  const float = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(float, { toValue: 1, duration: 1800, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(float, { toValue: 0, duration: 1800, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [float]);
  const up = float.interpolate({ inputRange: [0, 1], outputRange: [0, -10] });
  const down = float.interpolate({ inputRange: [0, 1], outputRange: [0, 8] });
  const range = [(index - 1) * W, index * W, (index + 1) * W];
  // Parallax: the icon drifts slower than the page, chips drift faster.
  const coreX = scrollX.interpolate({ inputRange: range, outputRange: [W * 0.35, 0, -W * 0.35], extrapolate: 'clamp' });
  const chipX = scrollX.interpolate({ inputRange: range, outputRange: [W * 0.7, 0, -W * 0.7], extrapolate: 'clamp' });
  const scale = scrollX.interpolate({ inputRange: range, outputRange: [0.7, 1, 0.7], extrapolate: 'clamp' });
  return (
    <LinearGradient colors={t.dark ? ['#2E2A44', '#232323'] : ['#E7E0FF', '#F6F4FE']} style={st.art}>
      <View style={st.ring1} />
      <View style={st.ring2} />
      <Animated.View style={{ transform: [{ translateX: coreX }, { translateY: up }, { scale }] }}>
        <LinearGradient colors={t.gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={st.core}>
          <Ionicons name={icon} size={84} color={t.colors.lime} />
        </LinearGradient>
      </Animated.View>
      {chips[0] ? (
        <Animated.View style={[st.floatChip, { top: 40, left: 22, transform: [{ translateX: chipX }, { translateY: down }] }]}>
          <Ionicons name={chips[0].icon} size={16} color={t.colors.onLime} />
          <Text style={st.floatText}>{chips[0].text}</Text>
        </Animated.View>
      ) : null}
      {chips[1] ? (
        <Animated.View style={[st.floatChip, st.floatChipAlt, { bottom: 36, right: 22, transform: [{ translateX: chipX }, { translateY: up }] }]}>
          <Ionicons name={chips[1].icon} size={16} color={t.colors.white} />
          <Text style={[st.floatText, { color: t.colors.white }]}>{chips[1].text}</Text>
        </Animated.View>
      ) : null}
    </LinearGradient>
  );
}

function LevelCard({ item, selected, onPress }: { item: (typeof LEVELS)[number]; selected: boolean; onPress: () => void }) {
  const st = useStyles();
  const t = useTheme();
  const scale = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!selected) return;
    Animated.sequence([
      Animated.timing(scale, { toValue: 1.03, duration: 110, useNativeDriver: true }),
      Animated.spring(scale, { toValue: 1, friction: 5, useNativeDriver: true }),
    ]).start();
  }, [selected, scale]);
  return (
    <Animated.View style={{ transform: [{ scale }] }}>
      <Pressable onPress={onPress} style={[st.level, selected && st.levelOn]} accessibilityRole="radio" accessibilityState={{ selected }}>
        <View style={[st.levelIcon, selected && { backgroundColor: t.colors.lime }]}>
          <Ionicons name={item.icon} size={22} color={selected ? t.colors.onLime : t.colors.lime} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={st.levelTitle}>{item.title}</Text>
          <Text style={st.levelBody}>{item.body}</Text>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={st.levelGoal}>{item.goal.toLocaleString()}</Text>
          <Text style={st.levelGoalLabel}>steps/day</Text>
        </View>
        {selected ? <Ionicons name="checkmark-circle" size={22} color={t.colors.primary} /> : <View style={st.radio} />}
      </Pressable>
    </Animated.View>
  );
}

function PermissionRow({ icon, title, body }: { icon: IconName; title: string; body: string }) {
  const st = useStyles();
  const t = useTheme();
  return (
    <View style={st.perm}>
      <View style={st.permIcon}>
        <Ionicons name={icon} size={22} color={t.colors.lime} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={st.permTitle}>{title}</Text>
        <Text style={st.permBody}>{body}</Text>
      </View>
    </View>
  );
}

export default function OnboardingScreen() {
  const { complete } = useOnboarding();
  const st = useStyles();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const listRef = useRef<FlatList<Slide>>(null);
  const scrollX = useRef(new Animated.Value(0)).current;
  const progress = useRef(new Animated.Value(1 / SLIDES.length)).current;
  const [step, setStep] = useState(0);
  const [level, setLevel] = useState<string>('light');
  const [busy, setBusy] = useState(false);
  const [denied, setDenied] = useState(false);

  const lastIndex = SLIDES.length - 1;
  const onPermissions = step === lastIndex;

  useEffect(() => {
    Animated.timing(progress, { toValue: (step + 1) / SLIDES.length, duration: 350, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
  }, [step, progress]);

  const goTo = (i: number) => {
    const clamped = Math.max(0, Math.min(lastIndex, i));
    listRef.current?.scrollToOffset({ offset: clamped * W, animated: true });
    setStep(clamped);
  };

  const onMomentumEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const i = Math.round(e.nativeEvent.contentOffset.x / W);
    if (i !== step) {
      setStep(i);
      tap();
    }
  };

  const request = async () => {
    setBusy(true);
    try {
      const outcome = await requestOnboardingPermissions({
        steps: getStepPermissionRequester(),
        notifications: expoNotificationPermission,
      });
      if (outcome.showStepDeniedExplanation) setDenied(true);
      else await finish();
    } finally {
      setBusy(false);
    }
  };

  const finish = async () => {
    const chosen = LEVELS.find((l) => l.key === level);
    if (chosen) await saveStepGoal(chosen.goal);
    await complete();
  };

  const levelIndex = ONBOARDING_PAGES.length;
  const barWidth = progress.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] });

  const renderSlide = ({ item, index }: { item: Slide; index: number }) => {
    if (item.kind === 'intro') {
      const page = ONBOARDING_PAGES[item.index]!;
      return (
        <View style={{ width: W, flex: 1 }}>
          <IntroArt icon={page.icon as IconName} chips={PAGE_CHIPS[item.index] ?? []} index={index} scrollX={scrollX} />
          <View style={st.textBlock}>
            <Text style={st.eyebrow}>{page.eyebrow.toUpperCase()}</Text>
            <Text style={st.title}>{page.title}</Text>
            <Text style={st.text}>{page.body}</Text>
          </View>
        </View>
      );
    }
    if (item.kind === 'level') {
      return (
        <View style={[st.formPage, { width: W }]}>
          <Text style={st.formTitle}>How active are you?</Text>
          <Text style={st.text}>We use this to suggest your daily step target. You can change it any time.</Text>
          <View style={{ gap: 10, marginTop: 8 }}>
            {LEVELS.map((l) => (
              <LevelCard
                key={l.key}
                item={l}
                selected={level === l.key}
                onPress={() => {
                  tap();
                  setLevel(l.key);
                }}
              />
            ))}
          </View>
        </View>
      );
    }
    return (
      <View style={[st.formPage, { width: W }]}>
        <View style={st.shield}>
          <Ionicons name="shield-checkmark" size={40} color={t.colors.lime} />
        </View>
        <Text style={st.formTitle}>Last step: permissions</Text>
        <Text style={st.text}>Allow access to your step data and notifications so you can start earning right away.</Text>
        <PermissionRow icon="footsteps" title="Step data" body="Counts your daily steps so we can turn them into coins." />
        <PermissionRow icon="notifications" title="Notifications" body="Coins earned, reward updates and gentle reminders." />
        {denied ? <Banner tone="amber" text={STEP_PERMISSION_EXPLANATION} icon="footsteps-outline" /> : null}
      </View>
    );
  };

  return (
    <View style={st.screen}>
      <View style={[st.topBar, { paddingTop: insets.top + 10 }]}>
        <Pressable
          onPress={() => goTo(step - 1)}
          hitSlop={12}
          accessibilityLabel="Back"
          style={[st.topBtn, { opacity: step > 0 ? 1 : 0 }]}
          disabled={step === 0}
        >
          <Ionicons name="chevron-back" size={20} color={t.colors.lime} />
        </Pressable>
        <View style={st.track}>
          <Animated.View style={[st.fill, { width: barWidth }]} />
        </View>
        <Text style={st.count}>
          {step + 1}/{SLIDES.length}
        </Text>
      </View>

      <Animated.FlatList
        ref={listRef as never}
        data={SLIDES}
        keyExtractor={(_, i) => String(i)}
        horizontal
        pagingEnabled
        bounces={false}
        showsHorizontalScrollIndicator={false}
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { x: scrollX } } }], { useNativeDriver: false })}
        scrollEventThrottle={16}
        onMomentumScrollEnd={onMomentumEnd}
        renderItem={renderSlide as never}
        getItemLayout={(_, i) => ({ length: W, offset: W * i, index: i })}
        style={{ flex: 1 }}
      />

      <View style={st.dots}>
        {SLIDES.map((_, i) => {
          const w = scrollX.interpolate({ inputRange: [(i - 1) * W, i * W, (i + 1) * W], outputRange: [8, 28, 8], extrapolate: 'clamp' });
          const o = scrollX.interpolate({ inputRange: [(i - 1) * W, i * W, (i + 1) * W], outputRange: [0.35, 1, 0.35], extrapolate: 'clamp' });
          return <Animated.View key={i} style={[st.dot, { width: w, opacity: o }]} />;
        })}
      </View>

      <View style={[st.footer, { paddingBottom: insets.bottom + 16 }]}>
        {!onPermissions ? (
          <View style={{ flexDirection: 'row', gap: 12 }}>
            {step < levelIndex ? (
              <Button title="Skip" variant="outline" style={{ flex: 1 }} onPress={() => goTo(levelIndex)} />
            ) : null}
            <Button
              title={step === 0 ? 'Get started' : 'Continue'}
              variant="dark"
              icon="arrow-forward"
              style={{ flex: 1.6 }}
              onPress={() => goTo(step + 1)}
            />
          </View>
        ) : denied ? (
          <>
            <Button title="Open settings" icon="settings-outline" onPress={() => void Linking.openSettings()} />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Button title="Try again" variant="lime" style={{ flex: 1 }} loading={busy} onPress={() => void request()} />
              <Button title="Continue without step access" variant="outline" small style={{ flex: 1.5 }} onPress={() => void finish()} />
            </View>
          </>
        ) : (
          <Button title="Allow permissions" variant="lime" icon="lock-open-outline" loading={busy} onPress={() => void request()} />
        )}
      </View>
    </View>
  );
}

const useStyles = makeStyles((t) => {
  const c = t.colors;
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.bg },
    topBar: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingBottom: 10 },
    topBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: t.dark ? 'rgba(255,255,255,0.08)' : 'rgba(35,35,35,0.85)' },
    track: { flex: 1, height: 8, borderRadius: 4, backgroundColor: t.dark ? 'rgba(255,255,255,0.12)' : 'rgba(35,35,35,0.1)', overflow: 'hidden' },
    fill: { height: 8, borderRadius: 4, backgroundColor: c.primary },
    count: { color: c.text, fontWeight: '800', fontSize: 15, minWidth: 34, textAlign: 'right' },
    art: { flex: 1, minHeight: 260, alignItems: 'center', justifyContent: 'center', overflow: 'hidden', marginHorizontal: 16, borderRadius: 32 },
    ring1: { position: 'absolute', width: 280, height: 280, borderRadius: 140, borderWidth: 1.5, borderColor: t.dark ? 'rgba(179,160,255,0.25)' : 'rgba(114,84,243,0.18)' },
    ring2: { position: 'absolute', width: 400, height: 400, borderRadius: 200, borderWidth: 1, borderColor: t.dark ? 'rgba(179,160,255,0.12)' : 'rgba(114,84,243,0.1)' },
    core: { width: 156, height: 156, borderRadius: 52, alignItems: 'center', justifyContent: 'center', transform: [{ rotate: '-8deg' }], shadowColor: c.primary, shadowOpacity: 0.5, shadowRadius: 26, shadowOffset: { width: 0, height: 14 }, elevation: 12 },
    floatChip: { position: 'absolute', flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: c.lime, paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.pill },
    floatChipAlt: { backgroundColor: c.primary },
    floatText: { fontWeight: '800', fontSize: 13, color: c.onLime },
    textBlock: { paddingHorizontal: 28, paddingTop: 22, paddingBottom: 6, alignItems: 'center', gap: 8 },
    eyebrow: { color: c.primary, fontWeight: '800', fontSize: 12, letterSpacing: 1.4 },
    title: { color: c.text, fontSize: 28, fontWeight: '900', textAlign: 'center', letterSpacing: -0.5 },
    text: { color: c.textMuted, fontSize: 15, lineHeight: 22, textAlign: 'center' },
    formPage: { paddingHorizontal: 22, paddingTop: 12, gap: 10 },
    formTitle: { color: c.text, fontSize: 28, fontWeight: '900', textAlign: 'center', letterSpacing: -0.5 },
    shield: { alignSelf: 'center', width: 84, height: 84, borderRadius: 28, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center', transform: [{ rotate: '-8deg' }], marginBottom: 6 },
    level: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: c.surface, borderRadius: radius.lg, padding: 12, ...t.card, borderWidth: 2, borderColor: 'transparent' },
    levelOn: { borderColor: c.primary },
    levelIcon: { width: 44, height: 44, borderRadius: 14, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center' },
    levelTitle: { color: c.text, fontSize: 16, fontWeight: '800' },
    levelBody: { color: c.textMuted, fontSize: 12, marginTop: 2 },
    levelGoal: { color: c.text, fontSize: 15, fontWeight: '800' },
    levelGoalLabel: { color: c.textMuted, fontSize: 10, fontWeight: '600' },
    radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: c.textMuted, opacity: 0.4 },
    perm: { flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: c.surface, padding: 14, borderRadius: radius.lg, ...t.card },
    permIcon: { width: 44, height: 44, borderRadius: 14, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center' },
    permTitle: { fontSize: 16, fontWeight: '800', color: c.text },
    permBody: { fontSize: 13, color: c.textMuted, marginTop: 2 },
    dots: { flexDirection: 'row', alignSelf: 'center', gap: 6, paddingVertical: 10 },
    dot: { height: 8, borderRadius: 4, backgroundColor: c.primary },
    footer: { paddingHorizontal: 22, paddingTop: 6, gap: 12 },
  });
});
