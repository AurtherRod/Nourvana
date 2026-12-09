import {
  NourvanaMeSchema,
  REWARD_CATEGORY_LABELS,
  TIERS,
  TIER_LABELS,
  TIER_THRESHOLDS,
  bmiCategory,
  computeBmi,
  type Language,
  type RewardCategory,
  type Sex,
} from '@fitbro/shared';
import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Linking, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../auth/AuthContext';
import { describeAuthError } from '../auth/forms';
import { BMI_LABELS, CATEGORY_ICONS, CONSENT_COPY, LANGUAGES, TIER_COPY } from '../member/copy';
import { toIsoDob } from '../member/dob';
import { COUNTRIES, COUNTRY_NAMES } from '../member/locations';
import { useMember } from '../member/MemberContext';
import { expoNotificationPermission } from '../onboarding/notifications';
import { requestOnboardingPermissions, type PermissionsOutcome } from '../onboarding/permissions';
import { getStepPermissionRequester } from '../onboarding/providers';
import { Banner, Button, TextField } from '../ui/kit';
import { BrandMark, Checkbox, ChoiceTile, Picker, StepDots, TierBadge } from '../ui/nv';
import { TIER_COLORS } from '../ui/theme';
import { makeStyles, useTheme } from '../ui/ThemeContext';

type Step =
  | 'language'
  | 'notice'
  | 'declined'
  | 'partner'
  | 'basics'
  | 'body'
  | 'location'
  | 'categories'
  | 'tiers'
  | 'permissions'
  | 'limit'
  | 'done';
const ORDER: Step[] = ['language', 'notice', 'partner', 'basics', 'body', 'location', 'categories', 'tiers', 'permissions', 'limit', 'done'];

const SEX_OPTIONS: ReadonlyArray<{ value: Sex; label: string }> = [
  { value: 'female', label: 'Female' },
  { value: 'male', label: 'Male' },
  { value: 'other', label: 'Other' },
  { value: 'prefer_not_to_say', label: 'Prefer not to say' },
];
const LIMIT_OPTIONS = [60, 120, 180, 240];

