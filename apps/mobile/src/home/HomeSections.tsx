import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import type { ChartDay } from '../stats/range';
import { Card, type IconName } from '../ui/kit';
import { makeStyles, useTheme } from '../ui/ThemeContext';

/** Rough, average-adult estimates; labelled as approximate in the UI. */
export function estimateActivity(steps: number): { kcal: number; km: number; minutes: number } {
  return {
    kcal: Math.round(steps * 0.04),
    km: Math.round(steps * 0.00075 * 10) / 10,
    minutes: Math.round(steps / 100),
  };
}

function ActivityTile({ icon, value, unit, label, tint }: { icon: IconName; value: string; unit: string; label: string; tint: string }) {
  const st = useStyles();
  const { colors, dark } = useTheme();
  return (
    <View style={st.tile}>
      <View style={[st.tileIcon, { backgroundColor: tint }]}>
        <Ionicons name={icon} size={18} color={dark ? colors.lime : '#232323'} />
      </View>
      <Text style={st.tileValue}>
        {value}
        <Text style={st.tileUnit}> {unit}</Text>
      </Text>
      <Text style={st.tileLabel}>{label}</Text>
    </View>
  );
}

/** Calories, distance and active minutes estimated from today's steps. */
export function ActivityRow({ steps }: { steps: number | null }) {
  const { colors, dark } = useTheme();
  const tint = dark ? colors.surfaceAlt : colors.limeSoft;
  const a = estimateActivity(steps ?? 0);
  const show = steps !== null;
  return (
    <View style={{ flexDirection: 'row', gap: 12 }}>
      <ActivityTile icon="flame" value={show ? String(a.kcal) : '–'} unit="kcal" label="Burned" tint={tint} />
      <ActivityTile icon="navigate" value={show ? String(a.km) : '–'} unit="km" label="Distance" tint={tint} />
      <ActivityTile icon="time" value={show ? String(a.minutes) : '–'} unit="min" label="Active" tint={tint} />
    </View>
  );
}

const DAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

/** Seven-day strip: a filled check for days that met the step target, today highlighted. */
export function WeekStrip({ days, goal, todaySteps }: { days: ChartDay[]; goal: number; todaySteps: number | null }) {
  const st = useStyles();
  const { colors } = useTheme();
  return (
    <Card>
      <View style={st.weekRow}>
        {days.map((d, i) => {
          const isToday = i === days.length - 1;
          const steps = isToday && todaySteps !== null ? Math.max(todaySteps, d.acceptedSteps) : d.acceptedSteps;
          const hit = steps >= goal;
          const letter = DAY_LETTERS[new Date(`${d.date}T12:00:00`).getDay()] ?? '';
          return (
            <View key={d.date} style={st.weekCell}>
              <Text style={[st.weekLetter, isToday && { color: colors.primary }]}>{letter}</Text>
              <View
                style={[
                  st.weekDot,
                  hit && { backgroundColor: colors.lime, borderColor: colors.lime },
                  isToday && !hit && { borderColor: colors.primary },
                ]}
              >
                {hit ? <Ionicons name="checkmark" size={16} color={colors.onLime} /> : null}
              </View>
            </View>
          );
        })}
      </View>
    </Card>
  );
}

function Bar({ value }: { value: number }) {
  const st = useStyles();
  const { colors } = useTheme();
  const v = useRef(new Animated.Value(0)).current;
  const p = Math.max(0, Math.min(1, value));
  useEffect(() => {
    Animated.timing(v, { toValue: p, duration: 700, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
  }, [p, v]);
  return (
    <View style={st.barTrack}>
      <Animated.View style={[st.barFill, { backgroundColor: colors.lime, width: v.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }) }]} />
    </View>
  );
}

export interface Mission {
  icon: IconName;
  title: string;
  progressLabel: string;
  value: number;
}

/** Checklist of small daily goals with animated progress bars. */
export function Missions({ items }: { items: Mission[] }) {
  const st = useStyles();
  const { colors, dark } = useTheme();
  return (
    <Card style={{ gap: 14 }}>
      {items.map((m) => {
        const done = m.value >= 1;
        return (
          <View key={m.title} style={st.mission}>
            <View style={[st.missionIcon, dark && { backgroundColor: colors.surfaceAlt }, done && { backgroundColor: colors.lime }]}>
              <Ionicons name={done ? 'checkmark' : m.icon} size={20} color={done ? colors.onLime : colors.lime} />
            </View>
            <View style={{ flex: 1, gap: 6 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text style={st.missionTitle}>{m.title}</Text>
                <Text style={st.missionLabel}>{m.progressLabel}</Text>
              </View>
              <Bar value={m.value} />
            </View>
          </View>
        );
      })}
    </Card>
  );
}

const useStyles = makeStyles((t) => {
  const c = t.colors;
  return StyleSheet.create({
    tile: { flex: 1, backgroundColor: c.surface, borderRadius: 20, padding: 14, gap: 4, ...t.card },
    tileIcon: { width: 34, height: 34, borderRadius: 12, alignItems: 'center', justifyContent: 'center', marginBottom: 6 },
    tileValue: { color: c.text, fontSize: 22, fontWeight: '900', letterSpacing: -0.5 },
    tileUnit: { color: c.textMuted, fontSize: 12, fontWeight: '700' },
    tileLabel: { color: c.textMuted, fontSize: 12, fontWeight: '600' },
    weekRow: { flexDirection: 'row', justifyContent: 'space-between' },
    weekCell: { alignItems: 'center', gap: 8, flex: 1 },
    weekLetter: { color: c.textMuted, fontSize: 12, fontWeight: '800' },
    weekDot: { width: 34, height: 34, borderRadius: 17, borderWidth: 2, borderColor: c.textMuted, opacity: 1, alignItems: 'center', justifyContent: 'center' },
    mission: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    missionIcon: { width: 42, height: 42, borderRadius: 14, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center' },
    missionTitle: { color: c.text, fontSize: 14, fontWeight: '800' },
    missionLabel: { color: c.textMuted, fontSize: 12, fontWeight: '700' },
    barTrack: { height: 8, borderRadius: 4, backgroundColor: t.dark ? c.surfaceAlt : c.primaryLight, overflow: 'hidden' },
    barFill: { height: 8, borderRadius: 4 },
  });
});
