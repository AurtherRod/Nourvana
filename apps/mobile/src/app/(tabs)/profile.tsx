import { NotificationSettingsSchema, ProfileSchema, SummaryStatsResponseSchema, type NotificationSettings } from '@fitbro/shared';
import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useState } from 'react';
import { Alert, KeyboardAvoidingView, LayoutAnimation, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useAuth } from '../../auth/AuthContext';
import { describeAuthError } from '../../auth/forms';
import { DEFAULT_STEP_GOAL, loadStepGoal, saveStepGoal } from '../../home/stepGoal';
import { validateDisplayName } from '../../profile/displayName';
import { REMINDER_TIME_PATTERN, SETTING_TOGGLES } from '../../profile/notificationSettings';
import { ErrorText } from '../../ui/components';
import { FadeIn } from '../../ui/FadeIn';
import { GoalWheel } from '../../ui/GoalWheel';
import { RingGlow } from '../../ui/RingGlow';
import { useLoadOnFocus } from '../../ui/hooks';
import { Band, Banner, Button, Card, Divider, ListRow, ProgressRing, Screen, SectionTitle, Segmented, StatTile, TextField, tap, type IconName } from '../../ui/kit';
import { compact, type ThemePreference } from '../../ui/theme';
import { makeStyles, useTheme, useThemeContext } from '../../ui/ThemeContext';

const TOGGLE_ICONS: Record<string, IconName> = {
  coinsEarned: 'flash',
  capReached: 'trophy',
  redemption: 'gift',
  account: 'shield-checkmark',
  dailyReminder: 'alarm',
};

const STEPS_PER_LEVEL = 100_000;

function initials(name: string | undefined): string {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '?';
}

interface Achievement {
  icon: IconName;
  title: string;
  hint: string;
  unlocked: boolean;
}

function achievements(s: { lifetimeSteps: number; lifetimeCoinsEarned: number; totalCoinsRedeemed: number; currentStreakDays: number } | null): Achievement[] {
  const steps = s?.lifetimeSteps ?? 0;
  return [
    { icon: 'footsteps', title: 'First 10K', hint: 'Walk 10,000 steps', unlocked: steps >= 10_000 },
    { icon: 'flame', title: 'Week warrior', hint: '7-day streak', unlocked: (s?.currentStreakDays ?? 0) >= 7 },
    { icon: 'flash', title: 'Coin collector', hint: 'Earn 100 coins', unlocked: (s?.lifetimeCoinsEarned ?? 0) >= 100 },
    { icon: 'gift', title: 'Treat yourself', hint: 'Redeem a reward', unlocked: (s?.totalCoinsRedeemed ?? 0) > 0 },
    { icon: 'trophy', title: '100K club', hint: 'Walk 100,000 steps', unlocked: steps >= 100_000 },
  ];
}

function AchievementCard({ a }: { a: Achievement }) {
  const st = useStyles();
  const { colors } = useTheme();
  return (
    <View style={[st.badge, a.unlocked && { borderColor: colors.lime }]}>
      <View style={[st.badgeIcon, a.unlocked ? { backgroundColor: colors.lime } : { backgroundColor: colors.surfaceAlt }]}>
        <Ionicons name={a.unlocked ? a.icon : 'lock-closed'} size={24} color={a.unlocked ? colors.onLime : colors.textMuted} />
      </View>
      <Text style={[st.badgeTitle, !a.unlocked && { opacity: 0.55 }]} numberOfLines={1}>
        {a.title}
      </Text>
      <Text style={st.badgeHint} numberOfLines={1}>
        {a.unlocked ? 'Unlocked' : a.hint}
      </Text>
    </View>
  );
}