function Shell({ step, title, subtitle, children, footer, onBack }: { step: Step; title: string; subtitle?: string; children: ReactNode; footer: ReactNode; onBack?: () => void }) {
  const st = useStyles();
  const { colors: c } = useTheme();
  const insets = useSafeAreaInsets();
  const index = Math.max(0, ORDER.indexOf(step));
  return (
    <KeyboardAvoidingView style={st.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={[st.top, { paddingTop: insets.top + 12 }]}>
        <View style={st.topRow}>
          {onBack ? (
            <Ionicons name="chevron-back" size={24} color={c.text} onPress={onBack} accessibilityLabel="Back" />
          ) : (
            <View style={{ width: 24 }} />
          )}
          <Text style={st.brand}>Nourvana Club</Text>
          <View style={{ width: 24 }} />
        </View>
        <StepDots total={ORDER.length} index={index} />
      </View>
      <ScrollView contentContainerStyle={st.body} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <Text style={st.title}>{title}</Text>
        {subtitle ? <Text style={st.subtitle}>{subtitle}</Text> : null}
        <View style={{ gap: 12, marginTop: 8 }}>{children}</View>
      </ScrollView>
      <View style={[st.footer, { paddingBottom: insets.bottom + 16 }]}>{footer}</View>
    </KeyboardAvoidingView>
  );
}

export default function SetupScreen() {
  const { api, session } = useAuth();
  const member = useMember();
  const me = member.me;
  const router = useRouter();
  const st = useStyles();
  const { colors: c } = useTheme();

  const initialStep: Step = !me?.hasRequiredConsent ? 'language' : !me.hasDetails ? 'basics' : !me.hasCategories ? 'categories' : 'tiers';
  const [step, setStep] = useState<Step>(initialStep);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [language, setLanguage] = useState<Language>(me?.consent.language ?? 'en');
  const [requiredOk, setRequiredOk] = useState(false);
  const [partnerOk, setPartnerOk] = useState(false);
  const [name, setName] = useState(me?.displayName ?? '');
  const dobParts = me?.details?.dateOfBirth.split('-') ?? [];
  const [dobDay, setDobDay] = useState(dobParts[2] ?? '');
  const [dobMonth, setDobMonth] = useState(dobParts[1] ?? '');
  const [dobYear, setDobYear] = useState(dobParts[0] ?? '');
  const [sex, setSex] = useState<Sex | null>(me?.details?.sex ?? null);
  const [height, setHeight] = useState(me?.details ? String(me.details.heightCm) : '');
  const [weight, setWeight] = useState(me?.details ? String(me.details.weightKg) : '');
  const [city, setCity] = useState(me?.details?.city ?? '');
  const [country, setCountry] = useState(me?.details?.country ?? '');
  const [locState, setLocState] = useState<'idle' | 'asking' | 'granted' | 'denied'>('idle');
  const [categories, setCategories] = useState<RewardCategory[]>(me?.categories ?? []);
  const [perms, setPerms] = useState<PermissionsOutcome | null>(null);
  const [limit, setLimit] = useState<number | null>(me?.screenLimitMinutes ?? 120);

  const copy = CONSENT_COPY[language];
  const go = (s: Step) => {
    setError(null);
    setStep(s);
  };
  const back = (s: Step) => () => go(s);

  const heightNum = Number(height);
  const weightNum = Number(weight);
  const bodyValid = sex !== null && heightNum >= 50 && heightNum <= 260 && weightNum >= 15 && weightNum <= 400;
  const bmi = bodyValid ? computeBmi(heightNum, weightNum) : null;
  const dob = toIsoDob(dobDay, dobMonth, dobYear);

  // Location pop-up as soon as the step opens; dropdowns if it is denied.
  useEffect(() => {
    if (step !== 'location' || locState !== 'idle') return;
    setLocState('asking');
    void (async () => {
      try {
        const perm = await Location.requestForegroundPermissionsAsync();
        if (!perm.granted) {
          setLocState('denied');
          return;
        }
        const pos = await Location.getLastKnownPositionAsync() ?? (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Low }));
        const [place] = await Location.reverseGeocodeAsync({ latitude: pos.coords.latitude, longitude: pos.coords.longitude });
        if (place?.city || place?.subregion) setCity((v) => v || (place.city ?? place.subregion ?? ''));
        if (place?.country) setCountry((v) => v || (place.country ?? ''));
        setLocState('granted');
      } catch {
        setLocState('denied');
      }
    })();
  }, [step, locState]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(describeAuthError(e));
    } finally {
      setBusy(false);
    }
  };

  const saveConsent = () =>
    run(async () => {
      await api.post('/me/consent', { body: { language, required: true, partnerSharing: partnerOk } });
      go('basics');
    });
  const saveDetails = () =>
    run(async () => {
      const updated = await api.put('/me/details', {
        body: { displayName: name.trim(), dateOfBirth: dob, sex, heightCm: heightNum, weightKg: weightNum, city: city.trim(), country: country.trim() },
        schema: NourvanaMeSchema,
      });
      member.set(updated);
      go('categories');
    });
  const saveCategories = () =>
    run(async () => {
      member.set(await api.put('/me/categories', { body: { categories }, schema: NourvanaMeSchema }));
      go('tiers');
    });
  const askPermissions = () =>
    run(async () => {
      setPerms(await requestOnboardingPermissions({ steps: getStepPermissionRequester(), notifications: expoNotificationPermission }));
    });
  const saveLimit = (skip: boolean) =>
    run(async () => {
      if (!skip && limit) member.set(await api.put('/me/app-limit', { body: { screenLimitMinutes: limit }, schema: NourvanaMeSchema }));
      go('done');
    });
  const finish = () =>
    run(async () => {
      member.set(await api.post('/me/setup/complete', { schema: NourvanaMeSchema }));
      router.replace('/');
    });

  const errorBanner = error ? <Banner tone="red" text={error} /> : null;

  switch (step) {
    case 'language':
      return (
        <Shell step={step} title="Choose your language" subtitle="भाषा चुनें · ভাষা বেছে নিন" footer={<Button title="Continue" icon="arrow-forward" onPress={() => go('notice')} />}>
          {LANGUAGES.map((l) => (
            <ChoiceTile key={l.value} selected={language === l.value} title={l.native} subtitle={l.label} onPress={() => setLanguage(l.value)} />
          ))}
        </Shell>
      );
    case 'notice':
      return (
        <Shell
          step={step}
          title={copy.noticeTitle}
          subtitle={copy.noticeIntro}
          onBack={back('language')}
          footer={
            <View style={{ gap: 10 }}>
              <Checkbox checked={requiredOk} onChange={setRequiredOk} label={copy.requiredLabel} />
              <Button title={copy.agree} disabled={!requiredOk} onPress={() => go('partner')} />
              <Button title={copy.noThanks} variant="outline" onPress={() => go('declined')} />
            </View>
          }
        >
          <View style={st.card}>
            {copy.dataItems.map((d) => (
              <View key={d.data} style={st.dataRow}>
                <Ionicons name="ellipse" size={8} color={c.primary} style={{ marginTop: 7 }} />
                <View style={{ flex: 1 }}>
                  <Text style={st.dataTitle}>{d.data}</Text>
                  <Text style={st.dataPurpose}>{d.purpose}</Text>
                </View>
              </View>
            ))}
          </View>
          <View style={st.card}>
            <Text style={st.dataTitle}>{copy.rightsTitle}</Text>
            <Text style={st.dataPurpose}>{copy.rights}</Text>
            <Text style={st.link} onPress={() => router.push('/legal/privacy')}>
              {copy.privacyLink}
            </Text>
          </View>
        </Shell>
      );
    case 'declined':
      return (
        <Shell
          step="notice"
          title={copy.noThanksTitle}
          subtitle={copy.noThanksBody}
          footer={
            <View style={{ gap: 10 }}>
              <Button title={copy.continue} onPress={() => go('notice')} />
              <Button title="Exit" variant="outline" onPress={() => void session.logout()} />
            </View>
          }
        >
          <View style={{ alignItems: 'center', paddingVertical: 24 }}>
            <BrandMark size={84} />
          </View>
        </Shell>
      );
    case 'partner':
      return (
        <Shell
          step={step}
          title={copy.partnerTitle}
          subtitle={copy.partnerBody}
          onBack={back('notice')}
          footer={
            <View style={{ gap: 10 }}>
              {errorBanner}
              <Button title={copy.continue} icon="arrow-forward" loading={busy} onPress={() => void saveConsent()} />
            </View>
          }
        >
          <View style={st.card}>
            <Checkbox checked={partnerOk} onChange={setPartnerOk} label={copy.partnerLabel} />
          </View>
          <Banner tone="blue" icon="shield-checkmark-outline" text="You can change this any time in Profile, Privacy and consent." />
        </Shell>
      );
    case 'basics':
      return (
        <Shell
          step={step}
          title="About you"
          subtitle="Step 1 of 3 · Your name and date of birth."
          footer={
            <View style={{ gap: 10 }}>
              {errorBanner}
              <Button title="Continue" icon="arrow-forward" disabled={!name.trim() || !dob} onPress={() => go('body')} />
            </View>
          }
        >
          <TextField label="Full name" icon="person-outline" placeholder="Your name" value={name} onChangeText={setName} maxLength={50} />
          <Text style={st.fieldLabel}>Date of birth</Text>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <TextField placeholder="DD" keyboardType="number-pad" maxLength={2} value={dobDay} onChangeText={setDobDay} />
            </View>
            <View style={{ flex: 1 }}>
              <TextField placeholder="MM" keyboardType="number-pad" maxLength={2} value={dobMonth} onChangeText={setDobMonth} />
            </View>
            <View style={{ flex: 1.4 }}>
              <TextField placeholder="YYYY" keyboardType="number-pad" maxLength={4} value={dobYear} onChangeText={setDobYear} />
            </View>
          </View>
          {dobYear.length === 4 && !dob ? <Text style={st.error}>Enter a valid date of birth.</Text> : null}
        </Shell>
      );
    case 'body':
      return (
        <Shell
          step={step}
          title="Your body basics"
          subtitle="Step 2 of 3 · Sex, height and weight are needed to calculate your BMI."
          onBack={back('basics')}
          footer={<Button title="Continue" icon="arrow-forward" disabled={!bodyValid} onPress={() => go('location')} />}
        >
          <Text style={st.fieldLabel}>Sex</Text>
          <View style={st.chips}>
            {SEX_OPTIONS.map((o) => (
              <Text key={o.value} onPress={() => setSex(o.value)} style={[st.chip, sex === o.value && st.chipOn]}>
                {o.label}
              </Text>
            ))}
          </View>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <TextField label="Height (cm)" icon="resize-outline" placeholder="165" keyboardType="decimal-pad" maxLength={5} value={height} onChangeText={setHeight} />
            </View>
            <View style={{ flex: 1 }}>
              <TextField label="Weight (kg)" icon="barbell-outline" placeholder="62" keyboardType="decimal-pad" maxLength={5} value={weight} onChangeText={setWeight} />
            </View>
          </View>
          {bmi !== null ? (
            <View style={st.bmiCard}>
              <View>
                <Text style={st.bmiLabel}>Your BMI</Text>
                <Text style={st.bmiValue}>{bmi.toFixed(1)}</Text>
              </View>
              <View style={{ flex: 1, alignItems: 'flex-end', gap: 4 }}>
                <Text style={st.bmiCat}>{BMI_LABELS[bmiCategory(bmi)]}</Text>
                <Text style={st.bmiNote}>Indian cut-offs (23 / 25). Not used for your score or tier.</Text>
              </View>
            </View>
          ) : null}
        </Shell>
      );
    case 'location':
      return (
        <Shell
          step={step}
          title="Where are you based?"
          subtitle="Step 3 of 3 · We use this to show rewards available near you."
          onBack={back('body')}
          footer={
            <View style={{ gap: 10 }}>
              {errorBanner}
              <Button title="Save and continue" icon="arrow-forward" loading={busy} disabled={!city.trim() || !country.trim()} onPress={() => void saveDetails()} />
            </View>
          }
        >
          {locState === 'asking' ? (
            <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
              <ActivityIndicator color={c.primary} />
              <Text style={st.dataPurpose}>Finding your city…</Text>
            </View>
          ) : null}
          {locState === 'granted' ? (
            <>
              <Banner tone="green" icon="location" text="Filled in from your location. You can edit it." />
              <TextField label="City" icon="business-outline" value={city} onChangeText={setCity} maxLength={80} />
              <TextField label="Country" icon="flag-outline" value={country} onChangeText={setCountry} maxLength={80} />
            </>
          ) : null}
          {locState === 'denied' ? (
            <>
              <Picker label="Country" icon="flag-outline" placeholder="Select country" options={COUNTRY_NAMES} value={country} onChange={(v) => { setCountry(v); setCity(''); }} />
              <Picker label="City" icon="business-outline" placeholder={country ? 'Select city' : 'Select a country first'} options={COUNTRIES[country] ?? []} value={city} onChange={setCity} />
            </>
          ) : null}
        </Shell>
      );
    case 'categories':
      return (
        <Shell
          step={step}
          title="What rewards do you want?"
          subtitle="Pick at least one. Your Rewards Vault is filtered to these."
          footer={
            <View style={{ gap: 10 }}>
              {errorBanner}
              <Button title="Continue" icon="arrow-forward" loading={busy} disabled={categories.length === 0} onPress={() => void saveCategories()} />
            </View>
          }
        >
          {(Object.keys(REWARD_CATEGORY_LABELS) as RewardCategory[]).map((cat) => {
            const on = categories.includes(cat);
            return (
              <ChoiceTile
                key={cat}
                icon={CATEGORY_ICONS[cat]}
                title={REWARD_CATEGORY_LABELS[cat]}
                selected={on}
                onPress={() => setCategories((prev) => (on ? prev.filter((x) => x !== cat) : [...prev, cat]))}
                right={<Ionicons name={on ? 'checkbox' : 'square-outline'} size={22} color={on ? c.primary : c.textFaint} />}
              />
            );
          })}
        </Shell>
      );
    case 'tiers':
      return (
        <Shell
          step={step}
          title="Your membership"
          subtitle="Nour is free and yours from day one. Higher tiers are earned with points only."
          footer={<Button title="Start with Nour" icon="leaf" onPress={() => go('permissions')} />}
        >
          {TIERS.map((tier) => {
            const active = tier === 'nour';
            const col = TIER_COLORS[tier];
            return (
              <View key={tier} style={[st.tierCard, active ? { borderColor: col.fg } : { opacity: 0.5 }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <TierBadge tier={tier} />
                  {active ? (
                    <Ionicons name="checkmark-circle" size={22} color={col.fg} />
                  ) : (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                      <Ionicons name="lock-closed" size={14} color={c.textMuted} />
                      <Text style={st.dataPurpose}>{TIER_THRESHOLDS[tier].toLocaleString('en-IN')} pts</Text>
                    </View>
                  )}
                </View>
                <Text style={st.dataTitle}>{active ? 'Free · selected' : TIER_COPY[tier].tagline}</Text>
                <Text style={st.dataPurpose}>{TIER_COPY[tier].perks.join(' · ')}</Text>
              </View>
            );
          })}
        </Shell>
      );
    case 'permissions':
      return (
        <Shell
          step={step}
          title="Let’s connect your day"
          subtitle="Allow step sync and reminders so your score updates by itself."
          footer={
            <View style={{ gap: 10 }}>
              {errorBanner}
              {perms ? (
                <Button title="Continue" icon="arrow-forward" onPress={() => go('limit')} />
              ) : (
                <>
                  <Button title="Allow access" icon="checkmark" loading={busy} onPress={() => void askPermissions()} />
                  <Button title="Not now" variant="outline" onPress={() => go('limit')} />
                </>
              )}
            </View>
          }
        >
          <PermissionRow icon="footsteps" title="Step sync" body="Reads steps from your phone’s health app." state={perms?.steps} />
          <PermissionRow icon="phone-portrait-outline" title="Screen time" body="Phones don’t share screen time with apps, so you log it from Home in a few taps." state="manual" />
          <PermissionRow icon="notifications-outline" title="Notifications" body="Streak reminders and tier-up moments." state={perms?.notifications} />
          {perms?.showStepDeniedExplanation ? (
            <View style={{ gap: 8 }}>
              <Banner tone="amber" text="Step sync is off. You can still log steps by hand, or turn it on in Settings." />
              <Button title="Open settings" variant="secondary" small onPress={() => void Linking.openSettings()} />
            </View>
          ) : null}
        </Shell>
      );
    case 'limit':
      return (
        <Shell
          step={step}
          title="Set your own app limit"
          subtitle="Stay at or under your daily screen-time limit to earn a 150 point discipline bonus."
          footer={
            <View style={{ gap: 10 }}>
              {errorBanner}
              <Button title="Save limit" icon="checkmark" loading={busy} disabled={!limit} onPress={() => void saveLimit(false)} />
              <Button title="Skip for now" variant="outline" onPress={() => void saveLimit(true)} />
            </View>
          }
        >
          <View style={st.chips}>
            {LIMIT_OPTIONS.map((m) => (
              <Text key={m} onPress={() => setLimit(m)} style={[st.chip, st.chipWide, limit === m && st.chipOn]}>
                {m / 60} h a day
              </Text>
            ))}
          </View>
          <Banner tone="blue" icon="information-circle-outline" text="Screen time under 5 hours also earns 2 points for every minute below." />
        </Shell>
      );
    case 'done':
      return (
        <Shell step={step} title="Welcome to the club" subtitle="You’re in the Nour tier with 0 points. Your first points are a walk away." footer={<View style={{ gap: 10 }}>{errorBanner}<Button title="Go to my dashboard" icon="arrow-forward" loading={busy} onPress={() => void finish()} /></View>}>
          <View style={{ alignItems: 'center', gap: 16, paddingVertical: 20 }}>
            <BrandMark size={96} />
            <TierBadge tier="nour" />
            <Text style={[st.dataPurpose, { textAlign: 'center' }]}>
              {TIER_LABELS.rise} unlocks at {TIER_THRESHOLDS.rise.toLocaleString('en-IN')} points.
            </Text>
          </View>
        </Shell>
      );
  }
}

function PermissionRow({ icon, title, body, state }: { icon: keyof typeof Ionicons.glyphMap; title: string; body: string; state?: 'granted' | 'denied' | 'manual' }) {
  const st = useStyles();
  const { colors: c } = useTheme();
  const badge = useMemo(() => {
    if (state === 'granted') return { icon: 'checkmark-circle' as const, color: c.success };
    if (state === 'denied') return { icon: 'close-circle' as const, color: c.danger };
    if (state === 'manual') return { icon: 'create-outline' as const, color: c.textMuted };
    return null;
  }, [state, c]);
  return (
    <View style={[st.card, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}>
      <View style={st.permIcon}>
        <Ionicons name={icon} size={20} color={c.primary} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={st.dataTitle}>{title}</Text>
        <Text style={st.dataPurpose}>{body}</Text>
      </View>
      {badge ? <Ionicons name={badge.icon} size={22} color={badge.color} /> : null}
    </View>
  );
}

const useStyles = makeStyles((t) => {
  const c = t.colors;
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.bg },
    top: { paddingHorizontal: 20, gap: 14, paddingBottom: 8 },
    topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    brand: { color: c.text, fontWeight: '800', fontSize: 15, letterSpacing: 0.3 },
    body: { padding: 20, paddingBottom: 24, gap: 6 },
    title: { color: c.text, fontSize: 28, fontWeight: '800', letterSpacing: -0.5 },
    subtitle: { color: c.textMuted, fontSize: 15, lineHeight: 22 },
    footer: { paddingHorizontal: 20, paddingTop: 12, gap: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border, backgroundColor: c.bg },
    card: { backgroundColor: c.surface, borderRadius: 18, padding: 16, gap: 10, ...t.card },
    dataRow: { flexDirection: 'row', gap: 10 },
    dataTitle: { color: c.text, fontSize: 15, fontWeight: '700' },
    dataPurpose: { color: c.textMuted, fontSize: 13, lineHeight: 19 },
    link: { color: c.highlight, fontWeight: '800', fontSize: 14 },
    fieldLabel: { fontSize: 14, fontWeight: '700', color: c.text },
    error: { color: c.danger, fontSize: 13, fontWeight: '600' },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: { paddingHorizontal: 16, paddingVertical: 11, borderRadius: 999, borderWidth: 1.5, borderColor: c.border, backgroundColor: c.surface, color: c.text, fontWeight: '700', overflow: 'hidden' },
    chipWide: { minWidth: '47%', textAlign: 'center' },
    chipOn: { backgroundColor: c.primary, borderColor: c.primary, color: c.onPrimary },
    bmiCard: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: c.primarySoft, borderRadius: 18, padding: 16 },
    bmiLabel: { color: c.textMuted, fontSize: 12, fontWeight: '700' },
    bmiValue: { color: c.text, fontSize: 34, fontWeight: '900', letterSpacing: -1 },
    bmiCat: { color: c.highlight, fontSize: 16, fontWeight: '800' },
    bmiNote: { color: c.textMuted, fontSize: 12, textAlign: 'right' },
    tierCard: { backgroundColor: c.surface, borderRadius: 18, padding: 16, gap: 8, borderWidth: 1.5, borderColor: c.border },
    permIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: c.primarySoft, alignItems: 'center', justifyContent: 'center' },
  });
});
