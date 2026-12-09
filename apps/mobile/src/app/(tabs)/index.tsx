import { NourvanaMeSchema, SCORE_RULES, TIER_LABELS, TIER_THRESHOLDS, WeeklySummarySchema, streakMultiplier } from '@fitbro/shared';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../../auth/AuthContext';
import { describeAuthError } from '../../auth/forms';
import { useTodaySteps, type HealthSourceAdapter } from '../../health';
import { BMI_LABELS } from '../../member/copy';
import { formatMinutes } from '../../member/format';
import { useMember } from '../../member/MemberContext';
import { getHealthAdapter } from '../../sync/runtime';
import { AnimatedNumber } from '../../ui/AnimatedNumber';
import { ErrorText } from '../../ui/components';
import { FadeIn } from '../../ui/FadeIn';
import { useLoadOnFocus } from '../../ui/hooks';
import { Banner, Button, Card, ProgressBar, ProgressRing, Screen, SectionTitle, TextField, tap, type IconName } from '../../ui/kit';
import { TierBadge } from '../../ui/nv';
import { TIER_COLORS } from '../../ui/theme';
import { makeStyles, useTheme } from '../../ui/ThemeContext';

/** Highest base score in a day before the streak multiplier. */
const DAILY_BASE_MAX =
  (SCORE_RULES.stepCap / 100) * SCORE_RULES.stepPointsPer100 + SCORE_RULES.screenPointsCap + SCORE_RULES.disciplineBonus;

function greeting(d: Date): string {
  const h = d.getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

function Metric({ icon, label, value, hint, onPress }: { icon: IconName; label: string; value: string; hint?: string; onPress?: () => void }) {
  const st = useStyles();
  const { colors: c } = useTheme();
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={({ pressed }) => [st.metric, pressed && { opacity: 0.8 }]}>
      <View style={st.metricTop}>
        <Ionicons name={icon} size={18} color={c.primary} />
        <Text style={st.metricLabel}>{label}</Text>
      </View>
      <Text style={st.metricValue} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      {hint ? <Text style={st.metricHint} numberOfLines={1}>{hint}</Text> : null}
    </Pressable>
  );
}

