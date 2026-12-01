import { NotificationSettingsSchema, ProfileSchema, type NotificationSettings } from '@fitbro/shared';
import { useCallback, useEffect, useState } from 'react';
import { Alert, StyleSheet, Switch, Text, View } from 'react-native';
import { useAuth } from '../../auth/AuthContext';
import { describeAuthError } from '../../auth/forms';
import { validateDisplayName } from '../../profile/displayName';
import { REMINDER_TIME_PATTERN, SETTING_TOGGLES } from '../../profile/notificationSettings';
import { ErrorText } from '../../ui/components';
import { useLoadOnFocus } from '../../ui/hooks';
import { Band, Banner, Button, Card, Divider, ListRow, Screen, SectionTitle, Segmented, TextField, type IconName } from '../../ui/kit';
import type { ThemePreference } from '../../ui/theme';
import { makeStyles, useTheme, useThemeContext } from '../../ui/ThemeContext';

const TOGGLE_ICONS: Record<string, IconName> = {
  coinsEarned: 'flash',
  capReached: 'trophy',
  redemption: 'gift',
  account: 'shield-checkmark',
  dailyReminder: 'alarm',
};

function initials(name: string | undefined): string {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '?';
}

export default function ProfileScreen() {
  const { api, session } = useAuth();
  const st = useStyles();
  const { colors: c } = useTheme();
  const { preference, setPreference } = useThemeContext();
  const loadProfile = useCallback(() => api.get('/profile', { schema: ProfileSchema }), [api]);
  const loadSettings = useCallback(() => api.get('/notifications/settings', { schema: NotificationSettingsSchema }), [api]);
  const profile = useLoadOnFocus(loadProfile);
  const settingsState = useLoadOnFocus(loadSettings);
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [settings, setSettings] = useState<NotificationSettings | null>(null);
  const [reminderTime, setReminderTime] = useState('');
  const [settingsError, setSettingsError] = useState<string | null>(null);

  useEffect(() => {
    if (profile.data) setName(profile.data.displayName);
  }, [profile.data]);
  useEffect(() => {
    if (settingsState.data) {
      setSettings(settingsState.data);
      setReminderTime(settingsState.data.reminderTime);
    }
  }, [settingsState.data]);

  const saveName = async () => {
    const invalid = validateDisplayName(name);
    setNameError(invalid);
    setSaved(false);
    if (invalid) return;
    setSaving(true);
    try {
      await api.patch('/profile', { body: { displayName: name }, schema: ProfileSchema });
      setSaved(true);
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
  return (
    <Screen refreshing={profile.loading && !p} onRefresh={() => void Promise.all([profile.reload(), settingsState.reload()])}>
      <Text style={st.title}>My Profile</Text>
      <Band style={{ alignItems: 'center', paddingVertical: 24 }}>
        <View style={st.avatar}>
          <Text style={st.avatarText}>{initials(p?.displayName)}</Text>
        </View>
        <Text style={st.name}>{p?.displayName ?? ' '}</Text>
        <Text style={st.email}>{p?.email ?? ' '}</Text>
        {p ? (
          <View style={st.since}>
            <Text style={st.sinceText}>Member since {new Date(p.createdAt).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</Text>
          </View>
        ) : null}
      </Band>
      <ErrorText error={profile.error ?? settingsState.error} />

      <SectionTitle title="Personal info" />
      <Card>
        <TextField label="Display name" icon="person-outline" value={name} onChangeText={setName} maxLength={200} error={nameError} />
        {saved ? <Banner tone="green" text="Saved." /> : null}
        <Button title="Save changes" small loading={saving} onPress={() => void saveName()} />
      </Card>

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

      <SectionTitle title="Notifications" />
      <Card style={{ gap: 0, paddingVertical: 6 }}>
        {settings
          ? SETTING_TOGGLES.map(({ key, label }, i) => (
              <View key={key}>
                {i > 0 ? <Divider /> : null}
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
            ))
          : null}
        {settings?.dailyReminder ? (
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
      </Card>

      <SectionTitle title="Account" />
      <Card style={{ gap: 0, paddingVertical: 6 }}>
        <ListRow icon="log-out-outline" title="Log out" onPress={confirmLogout} />
        <Divider />
        <ListRow icon="trash-outline" title="Delete account" subtitle="Permanently remove your data" danger onPress={confirmDelete} />
      </Card>
    </Screen>
  );
}

const useStyles = makeStyles((t) => {
  const c = t.colors;
  return StyleSheet.create({
    title: { color: c.primary, fontSize: 24, fontWeight: '800', textAlign: 'center' },
    avatar: { width: 96, height: 96, borderRadius: 48, backgroundColor: '#232323', alignItems: 'center', justifyContent: 'center', borderWidth: 4, borderColor: c.white },
    avatarText: { color: c.lime, fontSize: 34, fontWeight: '900' },
    name: { color: c.white, fontSize: 22, fontWeight: '800', marginTop: 6 },
    email: { color: '#232323', fontSize: 14, fontWeight: '600', opacity: 0.75 },
    since: { backgroundColor: '#232323', borderRadius: 999, paddingHorizontal: 14, paddingVertical: 6, marginTop: 4 },
    sinceText: { color: c.lime, fontWeight: '700', fontSize: 12 },
  });
});
