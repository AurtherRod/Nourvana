import { DailyStatsResponseSchema, ProfileSchema, SummaryStatsResponseSchema, WalletSchema } from '@fitbro/shared';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { LinearGradient } from 'expo-linear-gradient';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useAuth } from '../../auth/AuthContext';
import { useTodaySteps } from '../../health';
import type { HealthSourceAdapter } from '../../health';
import { coinsEarnedOn, remainingDailyCap, utcDateString } from '../../home/dailyCap';
import { fillDays, lastNDaysRange } from '../../stats/range';
import { StatsChart } from '../../stats/StatsChart';
import { getHealthAdapter } from '../../sync/runtime';
import { ErrorText } from '../../ui/components';
import { useLoadOnFocus } from '../../ui/hooks';
import { DEFAULT_STEP_GOAL, hasCelebratedToday, loadStepGoal, markCelebratedToday, saveStepGoal } from '../../home/stepGoal';
import { ActivityRow, Missions, WeekStrip, type Mission } from '../../home/HomeSections';
import { AnimatedNumber } from '../../ui/AnimatedNumber';
import { Hairline, PressableScale, Pulse, Shine, SplitText } from '../../ui/bits';
import { Celebration } from '../../ui/Celebration';
import { FadeIn } from '../../ui/FadeIn';
import { GoalWheel } from '../../ui/GoalWheel';
import { Card, CoinAmount, ProgressRing, Screen, SectionTitle, StatTile, tap } from '../../ui/kit';
import { compact } from '../../ui/theme';
import { makeStyles, useTheme } from '../../ui/ThemeContext';

