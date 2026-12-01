import { DailyStatsResponseSchema, SummaryStatsResponseSchema } from '@fitbro/shared';
import { Ionicons } from '@expo/vector-icons';
import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useAuth } from '../../auth/AuthContext';
import { fillDays, lastNDaysRange } from '../../stats/range';
import { StatsChart } from '../../stats/StatsChart';
import { ErrorText } from '../../ui/components';
import { useLoadOnFocus } from '../../ui/hooks';
import { Band, Card, Header, Screen, SectionTitle, Segmented, StatTile } from '../../ui/kit';
import { compact } from '../../ui/theme';
import { makeStyles, useTheme } from '../../ui/ThemeContext';

type Metric = 'steps' | 'coins';

export default function StatsScreen() {
  const { api } = useAuth();
  const st = useStyles();
  const { colors: c } = useTheme();
  const [metric, setMetric] = useState<Metric>('steps');
  const load = useCallback(async () => {
    const range = lastNDaysRange(new Date(), 7);
    const [daily, summary] = await Promise.all([
      api.get(`/stats/daily?from=${range.from}&to=${range.to}`, { schema: DailyStatsResponseSchema }),
      api.get('/stats/summary', { schema: SummaryStatsResponseSchema }),
    ]);
    return { days: fillDays(range, daily), summary };
  }, [api]);
  const { data, error, loading, reload } = useLoadOnFocus(load);

  const days = data?.days ?? [];
  const values = days.map((d) => (metric === 'steps' ? d.acceptedSteps : d.coinsEarned));
  const total = values.reduce((a, b) => a + b, 0);
  const avg = days.length ? Math.round(total / days.length) : 0;
  const bestIdx = values.indexOf(Math.max(0, ...values));
  const best = days[bestIdx];
  const chartDays = days.map((d) => ({ ...d, acceptedSteps: metric === 'steps' ? d.acceptedSteps : d.coinsEarned }));

  return (
    <Screen refreshing={loading} onRefresh={() => void reload()}>
      <Header title="Progress Tracking" subtitle="Your last 7 days at a glance." />
      <ErrorText error={error} />

      <Band>
        <Segmented
          options={[
            { value: 'steps', label: 'Steps' },
            { value: 'coins', label: 'Coins' },
          ]}
          value={metric}
          onChange={setMetric}
        />
        <View style={st.summaryRow}>
          <View style={st.summaryItem}>
            <Text style={st.summaryValue}>{compact(total)}</Text>
            <Text style={st.summaryLabel}>This week</Text>
          </View>
          <View style={st.summaryDivider} />
          <View style={st.summaryItem}>
            <Text style={st.summaryValue}>{compact(avg)}</Text>
            <Text style={st.summaryLabel}>Daily average</Text>
          </View>
          <View style={st.summaryDivider} />
          <View style={st.summaryItem}>
            <Text style={st.summaryValue}>{best && values[bestIdx]! > 0 ? new Date(`${best.date}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }) : '–'}</Text>
            <Text style={st.summaryLabel}>Best day</Text>
          </View>
        </View>
      </Band>

      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Ionicons name={metric === 'steps' ? 'footsteps' : 'flash'} size={18} color={c.primary} />
          <Text style={st.cardTitle}>{metric === 'steps' ? 'Accepted steps' : 'Coins earned'}</Text>
        </View>
        {data ? <StatsChart days={chartDays} /> : <View style={{ height: 184 }} />}
      </Card>

      <SectionTitle title="All-time" />
      {data ? (
        <View style={{ gap: 12 }}>
          <View style={st.streak}>
            <View style={st.streakIcon}>
              <Ionicons name="flame" size={30} color={c.onLime} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={st.streakValue}>
                {data.summary.currentStreakDays} <Text style={st.streakUnit}>day{data.summary.currentStreakDays === 1 ? '' : 's'}</Text>
              </Text>
              <Text style={st.streakLabel}>Current streak. Earn at least one coin a day to keep it.</Text>
            </View>
          </View>
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <StatTile icon="footsteps" label="Lifetime steps" value={compact(data.summary.lifetimeSteps)} color={c.white} bg={c.primary} />
            <StatTile icon="flash" label="Coins earned" value={compact(data.summary.lifetimeCoinsEarned)} color={c.onLime} bg={c.lime} />
            <StatTile icon="gift" label="Redeemed" value={compact(data.summary.totalCoinsRedeemed)} color={c.white} bg={c.primaryDark} />
          </View>
        </View>
      ) : null}
    </Screen>
  );
}

const useStyles = makeStyles((t) => {
  const c = t.colors;
  return StyleSheet.create({
    summaryRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#232323', borderRadius: 20, paddingVertical: 16 },
    summaryItem: { flex: 1, alignItems: 'center', gap: 2 },
    summaryValue: { color: c.lime, fontSize: 22, fontWeight: '900', letterSpacing: -0.5 },
    summaryLabel: { color: '#B4B4B8', fontSize: 12, fontWeight: '600' },
    summaryDivider: { width: 1, height: 32, backgroundColor: '#3D3D41' },
    cardTitle: { color: c.text, fontSize: 16, fontWeight: '800' },
    streak: { flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: c.primary, borderRadius: 24, padding: 18 },
    streakIcon: { width: 58, height: 58, borderRadius: 20, backgroundColor: c.lime, alignItems: 'center', justifyContent: 'center' },
    streakValue: { color: '#FFFFFF', fontSize: 28, fontWeight: '900' },
    streakUnit: { fontSize: 16, fontWeight: '700' },
    streakLabel: { color: '#EDE8FF', fontSize: 13, lineHeight: 18 },
  });
});
