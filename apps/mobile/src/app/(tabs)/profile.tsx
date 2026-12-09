import {
  ConsentStateSchema,
  NotificationSettingsSchema,
  NourvanaMeSchema,
  ProfileSchema,
  REWARD_CATEGORY_LABELS,
  computeBmi,
  type NotificationSettings,
  type RewardCategory,
} from '@fitbro/shared';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Alert, KeyboardAvoidingView, LayoutAnimation, Modal, Platform, Pressable, Share, StyleSheet, Switch, Text, View } from 'react-native';
import { useAuth } from '../../auth/AuthContext';
import { describeAuthError } from '../../auth/forms';
import { BMI_LABELS, CATEGORY_ICONS, LANGUAGES } from '../../member/copy';
import { formatMinutes } from '../../member/format';
import { useMember } from '../../member/MemberContext';
import { REMINDER_TIME_PATTERN, SETTING_TOGGLES } from '../../profile/notificationSettings';
import { ErrorText } from '../../ui/components';
import { FadeIn } from '../../ui/FadeIn';
import { useLoadOnFocus } from '../../ui/hooks';
import { Banner, Button, Card, Divider, ListRow, Screen, SectionTitle, Segmented, TextField, tap, type IconName } from '../../ui/kit';
import { ChoiceTile, TierBadge } from '../../ui/nv';
import type { ThemePreference } from '../../ui/theme';
import { makeStyles, useTheme, useThemeContext } from '../../ui/ThemeContext';

const TOGGLE_ICONS: Record<string, IconName> = {
  coinsEarned: 'sparkles',
  capReached: 'trophy',
  redemption: 'gift',
  account: 'shield-checkmark',
  dailyReminder: 'alarm',
};
const SEX_LABELS = { male: 'Male', female: 'Female', other: 'Other', prefer_not_to_say: 'Prefer not to say' } as const;

function initials(name: string | undefined): string {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '?';
}

