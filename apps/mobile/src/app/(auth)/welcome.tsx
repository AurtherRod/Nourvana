import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, ScrollView, StyleSheet, Text, View, useWindowDimensions, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '../../ui/kit';
import { BrandMark } from '../../ui/nv';
import { TIER_COLORS } from '../../ui/theme';
import { makeStyles, useTheme } from '../../ui/ThemeContext';

type Slide = { key: string; eyebrow: string; title: string; body: string };
const SLIDES: readonly Slide[] = [
  { key: 'move', eyebrow: 'Move', title: 'Your healthy day,\nrewarded', body: 'Steps, less screen time and keeping your own limits all turn into points.' },
  { key: 'streak', eyebrow: 'Stay consistent', title: 'Streaks multiply\nyour points', body: 'Log every day for up to 2.5x points. Miss a day and it gently resets.' },
  { key: 'rise', eyebrow: 'Rise', title: 'Unlock better\npartner rewards', body: 'Climb from Nour to Rise, Flow and Nirvana. Tiers are earned, never bought.' },
];

/** Animated illustration per slide, built from shapes so it scales with the theme. */
function Art({ slide, active }: { slide: string; active: boolean }) {
  const st = useStyles();
  const { colors: c } = useTheme();
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!active) return;
    v.setValue(0);
    Animated.timing(v, { toValue: 1, duration: 900, easing: Easing.out(Easing.back(1.4)), useNativeDriver: true }).start();
  }, [active, v]);
  const pop = (delay: number) => ({
    opacity: v.interpolate({ inputRange: [0, Math.min(0.99, delay + 0.01), 1], outputRange: [0, 0, 1] }),
    transform: [{ scale: v.interpolate({ inputRange: [0, Math.min(0.99, delay + 0.01), 1], outputRange: [0.6, 0.6, 1] }) }],
  });
  if (slide === 'move') {
    return (
      <View style={st.art}>
        <View style={[st.ring, { borderColor: c.primary }]}>
          <Text style={st.ringNum}>1,240</Text>
          <Text style={st.ringLabel}>points today</Text>
        </View>
        <Animated.View style={[st.chip, { top: 18, left: 8 }, pop(0.1)]}>
          <Ionicons name="footsteps" size={16} color={c.primary} />
          <Text style={st.chipText}>+800 steps</Text>
        </Animated.View>
        <Animated.View style={[st.chip, { top: 96, right: 0 }, pop(0.3)]}>
          <Ionicons name="phone-portrait-outline" size={16} color={c.highlight} />
          <Text style={st.chipText}>+240 screen</Text>
        </Animated.View>
        <Animated.View style={[st.chip, { bottom: 14, left: 26 }, pop(0.5)]}>
          <Ionicons name="shield-checkmark" size={16} color={c.lime} />
          <Text style={st.chipText}>+150 discipline</Text>
        </Animated.View>
      </View>
    );
  }
  if (slide === 'streak') {
    const days = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
    return (
      <View style={st.art}>
        <Animated.View style={[st.flame, pop(0)]}>
          <Ionicons name="flame" size={64} color="#FFFFFF" />
        </Animated.View>
        <Text style={st.streakNum}>1.35x</Text>
        <View style={st.week}>
          {days.map((d, i) => (
            <Animated.View key={i} style={[st.day, i < 5 && { backgroundColor: c.lime, borderColor: c.lime }, pop(0.08 * i)]}>
              {i < 5 ? <Ionicons name="checkmark" size={14} color="#FFFFFF" /> : <Text style={st.dayText}>{d}</Text>}
            </Animated.View>
          ))}
        </View>
      </View>
    );
  }
  return (
    <View style={[st.art, { justifyContent: 'flex-end', gap: 10, flexDirection: 'row', alignItems: 'flex-end' }]}>
      {(['nour', 'rise', 'flow', 'nirvana'] as const).map((t, i) => (
        <Animated.View key={t} style={[st.step, { height: 70 + i * 38, backgroundColor: TIER_COLORS[t].bg }, pop(0.12 * i)]}>
          <Ionicons name={i === 3 ? 'diamond' : 'leaf'} size={20} color={TIER_COLORS[t].fg} />
          <Text style={[st.stepText, { color: TIER_COLORS[t].fg }]}>{t[0]!.toUpperCase() + t.slice(1)}</Text>
        </Animated.View>
      ))}
    </View>
  );
}