function LogSheet({ visible, onClose, initial }: { visible: boolean; onClose: () => void; initial: { steps: number; screen: number | null; sleep: number | null } }) {
  const { api } = useAuth();
  const member = useMember();
  const st = useStyles();
  const { colors: c } = useTheme();
  const insets = useSafeAreaInsets();
  const [steps, setSteps] = useState('');
  const [screenH, setScreenH] = useState('');
  const [screenM, setScreenM] = useState('');
  const [sleepH, setSleepH] = useState('');
  const [sleepM, setSleepM] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!visible) return;
    setError(null);
    setSteps(initial.steps ? String(initial.steps) : '');
    setScreenH(initial.screen !== null ? String(Math.floor(initial.screen / 60)) : '');
    setScreenM(initial.screen !== null ? String(initial.screen % 60) : '');
    setSleepH(initial.sleep !== null ? String(Math.floor(initial.sleep / 60)) : '');
    setSleepM(initial.sleep !== null ? String(initial.sleep % 60) : '');
  }, [visible, initial.steps, initial.screen, initial.sleep]);
  const minutes = (h: string, m: string): number | undefined => (h === '' && m === '' ? undefined : (Number(h) || 0) * 60 + (Number(m) || 0));
  const save = async () => {
    const body = {
      steps: steps === '' ? undefined : Number(steps),
      screenMinutes: minutes(screenH, screenM),
      sleepMinutes: minutes(sleepH, sleepM),
    };
    if (body.steps === undefined && body.screenMinutes === undefined && body.sleepMinutes === undefined) {
      setError('Enter at least one value.');
      return;
    }
    if ((body.screenMinutes ?? 0) > 1440 || (body.sleepMinutes ?? 0) > 1440 || (body.steps ?? 0) > 200_000 || Number.isNaN(body.steps)) {
      setError('Those numbers look too high. Check and try again.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      member.set(await api.post('/me/log', { body, schema: NourvanaMeSchema }));
      tap();
      onClose();
    } catch (e) {
      setError(describeAuthError(e));
    } finally {
      setBusy(false);
    }
  };
  const num = { keyboardType: 'number-pad' as const, maxLength: 2 };
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: c.overlay }]} onPress={onClose} />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={st.sheetWrap}>
        <View style={[st.sheet, { paddingBottom: insets.bottom + 16 }]}>
          <View style={st.grabber} />
          <Text style={st.sheetTitle}>Log today</Text>
          <Text style={st.sheetSub}>Synced steps count automatically. Add what your phone can’t track.</Text>
          <TextField label="Steps" icon="footsteps-outline" placeholder="0" keyboardType="number-pad" maxLength={6} value={steps} onChangeText={setSteps} />
          <Text style={st.fieldLabel}>Screen time</Text>
          <View style={st.pair}>
            <View style={{ flex: 1 }}><TextField placeholder="hours" {...num} value={screenH} onChangeText={setScreenH} /></View>
            <View style={{ flex: 1 }}><TextField placeholder="minutes" {...num} value={screenM} onChangeText={setScreenM} /></View>
          </View>
          <Text style={st.fieldLabel}>Sleep last night</Text>
          <View style={st.pair}>
            <View style={{ flex: 1 }}><TextField placeholder="hours" {...num} value={sleepH} onChangeText={setSleepH} /></View>
            <View style={{ flex: 1 }}><TextField placeholder="minutes" {...num} value={sleepM} onChangeText={setSleepM} /></View>
          </View>
          {error ? <Banner tone="red" text={error} /> : null}
          <Button title="Save and update score" icon="checkmark" loading={busy} onPress={() => void save()} />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export default function HomeScreen() {
  const { api } = useAuth();
  const member = useMember();
  const me = member.me;
  const router = useRouter();
  const st = useStyles();
  const t = useTheme();
  const c = t.colors;
  const [adapter, setAdapter] = useState<HealthSourceAdapter | null>(null);
  const [logOpen, setLogOpen] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void getHealthAdapter().then((a) => !cancelled && setAdapter(a));
    return () => {
      cancelled = true;
    };
  }, []);
  const deviceSteps = useTodaySteps(adapter);
  useFocusEffect(
    useCallback(() => {
      void member.refresh();
    }, [member.refresh]),
  );
  const loadWeekly = useCallback(() => api.get('/me/weekly', { schema: WeeklySummarySchema }), [api]);
  const weekly = useLoadOnFocus(loadWeekly);

  if (!me) return <Screen><ErrorText error={member.error} /></Screen>;

  const today = me.today;
  const steps = Math.max(today.steps, deviceSteps ?? 0);
  const ringMax = Math.round(DAILY_BASE_MAX * today.multiplier);
  const tierCol = TIER_COLORS[me.tier];
  const tierFloor = TIER_THRESHOLDS[me.tier];
  const tierProgress = me.nextTier ? (me.lifetimePoints - tierFloor) / (TIER_THRESHOLDS[me.nextTier] - tierFloor) : 1;
  const firstName = me.displayName.split(' ')[0] || 'there';
  // Not logged yet today: logging now extends the current run by one day.
  const multiplierIfLogged = streakMultiplier(me.streakDays + 1);
  const growth = weekly.data?.growthPercent ?? null;

  return (
    <Screen refreshing={weekly.loading} onRefresh={() => void Promise.all([member.refresh(), weekly.reload()])}>
      <View style={st.header}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={st.hello}>{greeting(new Date())},</Text>
          <Text style={st.name}>{firstName}</Text>
        </View>
        <TierBadge tier={me.tier} />
      </View>

      <FadeIn>
        <View style={st.hero}>
          <View style={st.heroRow}>
            <ProgressRing size={170} stroke={14} progress={ringMax > 0 ? today.points / ringMax : 0} from={tierCol.ring[0]} to={tierCol.ring[1]} trackColor={t.dark ? '#2C2F41' : '#ECE8DC'}>
              <AnimatedNumber value={today.points} style={st.score} />
              <Text style={st.scoreLabel}>points today</Text>
            </ProgressRing>
            <View style={{ flex: 1, gap: 14 }}>
              <View style={st.streak}>
                <Ionicons name="flame" size={20} color={c.lime} />
                <View>
                  <Text style={st.streakValue}>{me.streakDays} day{me.streakDays === 1 ? '' : 's'}</Text>
                  <Text style={st.streakLabel}>{me.streakMultiplier.toFixed(2)}x multiplier</Text>
                </View>
              </View>
              <View>
                <Text style={st.balance}>{me.balance.toLocaleString('en-IN')}</Text>
                <Text style={st.streakLabel}>points to spend</Text>
              </View>
            </View>
          </View>
          <View style={st.breakdown}>
            <Breakdown label="Steps" value={today.stepPoints} />
            <Breakdown label="Screen" value={today.screenPoints} />
            <Breakdown label="Discipline" value={today.disciplinePoints} />
          </View>
          {today.points === 0 ? (
            <Text style={st.nudge}>Log today to keep your streak going at {multiplierIfLogged.toFixed(2)}x.</Text>
          ) : null}
          <Button title="Log today" icon="add" onPress={() => setLogOpen(true)} />
        </View>
      </FadeIn>

      <FadeIn delay={100}>
        <View style={st.grid}>
          <Metric icon="footsteps" label="Steps" value={steps.toLocaleString('en-IN')} hint={`${Math.min(steps, SCORE_RULES.stepCap).toLocaleString('en-IN')} of 12k count`} />
          <Metric icon="moon" label="Sleep" value={today.sleepMinutes === null ? 'Log' : formatMinutes(today.sleepMinutes)} hint="last night" onPress={() => setLogOpen(true)} />
          <Metric
            icon="phone-portrait"
            label="Screen"
            value={today.screenMinutes === null ? 'Log' : formatMinutes(today.screenMinutes)}
            hint={me.screenLimitMinutes ? `limit ${formatMinutes(me.screenLimitMinutes)}${today.appLimitHonoured ? ' · kept' : ''}` : 'no limit set'}
            onPress={() => setLogOpen(true)}
          />
          <Metric icon="body" label="BMI" value={me.bmi ? me.bmi.value.toFixed(1) : '–'} hint={me.bmi ? BMI_LABELS[me.bmi.category] : 'add in profile'} onPress={() => router.push('/profile')} />
        </View>
      </FadeIn>

      <FadeIn delay={180}>
        <Card>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={st.cardTitle}>Tier progress</Text>
            <Text style={st.muted}>{me.lifetimePoints.toLocaleString('en-IN')} lifetime pts</Text>
          </View>
          <ProgressBar progress={tierProgress} color={tierCol.fg} />
          <Text style={st.muted}>
            {me.nextTier
              ? `${(me.pointsToNextTier ?? 0).toLocaleString('en-IN')} points to ${TIER_LABELS[me.nextTier]}`
              : 'You’ve reached Nirvana, the top tier.'}
          </Text>
        </Card>
      </FadeIn>

      <FadeIn delay={240}>
        <SectionTitle title="This week" action="Insights" onAction={() => router.push('/stats')} />
        <Pressable onPress={() => router.push('/stats')}>
          <Card>
            <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' }}>
              <View>
                <Text style={st.weekTotal}>{(weekly.data?.totalPoints ?? 0).toLocaleString('en-IN')}</Text>
                <Text style={st.muted}>points in the last 7 days</Text>
              </View>
              {growth !== null ? (
                <View style={[st.growth, { backgroundColor: growth >= 0 ? c.successSoft : c.dangerSoft }]}>
                  <Ionicons name={growth >= 0 ? 'trending-up' : 'trending-down'} size={14} color={growth >= 0 ? c.success : c.danger} />
                  <Text style={{ color: growth >= 0 ? c.success : c.danger, fontWeight: '800' }}>{growth > 0 ? '+' : ''}{growth}%</Text>
                </View>
              ) : null}
            </View>
            <View style={st.bars}>
              {(weekly.data?.days ?? []).map((d) => {
                const max = Math.max(1, ...(weekly.data?.days ?? []).map((x) => x.points));
                return (
                  <View key={d.date} style={{ flex: 1, alignItems: 'center', gap: 6 }}>
                    <View style={st.barTrack}>
                      <View style={[st.bar, { height: `${Math.max(4, (d.points / max) * 100)}%`, backgroundColor: d.date === today.date ? c.lime : c.primary }]} />
                    </View>
                    <Text style={st.barLabel}>{new Date(`${d.date}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'narrow', timeZone: 'UTC' })}</Text>
                  </View>
                );
              })}
            </View>
          </Card>
        </Pressable>
      </FadeIn>

      <Pressable onPress={() => router.push('/marketplace')} style={st.vault}>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={st.vaultTitle}>Rewards Vault</Text>
          <Text style={st.vaultBody}>Partner rewards picked for your categories and tier.</Text>
        </View>
        <Ionicons name="arrow-forward-circle" size={36} color={c.lime} />
      </Pressable>

      <LogSheet visible={logOpen} onClose={() => setLogOpen(false)} initial={{ steps: today.steps, screen: today.screenMinutes, sleep: today.sleepMinutes }} />
    </Screen>
  );
}

function Breakdown({ label, value }: { label: string; value: number }) {
  const st = useStyles();
  return (
    <View style={{ flex: 1, alignItems: 'center' }}>
      <Text style={st.bdValue}>+{value}</Text>
      <Text style={st.bdLabel}>{label}</Text>
    </View>
  );
}

const useStyles = makeStyles((t) => {
  const c = t.colors;
  return StyleSheet.create({
    header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    hello: { color: c.textMuted, fontSize: 15, fontWeight: '600' },
    name: { color: c.text, fontSize: 28, fontWeight: '800', letterSpacing: -0.5 },
    hero: { backgroundColor: c.surface, borderRadius: 28, padding: 18, gap: 16, ...t.card },
    heroRow: { flexDirection: 'row', alignItems: 'center', gap: 16 },
    score: { color: c.text, fontSize: 38, fontWeight: '900', letterSpacing: -1.2 },
    scoreLabel: { color: c.textMuted, fontSize: 12, fontWeight: '700' },
    streak: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: c.limeSoft, borderRadius: 16, padding: 10 },
    streakValue: { color: c.text, fontSize: 16, fontWeight: '800' },
    streakLabel: { color: c.textMuted, fontSize: 12, fontWeight: '600' },
    balance: { color: c.text, fontSize: 26, fontWeight: '900', letterSpacing: -0.6 },
    breakdown: { flexDirection: 'row', backgroundColor: c.surfaceAlt, borderRadius: 16, paddingVertical: 10 },
    bdValue: { color: c.text, fontSize: 16, fontWeight: '800' },
    bdLabel: { color: c.textMuted, fontSize: 11, fontWeight: '700' },
    nudge: { color: c.textMuted, fontSize: 13, textAlign: 'center' },
    grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
    metric: { width: '47.5%', flexGrow: 1, backgroundColor: c.surface, borderRadius: 20, padding: 14, gap: 6, ...t.card },
    metricTop: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    metricLabel: { color: c.textMuted, fontSize: 13, fontWeight: '700' },
    metricValue: { color: c.text, fontSize: 24, fontWeight: '800', letterSpacing: -0.5 },
    metricHint: { color: c.textFaint, fontSize: 12, fontWeight: '600' },
    cardTitle: { color: c.text, fontSize: 16, fontWeight: '800' },
    muted: { color: c.textMuted, fontSize: 13, fontWeight: '600' },
    weekTotal: { color: c.text, fontSize: 28, fontWeight: '900', letterSpacing: -0.6 },
    growth: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999 },
    bars: { flexDirection: 'row', gap: 8, height: 110, marginTop: 6 },
    barTrack: { flex: 1, width: '100%', justifyContent: 'flex-end', borderRadius: 8, backgroundColor: c.surfaceAlt, overflow: 'hidden' },
    bar: { width: '100%', borderRadius: 8 },
    barLabel: { color: c.textMuted, fontSize: 11, fontWeight: '700' },
    vault: { flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: t.dark ? c.surfaceAlt : c.primary, borderRadius: 24, padding: 18 },
    vaultTitle: { color: '#FFFFFF', fontSize: 18, fontWeight: '800' },
    vaultBody: { color: 'rgba(255,255,255,0.75)', fontSize: 13, lineHeight: 18 },
    sheetWrap: { flex: 1, justifyContent: 'flex-end' },
    sheet: { backgroundColor: c.surface, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 20, gap: 10 },
    grabber: { alignSelf: 'center', width: 42, height: 5, borderRadius: 3, backgroundColor: c.border },
    sheetTitle: { color: c.text, fontSize: 22, fontWeight: '800' },
    sheetSub: { color: c.textMuted, fontSize: 13, marginBottom: 4 },
    fieldLabel: { fontSize: 14, fontWeight: '700', color: c.text },
    pair: { flexDirection: 'row', gap: 10 },
  });
});
