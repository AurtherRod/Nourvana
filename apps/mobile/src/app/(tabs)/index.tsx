import { DailyStatsResponseSchema, ProfileSchema, SummaryStatsResponseSchema, WalletSchema } from '@fitbro/shared';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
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
import { Band, Card, CoinAmount, HeaderIcon, ProgressRing, Screen, SectionTitle, StatTile, type IconName } from '../../ui/kit';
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

function QuickAction({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  const st = useStyles();
  const { colors } = useTheme();
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [st.quick, pressed && { opacity: 0.6 }]} accessibilityRole="button">
      <Ionicons name={icon} size={26} color={colors.primary} />
      <Text style={st.quickLabel}>{label}</Text>
    </Pressable>
  );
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

  const progress = data && data.dailyCap > 0 ? data.earned / data.dailyCap : 0;
  const msg = motivation(data?.earned ?? 0, data?.dailyCap ?? 0, data?.remaining ?? 0);
  const firstName = data?.name.split(' ')[0];
  // Live device count when available; otherwise today's steps already synced to the server.
  const todaySteps = steps ?? data?.days[data.days.length - 1]?.acceptedSteps ?? null;

  return (
    <Screen refreshing={loading} onRefresh={() => void reload()}>
      <View style={st.header}>
        <View style={{ flex: 1 }}>
          <Text style={st.hi}>Hi, {firstName ?? 'there'}</Text>
          <Text style={st.sub}>{greeting(new Date())}. It’s time to challenge your limits.</Text>
        </View>
        <HeaderIcon icon="stats-chart" label="Statistics" onPress={() => router.push('/stats')} />
        <HeaderIcon icon="person" label="Profile" onPress={() => router.push('/profile')} />
      </View>

      <View style={st.quickRow}>
        <QuickAction icon="gift" label="Rewards" onPress={() => router.push('/marketplace')} />
        <View style={st.sep} />
        <QuickAction icon="wallet" label="Wallet" onPress={() => router.push('/wallet')} />
        <View style={st.sep} />
        <QuickAction icon="trending-up" label="Progress" onPress={() => router.push('/stats')} />
        <View style={st.sep} />
        <QuickAction icon="settings" label="Settings" onPress={() => router.push('/profile')} />
      </View>

      <ErrorText error={error} />

      <Band style={{ paddingVertical: 22 }}>
        <View style={st.hero}>
          <View style={st.heroTop}>
            <Ionicons name="walk" size={22} color={c.lime} />
            <Text style={st.heroTitle}>Today’s Challenge</Text>
            <View style={{ flex: 1 }} />
            <CoinAmount value={data?.balance ?? '–'} color="#FFFFFF" />
          </View>
          <View style={st.heroBody}>
            <ProgressRing size={168} stroke={14} progress={progress} trackColor="rgba(255,255,255,0.12)">
              <Ionicons name="footsteps" size={20} color={c.primaryLight} />
              <Text style={st.steps}>{todaySteps === null ? '–' : compact(todaySteps)}</Text>
              <Text style={st.stepsLabel}>steps today</Text>
            </ProgressRing>
            <View style={{ flex: 1, gap: 14 }}>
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
      </Band>

      <View style={{ flexDirection: 'row', gap: 12 }}>
        <StatTile icon="flame" label="Day streak" value={data?.streak ?? '–'} color={c.onLime} bg={c.lime} />
        <StatTile icon="flash" label="Balance" value={data?.balance ?? '–'} color={c.white} bg={c.primary} />
        <StatTile icon="speedometer" label="Daily cap" value={data?.dailyCap ?? '–'} color={c.white} bg={c.primaryDark} />
      </View>

      <SectionTitle title="This week" action="See all" onAction={() => router.push('/stats')} />
      <Card>{data ? <StatsChart days={data.days} height={110} /> : <View style={{ height: 154 }} />}</Card>

      <Pressable onPress={() => router.push('/marketplace')} style={({ pressed }) => [st.promo, pressed && { opacity: 0.85 }]}>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={st.promoTitle}>Treat yourself</Text>
          <Text style={st.promoBody}>Turn your coins into vouchers and rewards in the marketplace.</Text>
        </View>
        <View style={st.promoIcon}>
          <Ionicons name="gift" size={30} color={c.onLime} />
        </View>
      </Pressable>
    </Screen>
  );
}

const useStyles = makeStyles((t) => {
  const c = t.colors;
  return StyleSheet.create({
    header: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    hi: { color: c.primary, fontSize: 24, fontWeight: '800', letterSpacing: -0.3 },
    sub: { color: c.text, fontSize: 13, fontWeight: '600', marginTop: 2 },
    quickRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    quick: { flex: 1, alignItems: 'center', gap: 6, paddingVertical: 4 },
    quickLabel: { color: c.text, fontSize: 12, fontWeight: '600' },
    sep: { width: 1, height: 36, backgroundColor: c.primaryLight, opacity: 0.6 },
    hero: { backgroundColor: '#232323', borderRadius: 26, padding: 18, gap: 16 },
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
    promo: { flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: c.primary, borderRadius: 24, padding: 18 },
    promoTitle: { color: '#FFFFFF', fontSize: 18, fontWeight: '800' },
    promoBody: { color: '#EDE8FF', fontSize: 13, lineHeight: 18 },
    promoIcon: { width: 58, height: 58, borderRadius: 20, backgroundColor: c.lime, alignItems: 'center', justifyContent: 'center', transform: [{ rotate: '-8deg' }] },
  });
});
