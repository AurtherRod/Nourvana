import { WeeklySummarySchema } from '@fitbro/shared';
import { Ionicons } from '@expo/vector-icons';
import { useCallback } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useAuth } from '../../auth/AuthContext';
import { formatMinutes } from '../../member/format';
import { useMember } from '../../member/MemberContext';
import { ErrorText } from '../../ui/components';
import { useLoadOnFocus } from '../../ui/hooks';
import { Card, Header, Screen, SectionTitle, type IconName } from '../../ui/kit';
import { makeStyles, useTheme } from '../../ui/ThemeContext';

function Stat({ icon, label, value }: { icon: IconName; label: string; value: string }) {
  const st = useStyles();
  const { colors: c } = useTheme();
  return (
    <View style={st.stat}>
      <Ionicons name={icon} size={18} color={c.primary} />
      <Text style={st.statValue} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
      <Text style={st.statLabel}>{label}</Text>
    </View>
  );
}

/** Weekly review: points, growth versus the previous week, and daily averages. */
export default function InsightsScreen() {
  const { api } = useAuth();
  const { me } = useMember();
  const st = useStyles();
  const { colors: c } = useTheme();
  const load = useCallback(() => api.get('/me/weekly', { schema: WeeklySummarySchema }), [api]);
  const { data, error, loading, reload } = useLoadOnFocus(load);
  const days = data?.days ?? [];
  const max = Math.max(1, ...days.map((d) => d.points));
  const growth = data?.growthPercent ?? null;
  const best = days.reduce<(typeof days)[number] | null>((b, d) => (!b || d.points > b.points ? d : b), null);
  const loggedDays = days.filter((d) => d.points > 0).length;

  return (
    <Screen refreshing={loading} onRefresh={() => void reload()}>
      <Header title="Insights" subtitle="Your last 7 days at a glance" />
      <ErrorText error={error} />
      <Card>
        <Text style={st.muted}>Weekly points</Text>
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' }}>
          <Text style={st.big}>{(data?.totalPoints ?? 0).toLocaleString('en-IN')}</Text>
          <View style={[st.growth, { backgroundColor: growth === null ? c.surfaceAlt : growth >= 0 ? c.successSoft : c.dangerSoft }]}>
            <Ionicons name={growth === null ? 'remove' : growth >= 0 ? 'trending-up' : 'trending-down'} size={14} color={growth === null ? c.textMuted : growth >= 0 ? c.success : c.danger} />
            <Text style={{ color: growth === null ? c.textMuted : growth >= 0 ? c.success : c.danger, fontWeight: '800' }}>
              {growth === null ? 'First week' : `${growth > 0 ? '+' : ''}${growth}% vs last week`}
            </Text>
          </View>
        </View>
        <View style={st.chart}>
          {days.map((d) => (
            <View key={d.date} style={{ flex: 1, alignItems: 'center', gap: 6 }}>
              <Text style={st.barValue}>{d.points > 0 ? d.points : ''}</Text>
              <View style={st.track}>
                <View style={[st.bar, { height: `${Math.max(3, (d.points / max) * 100)}%`, backgroundColor: d.date === best?.date && d.points > 0 ? c.lime : c.primary }]} />
              </View>
              <Text style={st.day}>{new Date(`${d.date}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })}</Text>
            </View>
          ))}
        </View>
      </Card>

      <SectionTitle title="Averages" />
      <View style={st.row}>
        <Stat icon="footsteps" label="steps a day" value={Math.round((data?.totalSteps ?? 0) / 7).toLocaleString('en-IN')} />
        <Stat icon="moon" label="sleep" value={data?.averageSleepMinutes != null ? formatMinutes(data.averageSleepMinutes) : '–'} />
        <Stat icon="phone-portrait" label="screen time" value={data?.averageScreenMinutes != null ? formatMinutes(data.averageScreenMinutes) : '–'} />
      </View>

      <SectionTitle title="Consistency" />
      <View style={st.row}>
        <Stat icon="calendar" label="days logged" value={`${loggedDays}/7`} />
        <Stat icon="flame" label="current streak" value={`${me?.streakDays ?? 0}`} />
        <Stat icon="trophy" label="best streak" value={`${data?.bestStreak ?? 0}`} />
      </View>

      {best && best.points > 0 ? (
        <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Ionicons name="sparkles" size={22} color={c.lime} />
          <Text style={[st.muted, { flex: 1 }]}>
            Your best day was {new Date(`${best.date}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' })} with {best.points.toLocaleString('en-IN')} points.
          </Text>
        </Card>
      ) : null}
    </Screen>
  );
}

const useStyles = makeStyles((t) => {
  const c = t.colors;
  return StyleSheet.create({
    muted: { color: c.textMuted, fontSize: 13, fontWeight: '600' },
    big: { color: c.text, fontSize: 36, fontWeight: '900', letterSpacing: -1 },
    growth: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999 },
    chart: { flexDirection: 'row', gap: 8, height: 170, marginTop: 8 },
    track: { flex: 1, width: '100%', justifyContent: 'flex-end', borderRadius: 10, backgroundColor: c.surfaceAlt, overflow: 'hidden' },
    bar: { width: '100%', borderRadius: 10 },
    barValue: { color: c.textMuted, fontSize: 10, fontWeight: '700', height: 13 },
    day: { color: c.textMuted, fontSize: 11, fontWeight: '700' },
    row: { flexDirection: 'row', gap: 10 },
    stat: { flex: 1, backgroundColor: c.surface, borderRadius: 18, padding: 12, gap: 4, ...t.card },
    statValue: { color: c.text, fontSize: 20, fontWeight: '800' },
    statLabel: { color: c.textMuted, fontSize: 12, fontWeight: '600' },
  });
});
