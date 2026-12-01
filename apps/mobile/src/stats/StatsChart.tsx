import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, Text, View } from 'react-native';
import { compact } from '../ui/theme';
import { makeStyles, useTheme } from '../ui/ThemeContext';
import { barHeights, type ChartDay } from './range';

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function weekday(date: string): string {
  return WEEKDAY[new Date(`${date}T00:00:00Z`).getUTCDay()] ?? date.slice(5);
}

/** Rounded bar chart of accepted steps per day; the last bar (today) is highlighted in lime. */
export function StatsChart({ days, height = 140, showValues = true }: { days: ChartDay[]; height?: number; showValues?: boolean }) {
  const st = useStyles();
  const t = useTheme();
  const heights = barHeights(
    days.map((d) => d.acceptedSteps),
    height,
  );
  return (
    <View style={[st.chart, { height: height + 44 }]} accessibilityLabel={`Steps over the last ${days.length} days`}>
      {days.map((d, i) => {
        const today = i === days.length - 1;
        const h = Math.max(heights[i] ?? 0, 6);
        return (
          <View key={d.date} style={st.column}>
            {showValues ? <Text style={[st.value, today && { color: t.colors.highlight }]}>{d.acceptedSteps > 0 ? compact(d.acceptedSteps) : ''}</Text> : null}
            <View style={[st.track, { height }]}>
              {today ? (
                <View style={[st.bar, { height: h, backgroundColor: t.colors.lime }]} />
              ) : (
                <LinearGradient colors={[t.colors.primaryLight, t.colors.primary]} style={[st.bar, { height: h }]} />
              )}
            </View>
            <Text style={[st.label, today && st.labelToday]}>{today ? 'Today' : weekday(d.date)}</Text>
          </View>
        );
      })}
    </View>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    chart: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
    column: { flex: 1, alignItems: 'center', justifyContent: 'flex-end', gap: 6 },
    track: { width: '100%', justifyContent: 'flex-end', alignItems: 'center', borderRadius: 12, backgroundColor: t.dark ? '#2A2A2D' : t.colors.surfaceAlt },
    bar: { width: '100%', borderRadius: 12 },
    value: { fontSize: 10, fontWeight: '700', color: t.colors.textMuted },
    label: { fontSize: 11, fontWeight: '600', color: t.colors.textMuted },
    labelToday: { color: t.colors.highlight, fontWeight: '800' },
  }),
);