/** Landing: swipeable value carousel, then invite, waitlist or log in. */
export default function WelcomeScreen() {
  const router = useRouter();
  const st = useStyles();
  const { colors: c } = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const scroller = useRef<ScrollView>(null);
  const x = useRef(new Animated.Value(0)).current;
  const [index, setIndex] = useState(0);
  const last = index === SLIDES.length - 1;

  // Gentle auto-advance until the member interacts.
  const touched = useRef(false);
  useEffect(() => {
    if (touched.current || last) return;
    const id = setTimeout(() => scroller.current?.scrollTo({ x: (index + 1) * width, animated: true }), 4500);
    return () => clearTimeout(id);
  }, [index, last, width]);

  const onEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => setIndex(Math.round(e.nativeEvent.contentOffset.x / width));

  return (
    <View style={[st.screen, { paddingTop: insets.top + 12, paddingBottom: insets.bottom + 16 }]}>
      <View style={st.top}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <BrandMark size={36} />
          <Text style={st.brand}>Nourvana Club</Text>
        </View>
        <Text style={st.login} onPress={() => router.push('/login')}>
          Log in
        </Text>
      </View>

      <Animated.ScrollView
        ref={scroller}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onScrollBeginDrag={() => (touched.current = true)}
        onMomentumScrollEnd={onEnd}
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { x } } }], { useNativeDriver: true })}
        scrollEventThrottle={16}
        style={{ flex: 1 }}
      >
        {SLIDES.map((s, i) => (
          <View key={s.key} style={{ width, paddingHorizontal: 24, justifyContent: 'center', gap: 28 }}>
            <Art slide={s.key} active={index === i} />
            <View style={{ gap: 10 }}>
              <Text style={st.eyebrow}>{s.eyebrow}</Text>
              <Text style={st.title}>{s.title}</Text>
              <Text style={st.body}>{s.body}</Text>
            </View>
          </View>
        ))}
      </Animated.ScrollView>

      <View style={st.dots}>
        {SLIDES.map((s, i) => {
          const range = [(i - 1) * width, i * width, (i + 1) * width];
          return (
            <Animated.View
              key={s.key}
              style={[
                st.dot,
                {
                  opacity: x.interpolate({ inputRange: range, outputRange: [0.3, 1, 0.3], extrapolate: 'clamp' }),
                  transform: [{ scaleX: x.interpolate({ inputRange: range, outputRange: [1, 2.6, 1], extrapolate: 'clamp' }) }],
                  backgroundColor: c.primary,
                },
              ]}
            />
          );
        })}
      </View>

      <View style={{ gap: 12, paddingHorizontal: 24 }}>
        <Button title="I have an invite code" icon="key-outline" onPress={() => router.push('/register')} />
        <Button title="Join the waitlist" variant="secondary" icon="mail-outline" onPress={() => router.push('/waitlist')} />
      </View>
    </View>
  );
}

const useStyles = makeStyles((t) => {
  const c = t.colors;
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.bg },
    top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 24 },
    brand: { color: c.text, fontSize: 17, fontWeight: '800' },
    login: { color: c.highlight, fontSize: 15, fontWeight: '800', padding: 6 },
    eyebrow: { color: c.highlight, fontSize: 13, fontWeight: '800', letterSpacing: 1.2, textTransform: 'uppercase' },
    title: { color: c.text, fontSize: 36, fontWeight: '900', letterSpacing: -1, lineHeight: 41 },
    body: { color: c.textMuted, fontSize: 16, lineHeight: 23 },
    art: { height: 260, justifyContent: 'center', alignItems: 'center' },
    ring: { width: 190, height: 190, borderRadius: 95, borderWidth: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: c.surface },
    ringNum: { color: c.text, fontSize: 36, fontWeight: '900', letterSpacing: -1 },
    ringLabel: { color: c.textMuted, fontSize: 12, fontWeight: '700' },
    chip: { position: 'absolute', flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: c.surface, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, ...t.card },
    chipText: { color: c.text, fontWeight: '800', fontSize: 13 },
    flame: { width: 116, height: 116, borderRadius: 40, backgroundColor: c.lime, alignItems: 'center', justifyContent: 'center', transform: [{ rotate: '-6deg' }] },
    streakNum: { color: c.text, fontSize: 30, fontWeight: '900', marginTop: 14 },
    week: { flexDirection: 'row', gap: 8, marginTop: 14 },
    day: { width: 34, height: 34, borderRadius: 17, borderWidth: 2, borderColor: c.border, alignItems: 'center', justifyContent: 'center', backgroundColor: c.surface },
    dayText: { color: c.textMuted, fontWeight: '800', fontSize: 12 },
    step: { width: 66, borderRadius: 18, alignItems: 'center', justifyContent: 'flex-start', paddingTop: 12, gap: 4 },
    stepText: { fontWeight: '800', fontSize: 12 },
    dots: { flexDirection: 'row', justifyContent: 'center', gap: 12, paddingVertical: 18 },
    dot: { width: 8, height: 8, borderRadius: 4 },
  });
});