export default function ProfileScreen() {
  const { api, session } = useAuth();
  const st = useStyles();
  const { colors: c, dark } = useTheme();
  const { preference, setPreference } = useThemeContext();
  const loadProfile = useCallback(() => api.get('/profile', { schema: ProfileSchema }), [api]);
  const loadSettings = useCallback(() => api.get('/notifications/settings', { schema: NotificationSettingsSchema }), [api]);
  const loadSummary = useCallback(() => api.get('/stats/summary', { schema: SummaryStatsResponseSchema }), [api]);
  const profile = useLoadOnFocus(loadProfile);
  const settingsState = useLoadOnFocus(loadSettings);
  const summary = useLoadOnFocus(loadSummary);

  const [name, setName] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [settings, setSettings] = useState<NotificationSettings | null>(null);
  const [reminderTime, setReminderTime] = useState('');
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [goal, setGoal] = useState(DEFAULT_STEP_GOAL);
  const [wheelOpen, setWheelOpen] = useState(false);

  useEffect(() => {
    void loadStepGoal().then(setGoal);
  }, []);
  useEffect(() => {
    if (profile.data) setName(profile.data.displayName);
  }, [profile.data]);
  useEffect(() => {
    if (settingsState.data) {
      setSettings(settingsState.data);
      setReminderTime(settingsState.data.reminderTime);
    }
  }, [settingsState.data]);

  const toggle = (fn: (v: boolean) => void, v: boolean) => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    tap();
    fn(!v);
  };

  const saveName = async () => {
    const invalid = validateDisplayName(name);
    setNameError(invalid);
    if (invalid) return;
    setSaving(true);
    try {
      await api.patch('/profile', { body: { displayName: name }, schema: ProfileSchema });
      setEditingName(false);
      tap();
      void profile.reload();
    } catch (e) {
      setNameError(describeAuthError(e));
    } finally {
      setSaving(false);
    }
  };

  const updateSettings = async (patch: Partial<NotificationSettings>) => {
    setSettingsError(null);
    if (settings) setSettings({ ...settings, ...patch }); // optimistic toggle
    try {
      setSettings(await api.put('/notifications/settings', { body: patch, schema: NotificationSettingsSchema }));
    } catch (e) {
      setSettingsError(describeAuthError(e));
      void settingsState.reload();
    }
  };

  const saveReminderTime = () => {
    if (!REMINDER_TIME_PATTERN.test(reminderTime)) {
      setSettingsError('Reminder time must be HH:MM (24 hour).');
      return;
    }
    void updateSettings({ reminderTime });
  };

  const confirmLogout = () =>
    Alert.alert('Log out?', 'You can log back in at any time.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Log out', onPress: () => void session.logout() },
    ]);

  const confirmDelete = () =>
    Alert.alert('Delete account?', 'This permanently deletes your account and personal data. This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            try {
              await api.delete('/profile');
              await session.logout();
            } catch (e) {
              Alert.alert('Could not delete account', describeAuthError(e));
            }
          })();
        },
      },
    ]);

  const p = profile.data;
  const s = summary.data;
  const lifetime = s?.lifetimeSteps ?? 0;
  const level = Math.floor(lifetime / STEPS_PER_LEVEL) + 1;
  const levelProgress = (lifetime % STEPS_PER_LEVEL) / STEPS_PER_LEVEL;
  const toNext = STEPS_PER_LEVEL - (lifetime % STEPS_PER_LEVEL);
  const badges = achievements(s ?? null);
  const unlocked = badges.filter((b) => b.unlocked).length;

  return (
    <Screen
      refreshing={profile.loading && !p}
      onRefresh={() => void Promise.all([profile.reload(), settingsState.reload(), summary.reload()])}
    >
      <View style={dark ? st.headerGlow : undefined}>
      <Band style={{ alignItems: 'center', paddingVertical: 26, gap: 4 }}>
        <View style={{ width: 128, height: 128 }}>
        {dark ? <RingGlow ringSize={128} color="#8B5CF6" /> : null}
        <ProgressRing size={128} stroke={8} progress={levelProgress} trackColor={dark ? 'rgba(255,255,255,0.08)' : 'rgba(35,35,35,0.18)'} from={dark ? undefined : '#232323'} to={dark ? undefined : '#232323'}>
          <View style={st.avatar}>
            <Text style={st.avatarText}>{initials(p?.displayName)}</Text>
          </View>
        </ProgressRing>
        </View>
        <View style={st.levelPill}>
          <Ionicons name="star" size={12} color={c.onLime} />
          <Text style={st.levelText}>Level {level}</Text>
        </View>
        {p ? (
          <Pressable
            style={st.nameRow}
            onPress={() => {
              tap();
              setName(p.displayName);
              setNameError(null);
              setEditingName(true);
            }}
            accessibilityRole="button"
            accessibilityLabel="Edit display name"
            hitSlop={8}
          >
            <Text style={st.name}>{p.displayName}</Text>
            <Ionicons name="pencil" size={15} color={c.textMuted} />
          </Pressable>
        ) : (
          <View style={st.skeleton} />
        )}
        <Text style={[st.email, dark && { color: c.textMuted, opacity: 1 }]}>{p?.email ?? ' '}</Text>
        <Text style={[st.nextLevel, dark && { color: c.textMuted, opacity: 1 }]}>{compact(toNext)} steps to level {level + 1}</Text>
        {p ? (
          <View style={st.since}>
            <Text style={st.sinceText}>Member since {new Date(p.createdAt).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</Text>
          </View>
        ) : null}
      </Band>
      </View>
      <ErrorText error={profile.error ?? settingsState.error} />

      <FadeIn delay={80}>
        <View style={{ flexDirection: 'row', gap: 12 }}>
          <StatTile icon="footsteps" label="Lifetime steps" value={s ? compact(lifetime) : '–'} color={c.onLime} bg={c.lime} />
          <StatTile icon="flash" label="Coins earned" value={s ? compact(s.lifetimeCoinsEarned) : '–'} color={c.white} bg={c.primary} />
          <StatTile icon="flame" label="Day streak" value={s?.currentStreakDays ?? '–'} color={c.white} bg={c.primaryDark} />
        </View>
      </FadeIn>

      <FadeIn delay={160}>
        <SectionTitle title={`Achievements · ${unlocked}/${badges.length}`} />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 12, paddingRight: 8 }}>
          {badges.map((b) => (
            <Pressable key={b.title} onPress={() => Alert.alert(b.title, b.unlocked ? 'Unlocked. Nice work!' : `How to unlock: ${b.hint}.`)} accessibilityRole="button" accessibilityLabel={b.title}>
              <AchievementCard a={b} />
            </Pressable>
          ))}
        </ScrollView>
      </FadeIn>

      <FadeIn delay={240}>
        <SectionTitle title="Preferences" />
        <Card style={{ gap: 0, paddingVertical: 6 }}>
          <ListRow
            icon="flag"
            title="Daily step target"
            subtitle={`${goal.toLocaleString()} steps`}
            onPress={() => {
              tap();
              setWheelOpen(true);
            }}
          />
          <Divider />
          <ListRow
            icon="person"
            title="Display name"
            subtitle={p?.displayName}
            right={<Ionicons name="chevron-forward" size={18} color={c.textMuted} />}
            onPress={() => {
              tap();
              setNameError(null);
              setName(p?.displayName ?? '');
              setEditingName(true);
            }}
          />
          <Divider />
          <ListRow
            icon="notifications"
            title="Notifications"
            subtitle={settings ? `${SETTING_TOGGLES.filter(({ key }) => settings[key]).length} of ${SETTING_TOGGLES.length} on` : undefined}
            right={<Ionicons name={showNotifications ? 'chevron-up' : 'chevron-down'} size={18} color={c.textMuted} />}
            onPress={() => toggle(setShowNotifications, showNotifications)}
          />
          {showNotifications && settings ? (
            <View>
              {SETTING_TOGGLES.map(({ key, label }) => (
                <View key={key}>
                  <Divider />
                  <ListRow
                    icon={TOGGLE_ICONS[key] ?? 'notifications'}
                    title={label}
                    right={
                      <Switch
                        value={settings[key]}
                        onValueChange={(v) => void updateSettings({ [key]: v })}
                        trackColor={{ false: c.surfaceAlt, true: c.primary }}
                        thumbColor={settings[key] ? c.lime : '#FFFFFF'}
                      />
                    }
                  />
                </View>
              ))}
              {settings.dailyReminder ? (
                <View style={{ gap: 10, paddingVertical: 12 }}>
                  <TextField label={`Reminder time (HH:MM, ${settings.timezone})`} icon="time-outline" value={reminderTime} onChangeText={setReminderTime} placeholder="20:00" />
                  <View style={{ flexDirection: 'row', gap: 10 }}>
                    <Button title="Save time" small style={{ flex: 1 }} onPress={saveReminderTime} />
                    <Button
                      title="Use device time zone"
                      variant="secondary"
                      small
                      style={{ flex: 1.3 }}
                      onPress={() => void updateSettings({ timezone: Intl.DateTimeFormat().resolvedOptions().timeZone })}
                    />
                  </View>
                </View>
              ) : null}
              {settingsError ? <Banner tone="red" text={settingsError} /> : null}
            </View>
          ) : null}
        </Card>
      </FadeIn>

      <FadeIn delay={320}>
        <SectionTitle title="Appearance" />
        <Card>
          <Segmented<ThemePreference>
            options={[
              { value: 'system', label: 'System' },
              { value: 'light', label: 'Light' },
              { value: 'dark', label: 'Dark' },
            ]}
            value={preference}
            onChange={setPreference}
          />
        </Card>
      </FadeIn>

      <FadeIn delay={400}>
        <SectionTitle title="Account" />
        <Card style={{ gap: 0, paddingVertical: 6 }}>
          <ListRow icon="log-out-outline" title="Log out" onPress={confirmLogout} />
          <Divider />
          <ListRow icon="trash-outline" title="Delete account" subtitle="Permanently remove your data" danger onPress={confirmDelete} />
        </Card>
      </FadeIn>

      <Modal visible={editingName} transparent animationType="slide" onRequestClose={() => setEditingName(false)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
          <Pressable style={st.backdrop} onPress={() => setEditingName(false)} accessibilityLabel="Close" />
          <View style={st.sheet}>
            <View style={st.grab} />
            <Text style={st.sheetTitle}>Edit display name</Text>
            <TextField label="Display name" icon="person-outline" value={name} onChangeText={(v) => { setName(v); setNameError(null); }} maxLength={200} error={nameError} />
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <Button title="Cancel" variant="outline" style={{ flex: 1 }} onPress={() => setEditingName(false)} />
              <Button title="Save" style={{ flex: 1.4 }} loading={saving} disabled={name.trim() === (p?.displayName ?? '') || name.trim().length === 0} onPress={() => void saveName()} />
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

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
    </Screen>
  );
}