function EditSheet({ visible, title, onClose, children }: { visible: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const st = useStyles();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <Pressable style={st.backdrop} onPress={onClose} accessibilityLabel="Close" />
        <View style={st.sheet}>
          <View style={st.grab} />
          <Text style={st.sheetTitle}>{title}</Text>
          {children}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export default function ProfileScreen() {
  const { api, session } = useAuth();
  const member = useMember();
  const me = member.me;
  const router = useRouter();
  const st = useStyles();
  const { colors: c } = useTheme();
  const { preference, setPreference } = useThemeContext();
  const loadProfile = useCallback(() => api.get('/profile', { schema: ProfileSchema }), [api]);
  const loadSettings = useCallback(() => api.get('/notifications/settings', { schema: NotificationSettingsSchema }), [api]);
  const profile = useLoadOnFocus(loadProfile);
  const settingsState = useLoadOnFocus(loadSettings);

  const [sheet, setSheet] = useState<'body' | 'categories' | 'limit' | null>(null);
  const [height, setHeight] = useState('');
  const [weight, setWeight] = useState('');
  const [cats, setCats] = useState<RewardCategory[]>([]);
  const [limit, setLimit] = useState(120);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [settings, setSettings] = useState<NotificationSettings | null>(null);
  const [reminderTime, setReminderTime] = useState('');
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [consentBusy, setConsentBusy] = useState(false);

  useEffect(() => {
    if (settingsState.data) {
      setSettings(settingsState.data);
      setReminderTime(settingsState.data.reminderTime);
    }
  }, [settingsState.data]);

  const openSheet = (s: 'body' | 'categories' | 'limit') => {
    tap();
    setSheetError(null);
    if (me?.details) {
      setHeight(String(me.details.heightCm));
      setWeight(String(me.details.weightKg));
    }
    setCats(me?.categories ?? []);
    setLimit(me?.screenLimitMinutes ?? 120);
    setSheet(s);
  };
  const save = async (fn: () => Promise<unknown>) => {
    setSaving(true);
    setSheetError(null);
    try {
      await fn();
      setSheet(null);
    } catch (e) {
      setSheetError(describeAuthError(e));
    } finally {
      setSaving(false);
    }
  };
  const h = Number(height);
  const w = Number(weight);
  const bodyValid = h >= 50 && h <= 260 && w >= 15 && w <= 400;

  const updateSettings = async (patch: Partial<NotificationSettings>) => {
    setSettingsError(null);
    if (settings) setSettings({ ...settings, ...patch });
    try {
      setSettings(await api.put('/notifications/settings', { body: patch, schema: NotificationSettingsSchema }));
    } catch (e) {
      setSettingsError(describeAuthError(e));
      void settingsState.reload();
    }
  };

  const setPartner = async (granted: boolean) => {
    setConsentBusy(true);
    try {
      await api.put('/me/consent/partner', { body: { granted }, schema: ConsentStateSchema });
      await member.refresh();
    } catch (e) {
      Alert.alert('Could not update consent', describeAuthError(e));
    } finally {
      setConsentBusy(false);
    }
  };

  const downloadData = async () => {
    try {
      const data = await api.get<Record<string, unknown>>('/me/export');
      await Share.share({ title: 'My Nourvana Club data', message: JSON.stringify(data, null, 2) });
    } catch (e) {
      Alert.alert('Could not export your data', describeAuthError(e));
    }
  };

  const confirmLogout = () =>
    Alert.alert('Log out?', 'You can log back in at any time.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Log out', onPress: () => void session.logout() },
    ]);
  const confirmDelete = (title: string, body: string) =>
    Alert.alert(title, body, [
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

  if (!me) return <Screen><ErrorText error={member.error} /></Screen>;
  const p = profile.data;
  const language = LANGUAGES.find((l) => l.value === me.consent.language)?.label ?? 'English';

  return (
    <Screen refreshing={profile.loading && !p} onRefresh={() => void Promise.all([member.refresh(), profile.reload(), settingsState.reload()])}>
      <View style={st.hero}>
        <View style={st.avatar}>
          <Text style={st.avatarText}>{initials(me.displayName)}</Text>
        </View>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={st.name} numberOfLines={1}>{me.displayName}</Text>
          <Text style={st.email} numberOfLines={1}>{p?.email ?? ' '}</Text>
          <TierBadge tier={me.tier} size="sm" />
        </View>
      </View>
      <ErrorText error={profile.error ?? settingsState.error} />

      {me.inviteCode ? (
        <FadeIn>
          <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Ionicons name="key-outline" size={22} color={c.primary} />
            <View style={{ flex: 1 }}>
              <Text style={st.label}>Your invite code</Text>
              <Text style={st.code} selectable>{me.inviteCode}</Text>
            </View>
            <Button title="Share" small variant="secondary" onPress={() => void Share.share({ message: `Join me on Nourvana Club. My invite code is ${me.inviteCode}.` })} />
          </Card>
        </FadeIn>
      ) : null}

      <FadeIn delay={60}>
        <SectionTitle title="Health details" />
        <Card>
          <View style={st.bmiRow}>
            <View>
              <Text style={st.label}>BMI</Text>
              <Text style={st.bmi}>{me.bmi ? me.bmi.value.toFixed(1) : '–'}</Text>
            </View>
            <View style={{ flex: 1, alignItems: 'flex-end', gap: 2 }}>
              <Text style={st.bmiCat}>{me.bmi ? BMI_LABELS[me.bmi.category] : 'Not set'}</Text>
              <Text style={st.muted}>Indian cut-offs. Not part of your score.</Text>
            </View>
          </View>
          <Divider />
          <ListRow icon="resize" title="Height and weight" subtitle={me.details ? `${me.details.heightCm} cm · ${me.details.weightKg} kg` : 'Add your details'} onPress={() => openSheet('body')} />
          {me.details ? (
            <>
              <Divider />
              <ListRow icon="calendar" title="Date of birth" subtitle={new Date(`${me.details.dateOfBirth}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })} />
              <Divider />
              <ListRow icon="person" title="Sex" subtitle={SEX_LABELS[me.details.sex]} />
              <Divider />
              <ListRow icon="location" title="Location" subtitle={`${me.details.city}, ${me.details.country}`} />
            </>
          ) : null}
        </Card>
      </FadeIn>

      <FadeIn delay={120}>
        <SectionTitle title="Club preferences" />
        <Card style={{ gap: 0, paddingVertical: 6 }}>
          <ListRow icon="pricetags" title="Reward categories" subtitle={me.categories.map((x) => REWARD_CATEGORY_LABELS[x]).join(', ') || 'None'} onPress={() => openSheet('categories')} />
          <Divider />
          <ListRow icon="hourglass" title="Daily app limit" subtitle={me.screenLimitMinutes ? formatMinutes(me.screenLimitMinutes) : 'Not set'} onPress={() => openSheet('limit')} />
          <Divider />
          <ListRow
            icon="notifications"
            title="Notifications"
            subtitle={settings ? `${SETTING_TOGGLES.filter(({ key }) => settings[key]).length} of ${SETTING_TOGGLES.length} on` : undefined}
            right={<Ionicons name={showNotifications ? 'chevron-up' : 'chevron-down'} size={18} color={c.textMuted} />}
            onPress={() => {
              LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
              tap();
              setShowNotifications((v) => !v);
            }}
          />
          {showNotifications && settings ? (
            <View>
              {SETTING_TOGGLES.map(({ key, label }) => (
                <View key={key}>
                  <Divider />
                  <ListRow
                    icon={TOGGLE_ICONS[key] ?? 'notifications'}
                    title={label.replace(/coins?/gi, 'points')}
                    right={<Switch value={settings[key]} onValueChange={(v) => void updateSettings({ [key]: v })} trackColor={{ false: c.surfaceAlt, true: c.primary }} thumbColor="#FFFFFF" />}
                  />
                </View>
              ))}
              {settings.dailyReminder ? (
                <View style={{ gap: 10, paddingVertical: 12 }}>
                  <TextField label={`Reminder time (HH:MM, ${settings.timezone})`} icon="time-outline" value={reminderTime} onChangeText={setReminderTime} placeholder="20:00" />
                  <Button
                    title="Save time"
                    small
                    onPress={() => (REMINDER_TIME_PATTERN.test(reminderTime) ? void updateSettings({ reminderTime }) : setSettingsError('Reminder time must be HH:MM (24 hour).'))}
                  />
                </View>
              ) : null}
              {settingsError ? <Banner tone="red" text={settingsError} /> : null}
            </View>
          ) : null}
        </Card>
      </FadeIn>

      <FadeIn delay={180}>
        <SectionTitle title="Privacy and consent" />
        <Card style={{ gap: 0, paddingVertical: 6 }}>
          <ListRow
            icon="share-social"
            title="Share with reward partners"
            subtitle="Categories and tier only, as a one-time token when you claim"
            right={<Switch value={me.consent.partnerSharing} disabled={consentBusy} onValueChange={(v) => void setPartner(v)} trackColor={{ false: c.surfaceAlt, true: c.primary }} thumbColor="#FFFFFF" />}
          />
          <Divider />
          <ListRow icon="document-text" title="Required consent" subtitle={`Given · policy ${me.consent.policyVersion ?? '–'} · ${language}`} />
          <Divider />
          <ListRow
            icon="close-circle"
            title="Withdraw required consent"
            subtitle="Closes your account and deletes your data"
            onPress={() => confirmDelete('Withdraw consent?', 'Nourvana Club cannot run without this consent, so withdrawing it deletes your account and personal data. This cannot be undone.')}
          />
          <Divider />
          <ListRow icon="download" title="Download my data" subtitle="Everything we hold about you, as JSON" onPress={() => void downloadData()} />
          <Divider />
          <ListRow icon="help-buoy" title="Grievance contact" subtitle="Raise a privacy complaint" onPress={() => router.push('/legal/contact')} />
        </Card>
      </FadeIn>

      <FadeIn delay={240}>
        <SectionTitle title="Legal" />
        <Card style={{ gap: 0, paddingVertical: 6 }}>
          <ListRow icon="lock-closed" title="Privacy Policy" onPress={() => router.push('/legal/privacy')} />
          <Divider />
          <ListRow icon="reader" title="Terms of Use" onPress={() => router.push('/legal/terms')} />
          <Divider />
          <ListRow icon="ellipse" title="Cookie Policy" onPress={() => router.push('/legal/cookies')} />
          <Divider />
          <ListRow icon="mail" title="Contact" onPress={() => router.push('/legal/contact')} />
        </Card>
      </FadeIn>

      <FadeIn delay={300}>
        <SectionTitle title="Appearance" />
        <Card>
          <Segmented<ThemePreference>
            options={[{ value: 'system', label: 'System' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]}
            value={preference}
            onChange={setPreference}
          />
        </Card>
      </FadeIn>

      <FadeIn delay={360}>
        <SectionTitle title="Account" />
        <Card style={{ gap: 0, paddingVertical: 6 }}>
          <ListRow icon="log-out-outline" title="Log out" onPress={confirmLogout} />
          <Divider />
          <ListRow icon="trash-outline" title="Delete account" subtitle="Permanently remove your data" danger onPress={() => confirmDelete('Delete account?', 'This permanently deletes your account and personal data. This cannot be undone.')} />
        </Card>
      </FadeIn>

      <EditSheet visible={sheet === 'body'} title="Height and weight" onClose={() => setSheet(null)}>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}><TextField label="Height (cm)" keyboardType="decimal-pad" maxLength={5} value={height} onChangeText={setHeight} /></View>
          <View style={{ flex: 1 }}><TextField label="Weight (kg)" keyboardType="decimal-pad" maxLength={5} value={weight} onChangeText={setWeight} /></View>
        </View>
        {bodyValid ? <Text style={st.muted}>New BMI: {computeBmi(h, w).toFixed(1)}</Text> : null}
        {sheetError ? <Banner tone="red" text={sheetError} /> : null}
        <Button
          title="Save and recalculate"
          loading={saving}
          disabled={!bodyValid}
          onPress={() => void save(async () => member.set(await api.put('/me/body', { body: { heightCm: h, weightKg: w }, schema: NourvanaMeSchema })))}
        />
      </EditSheet>

      <EditSheet visible={sheet === 'categories'} title="Reward categories" onClose={() => setSheet(null)}>
        {(Object.keys(REWARD_CATEGORY_LABELS) as RewardCategory[]).map((cat) => {
          const on = cats.includes(cat);
          return (
            <ChoiceTile
              key={cat}
              icon={CATEGORY_ICONS[cat]}
              title={REWARD_CATEGORY_LABELS[cat]}
              selected={on}
              onPress={() => setCats((prev) => (on ? prev.filter((x) => x !== cat) : [...prev, cat]))}
              right={<Ionicons name={on ? 'checkbox' : 'square-outline'} size={22} color={on ? c.primary : c.textFaint} />}
            />
          );
        })}
        {sheetError ? <Banner tone="red" text={sheetError} /> : null}
        <Button
          title="Save"
          loading={saving}
          disabled={cats.length === 0}
          onPress={() => void save(async () => member.set(await api.put('/me/categories', { body: { categories: cats }, schema: NourvanaMeSchema })))}
        />
      </EditSheet>

      <EditSheet visible={sheet === 'limit'} title="Daily app limit" onClose={() => setSheet(null)}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {[60, 90, 120, 180, 240, 300].map((m) => (
            <Text key={m} onPress={() => setLimit(m)} style={[st.chip, limit === m && st.chipOn]}>
              {formatMinutes(m)}
            </Text>
          ))}
        </View>
        <Text style={st.muted}>Stay at or under this to earn the 150 point discipline bonus.</Text>
        {sheetError ? <Banner tone="red" text={sheetError} /> : null}
        <Button
          title="Save"
          loading={saving}
          onPress={() => void save(async () => member.set(await api.put('/me/app-limit', { body: { screenLimitMinutes: limit }, schema: NourvanaMeSchema })))}
        />
      </EditSheet>
    </Screen>
  );
}

const useStyles = makeStyles((t) => {
  const c = t.colors;
  return StyleSheet.create({
    hero: { flexDirection: 'row', alignItems: 'center', gap: 16, backgroundColor: c.surface, borderRadius: 26, padding: 18, ...t.card },
    avatar: { width: 72, height: 72, borderRadius: 24, backgroundColor: t.dark ? c.primarySoft : c.primary, alignItems: 'center', justifyContent: 'center' },
    avatarText: { color: t.dark ? c.primary : '#F2CC8F', fontSize: 26, fontWeight: '900' },
    name: { color: c.text, fontSize: 22, fontWeight: '800' },
    email: { color: c.textMuted, fontSize: 13, fontWeight: '600' },
    label: { color: c.textMuted, fontSize: 12, fontWeight: '700' },
    code: { color: c.text, fontSize: 18, fontWeight: '900', letterSpacing: 1.5 },
    bmiRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    bmi: { color: c.text, fontSize: 32, fontWeight: '900', letterSpacing: -1 },
    bmiCat: { color: c.highlight, fontSize: 16, fontWeight: '800' },
    muted: { color: c.textMuted, fontSize: 12 },
    chip: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 999, borderWidth: 1.5, borderColor: c.border, color: c.text, fontWeight: '700', overflow: 'hidden' },
    chipOn: { backgroundColor: c.primary, borderColor: c.primary, color: c.onPrimary },
    backdrop: { flex: 1, backgroundColor: c.overlay },
    sheet: { backgroundColor: c.surface, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 20, paddingBottom: 32, gap: 12 },
    grab: { alignSelf: 'center', width: 44, height: 5, borderRadius: 3, backgroundColor: c.border },
    sheetTitle: { color: c.text, fontSize: 20, fontWeight: '800', textAlign: 'center' },
  });
});