function greeting(d: Date): string {
  const h = d.getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

function motivation(earned: number, cap: number, remaining: number): { title: string; body: string } {
  if (cap > 0 && remaining === 0) return { title: 'Daily max reached! 🎉', body: 'You earned every coin available today. Come back tomorrow for more.' };
  if (earned === 0) return { title: 'Let’s get moving', body: 'Your first coins of the day are just a short walk away.' };
  if (remaining <= 2) return { title: 'Almost there!', body: `Only ${remaining} more coin${remaining === 1 ? '' : 's'} until today’s max.` };
  return { title: 'Great pace today', body: `${remaining} coins still up for grabs. Keep it going!` };
}


export default function HomeScreen() {
  const { api } = useAuth();
  const router = useRouter();
  const st = useStyles();
  const t = useTheme();
  const c = t.colors;
  const [adapter, setAdapter] = useState<HealthSourceAdapter | null>(null);
  useEffect(() => {
    let cancelled = false;
    void getHealthAdapter().then((a) => !cancelled && setAdapter(a));
    return () => {
      cancelled = true;
    };
  }, []);
  const steps = useTodaySteps(adapter);

  const load = useCallback(async () => {
    const now = new Date();
    const today = utcDateString(now);
    const range = lastNDaysRange(now, 7);
    const [wallet, stats, summary, profile] = await Promise.all([
      api.get('/wallet', { schema: WalletSchema }),
      api.get(`/stats/daily?from=${range.from}&to=${range.to}`, { schema: DailyStatsResponseSchema }),
      api.get('/stats/summary', { schema: SummaryStatsResponseSchema }),
      api.get('/profile', { schema: ProfileSchema }),
    ]);
    const earned = coinsEarnedOn(stats, today);
    return {
      earned,
      remaining: remainingDailyCap(wallet.dailyCap, earned),
      dailyCap: wallet.dailyCap,
      balance: wallet.balance,
      streak: summary.currentStreakDays,
      days: fillDays(range, stats),
      name: profile.displayName,
    };
  }, [api]);
  const { data, error, loading, reload } = useLoadOnFocus(load);

  const [goal, setGoal] = useState(DEFAULT_STEP_GOAL);
  const [wheelOpen, setWheelOpen] = useState(false);
  const [celebrate, setCelebrate] = useState(false);
  useEffect(() => {
    void loadStepGoal().then(setGoal);
  }, []);
  const msg = motivation(data?.earned ?? 0, data?.dailyCap ?? 0, data?.remaining ?? 0);
  const firstName = data?.name.split(' ')[0];
  // Live device count when available; otherwise today's steps already synced to the server.
  const syncedSteps = data?.days[data.days.length - 1]?.acceptedSteps ?? null;
  const todaySteps = steps === null ? syncedSteps : syncedSteps === null ? steps : Math.max(steps, syncedSteps);
  const progress = todaySteps !== null && goal > 0 ? todaySteps / goal : 0;
  const goalReached = todaySteps !== null && todaySteps >= goal;
  const missions: Mission[] = [
    { icon: 'walk', title: 'Warm-up: 2,000 steps', progressLabel: `${Math.min(todaySteps ?? 0, 2000).toLocaleString()} / 2,000`, value: (todaySteps ?? 0) / 2000 },
    { icon: 'flag', title: `Reach your ${compact(goal)} target`, progressLabel: `${Math.round(Math.min(1, progress) * 100)}%`, value: progress },
    { icon: 'flash', title: 'Earn your daily coins', progressLabel: `${data?.earned ?? 0} / ${data?.dailyCap ?? 0}`, value: data && data.dailyCap > 0 ? data.earned / data.dailyCap : 0 },
  ];
  useEffect(() => {
    if (!goalReached) return;
    const now = new Date();
    void hasCelebratedToday(now).then((done) => {
      if (done) return;
      void markCelebratedToday(now);
      setCelebrate(true);
    });
  }, [goalReached]);

  return (
    <Screen refreshing={loading} onRefresh={() => void reload()}>
      <View style={st.header}>
        <View style={{ flex: 1 }}>
          <SplitText key={firstName ?? 'there'} text={`Hi, ${firstName ?? 'there'}`} style={st.hi} />
          <Text style={st.sub}>{greeting(new Date())}. It’s time to challenge your limits.</Text>
        </View>
      </View>


      <ErrorText error={error} />

      <View>
        <View style={st.hero}>
          <LinearGradient colors={['#000000', '#0B0B0D', '#16161A']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
          <Shine opacity={0.1} />
          <Hairline colors={t.chroma} height={3} style={{ position: 'absolute', top: 0, left: 0, right: 0 }} />
          <View style={st.heroTop}>
            <Pulse>
              <Ionicons name="walk" size={22} color={c.lime} />
            </Pulse>
            <Text style={st.heroTitle}>Today’s Challenge</Text>
            <View style={{ flex: 1 }} />
            <CoinAmount value={data?.balance ?? '–'} color="#FFFFFF" />
          </View>
          <View style={st.heroBody}>
            <ProgressRing size={168} stroke={14} progress={progress} trackColor="rgba(255,255,255,0.12)">
              <Ionicons name="footsteps" size={20} color={c.primaryLight} />
              {todaySteps === null ? <Text style={st.steps}>–</Text> : <AnimatedNumber value={todaySteps} style={st.steps} />}
              <Text style={st.stepsLabel}>steps today</Text>
            </ProgressRing>
            <View style={{ flex: 1, gap: 14 }}>
              <Pressable
                onPress={() => {
                  tap();
                  setWheelOpen(true);
                }}
                style={({ pressed }) => [st.goalChip, pressed && { opacity: 0.7 }]}
                accessibilityRole="button"
                accessibilityLabel="Change daily step target"
              >
                <Ionicons name={goalReached ? 'checkmark-circle' : 'flag'} size={16} color={c.lime} />
                <Text style={st.goalText}>Target {goal.toLocaleString()}</Text>
                <Ionicons name="chevron-down" size={14} color="#B4B4B8" />
              </Pressable>
              <View>
                <Text style={st.heroStatValue}>
                  {data?.earned ?? '–'}
                  <Text style={st.heroStatOf}> / {data?.dailyCap ?? '–'}</Text>
                </Text>
                <Text style={st.heroStatLabel}>coins earned</Text>
              </View>
              <View>
                <Text style={[st.heroStatValue, { color: c.lime }]}>{data?.remaining ?? '–'}</Text>
                <Text style={st.heroStatLabel}>coins left today</Text>
              </View>
            </View>
          </View>
          <View style={st.motivation}>
            <Text style={st.motivationTitle}>{msg.title}</Text>
            <Text style={st.motivationBody}>{msg.body}</Text>
          </View>
        </View>
      </View>

      <FadeIn delay={120}>
        <ActivityRow steps={todaySteps} />
      </FadeIn>
      <FadeIn delay={200}>
        <View style={{ flexDirection: 'row', gap: 12 }}>
          <StatTile icon="flame" label="Day streak" value={data?.streak ?? '–'} color={c.onLime} bg={c.lime} />
          <StatTile icon="flash" label="Coins left" value={data?.remaining ?? '–'} color={c.white} bg={c.primary} />
          <StatTile icon="flag" label="Target" value={compact(goal)} color={c.white} bg={c.primaryDark} />
        </View>
      </FadeIn>
      <FadeIn delay={280}>
        <SectionTitle title="Daily missions" />
        <Missions items={missions} />
      </FadeIn>
      <FadeIn delay={360}>
        <SectionTitle title="Target streak" />
        {data ? <WeekStrip days={data.days} goal={goal} todaySteps={todaySteps} /> : <Card><View style={{ height: 60 }} /></Card>}
      </FadeIn>
      <FadeIn delay={440}>
        <SectionTitle title="This week" />
        <Card>{data ? <StatsChart days={data.days} height={110} /> : <View style={{ height: 154 }} />}</Card>
      </FadeIn>

      <PressableScale onPress={() => router.push('/marketplace')} style={[st.promo, { overflow: 'hidden' }]}>
        <Shine every={2600} opacity={0.3} />
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={st.promoTitle}>Treat yourself</Text>
          <Text style={st.promoBody}>Turn your coins into vouchers and rewards in the marketplace.</Text>
        </View>
        <View style={st.promoIcon}>
          <Ionicons name="gift" size={30} color={c.onLime} />
        </View>
      </PressableScale>
      <GoalWheel
        visible={wheelOpen}
        value={goal}
        onCancel={() => setWheelOpen(false)}
        onSave={(g) => {
          setGoal(g);
          void saveStepGoal(g);
          setWheelOpen(false);
        }}
      />
      <Celebration visible={celebrate} goal={goal} onClose={() => setCelebrate(false)} />
    </Screen>
  );
}

const useStyles = makeStyles((t) => {
  const c = t.colors;
  return StyleSheet.create({
    header: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    hi: { color: c.primary, fontSize: 24, fontWeight: '800', letterSpacing: -0.3 },
    sub: { color: c.text, fontSize: 13, fontWeight: '600', marginTop: 2 },
    goalChip: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', backgroundColor: 'rgba(255,255,255,0.1)', borderRadius: 14, paddingVertical: 6, paddingHorizontal: 10 },
    goalText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
    hero: { backgroundColor: '#000000', borderWidth: 1, borderColor: '#26262C', borderRadius: 26, padding: 18, gap: 16, overflow: 'hidden' },
    heroTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    heroTitle: { color: c.lime, fontSize: 17, fontWeight: '800' },
    heroBody: { flexDirection: 'row', alignItems: 'center', gap: 18 },
    steps: { color: '#FFFFFF', fontSize: 32, fontWeight: '900', letterSpacing: -1, marginTop: 2 },
    stepsLabel: { color: '#B4B4B8', fontSize: 12, fontWeight: '600' },
    heroStatValue: { color: '#FFFFFF', fontSize: 30, fontWeight: '900', letterSpacing: -0.8 },
    heroStatOf: { color: '#7C7C82', fontSize: 18, fontWeight: '700' },
    heroStatLabel: { color: '#B4B4B8', fontSize: 12, fontWeight: '600' },
    motivation: { backgroundColor: '#2F2B45', borderRadius: 16, padding: 14, gap: 2 },
    motivationTitle: { color: '#FFFFFF', fontWeight: '800', fontSize: 15 },
    motivationBody: { color: '#C9C2F5', fontSize: 13, lineHeight: 18 },
    promo: { flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: t.dark ? c.surface : c.primary, borderRadius: 24, padding: 18, ...(t.dark ? t.card : null) },
    promoTitle: { color: '#FFFFFF', fontSize: 18, fontWeight: '800' },
    promoBody: { color: '#EDE8FF', fontSize: 13, lineHeight: 18 },
    promoIcon: { width: 58, height: 58, borderRadius: 20, backgroundColor: c.lime, alignItems: 'center', justifyContent: 'center', transform: [{ rotate: '-8deg' }] },
  });
});