const useStyles = makeStyles((t) => {
  const c = t.colors;
  return StyleSheet.create({
    headerGlow: { borderRadius: 28, margin: 2, backgroundColor: '#000000', shadowColor: '#8B5CF6', shadowOpacity: 0.6, shadowRadius: 26, shadowOffset: { width: 0, height: 6 }, elevation: 16 },
    nameRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
    skeleton: { width: 140, height: 22, borderRadius: 11, backgroundColor: 'rgba(255,255,255,0.1)', marginTop: 10 },
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)' },
    sheet: { backgroundColor: c.surface, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 20, paddingBottom: 32, gap: 14 },
    grab: { alignSelf: 'center', width: 44, height: 5, borderRadius: 3, backgroundColor: c.textMuted, opacity: 0.4 },
    sheetTitle: { color: c.text, fontSize: 20, fontWeight: '800', textAlign: 'center' },
    avatar: { width: 100, height: 100, borderRadius: 50, backgroundColor: t.dark ? '#0F0F12' : '#232323', alignItems: 'center', justifyContent: 'center' },
    avatarText: { color: c.lime, fontSize: 36, fontWeight: '900' },
    levelPill: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: c.lime, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 4, marginTop: -14 },
    levelText: { color: c.onLime, fontWeight: '900', fontSize: 12 },
    name: { color: c.white, fontSize: 24, fontWeight: '800' },
    email: { color: '#232323', fontSize: 14, fontWeight: '600', opacity: 0.75 },
    nextLevel: { color: '#232323', fontSize: 12, fontWeight: '700', opacity: 0.7, marginTop: 2 },
    since: { backgroundColor: '#232323', borderRadius: 999, paddingHorizontal: 14, paddingVertical: 6, marginTop: 8 },
    sinceText: { color: c.lime, fontWeight: '700', fontSize: 12 },
    badge: { width: 116, backgroundColor: c.surface, borderRadius: 20, padding: 14, alignItems: 'center', gap: 6, ...t.card, borderWidth: 2, borderColor: 'transparent' },
    badgeIcon: { width: 52, height: 52, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
    badgeTitle: { color: c.text, fontSize: 13, fontWeight: '800' },
    badgeHint: { color: c.textMuted, fontSize: 11, fontWeight: '600' },
  });
});
