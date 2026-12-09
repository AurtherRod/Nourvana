import {
  NourvanaMeSchema,
  REWARD_CATEGORY_LABELS,
  TIERS,
  TIER_LABELS,
  TIER_THRESHOLDS,
  type Language,
  type RewardCategory,
  type Sex,
} from '@fitbro/shared';
import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Linking, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useAuth } from '../auth/AuthContext';
import { describeAuthError } from '../auth/forms';
import { BMI_LABELS, CONSENT_COPY, LANGUAGES, TIER_COPY } from '../member/copy';
import { toIsoDob } from '../member/dob';
import { formatMinutes } from '../member/format';
import { COUNTRIES, COUNTRY_NAMES } from '../member/locations';
import { useMember } from '../member/MemberContext';
import { expoNotificationPermission } from '../onboarding/notifications';
import { hasUsageAccess, openUsageAccessSettings, screenTimeSupported } from '../metrics/native';
import { getStepPermissionRequester } from '../onboarding/providers';
import { hasLocationAccess, requestLocationAccess } from '../location/tracking';
import { getHealthAdapter } from '../sync/runtime';
import {
  bmiInsight,
  cmToIn,
  formatHeight,
  formatWeight,
  healthyWeightRange,
  inToCm,
  kgToLb,
  lbToKg,
  limitPreview,
  nextStep,
  prevStep,
  progressOf,
  resumeStep,
  sectionOf,
  type HeightUnit,
  type SetupStep,
  type WeightUnit,
} from '../setup/logic';
import { locateCity } from '../setup/locate';
import { Benefit, BigChoice, BmiGauge, Confetti, DigitInput, HeroIcon, Ruler, SetupShell, UnitToggle, WhyNote } from '../setup/ui';
import { Banner, Button, TextField, tap } from '../ui/kit';
import { Checkbox, Picker, TierBadge } from '../ui/nv';
import { TIER_COLORS } from '../ui/theme';
import { makeStyles, useTheme } from '../ui/ThemeContext';

const SEX_OPTIONS: ReadonlyArray<{ value: Sex; label: string; icon: 'female' | 'male' | 'male-female' | 'eye-off-outline' }> = [
  { value: 'female', label: 'Female', icon: 'female' },
  { value: 'male', label: 'Male', icon: 'male' },
  { value: 'other', label: 'Other', icon: 'male-female' },
  { value: 'prefer_not_to_say', label: 'Prefer not to say', icon: 'eye-off-outline' },
];
const LANGUAGE_FLAGS: Record<Language, string> = { en: 'Aa', hi: 'अ', bn: 'অ' };
const CATEGORY_EMOJI: Record<RewardCategory, string> = { entertainment: '🎬', food_beverage: '☕', e_commerce: '🛍️', travel: '✈️' };
const CATEGORY_HINT: Record<RewardCategory, string> = {
  entertainment: 'Movies, music, events',
  food_beverage: 'Cafés, dining, delivery',
  e_commerce: 'Fashion, gadgets, home',
  travel: 'Stays, flights, rides',
};
const LIMIT_CHOICES = [60, 90, 120, 180, 240];

export default function SetupScreen() {
  const { api, session } = useAuth();
  const member = useMember();
  const me = member.me;
  const router = useRouter();
  const st = useStyles();
  const { colors: c } = useTheme();

  const [step, setStep] = useState<SetupStep>(() => resumeStep(me));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Privacy
  const [language, setLanguage] = useState<Language>(me?.consent.language ?? 'en');
  const [requiredOk, setRequiredOk] = useState(false);
  const [partnerOk, setPartnerOk] = useState(false);
  const [expanded, setExpanded] = useState(false);
  // About you
  const [name, setName] = useState(me?.displayName ?? '');
  const dobParts = me?.details?.dateOfBirth.split('-') ?? [];
  const [dd, setDd] = useState(dobParts[2] ?? '');
  const [mm, setMm] = useState(dobParts[1] ?? '');
  const [yyyy, setYyyy] = useState(dobParts[0] ?? '');
  const [sex, setSex] = useState<Sex | null>(me?.details?.sex ?? null);
  const [heightCm, setHeightCm] = useState(me?.details?.heightCm ?? 165);
  const [weightKg, setWeightKg] = useState(me?.details?.weightKg ?? 62);
  const [hUnit, setHUnit] = useState<HeightUnit>('cm');
  const [wUnit, setWUnit] = useState<WeightUnit>('kg');
  const [city, setCity] = useState(me?.details?.city ?? '');
  const [country, setCountry] = useState(me?.details?.country ?? '');
  const [locState, setLocState] = useState<'idle' | 'asking' | 'granted' | 'denied' | 'manual'>('idle');
  // Club
  const [categories, setCategories] = useState<RewardCategory[]>(me?.categories ?? []);
  const [stepsPerm, setStepsPerm] = useState<'granted' | 'denied' | null>(null);
  const [usageOk, setUsageOk] = useState(false);
  const [walksOk, setWalksOk] = useState<boolean | null>(null);
  const [limit, setLimit] = useState<number>(me?.screenLimitMinutes ?? 120);

  const mmRef = useRef<TextInput>(null);
  const yyyyRef = useRef<TextInput>(null);
  const copy = CONSENT_COPY[language];
  const dob = toIsoDob(dd, mm, yyyy);
  const firstName = name.trim().split(/\s+/)[0] ?? '';

  const go = (s: SetupStep) => {
    setError(null);
    setStep(s);
  };
  const next = () => go(nextStep(step));
  const back = prevStep(step);
  const onBack = back && !(step === 'categories' && me?.hasDetails) ? () => go(back) : undefined;
  /** Short pause so the tap feedback is visible before auto-advancing. */
  const advanceSoon = () => setTimeout(next, 260);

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

  // Location pop-up when the step opens. Every call has a time limit; on denial, timeout or
  // failure the member gets dropdowns, and they can always skip to typing it themselves.
  useEffect(() => {
    if (step !== 'location' || locState !== 'idle') return;
    setLocState('asking');
    let cancelled = false;
    void locateCity({
      requestPermission: () => Location.requestForegroundPermissionsAsync(),
      lastKnown: () => Location.getLastKnownPositionAsync({ maxAge: 24 * 3_600_000 }),
      current: () => Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Low }),
      reverseGeocode: (coords) => Location.reverseGeocodeAsync(coords),
    }).then((r) => {
      if (cancelled) return;
      if (r.status === 'found') {
        if (r.city) setCity((v) => v || r.city);
        if (r.country) setCountry((v) => v || r.country);
        setLocState('granted');
      } else {
        setLocState('denied');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [step, locState]);

  // Required access: re-check when the member comes back from Settings.
  useEffect(() => {
    if (step !== 'steps' && step !== 'screentime' && step !== 'walks') return;
    if (step === 'screentime' && Platform.OS !== 'android') {
      next();
      return;
    }
    const check = async () => {
      if (step === 'screentime') setUsageOk(hasUsageAccess());
      else if (step === 'walks') {
        if (await hasLocationAccess()) setWalksOk(true);
      } else {
        const adapter = await getHealthAdapter();
        if (adapter && (await adapter.hasPermission().catch(() => false))) setStepsPerm('granted');
      }
    };
    void check();
    const sub = AppState.addEventListener('change', (appState) => {
      if (appState === 'active') void check();
    });
    return () => sub.remove();
    // `next` is recreated every render; the effect only needs to run when the step changes.
  }, [step]);

  const shell = { stepKey: step, section: sectionOf(step), progress: progressOf(step), onBack };
  const errorBanner = error ? <Banner tone="red" text={error} /> : null;

  switch (step) {
    case 'language':
      return (
        <SetupShell {...shell} hero={<HeroIcon icon="language" />} title="Choose your language" subtitle="भाषा चुनें · ভাষা বেছে নিন">
          {LANGUAGES.map((l) => (
            <BigChoice
              key={l.value}
              emoji={LANGUAGE_FLAGS[l.value]}
              title={l.native}
              subtitle={l.label}
              selected={language === l.value}
              onPress={() => {
                setLanguage(l.value);
                advanceSoon();
              }}
            />
          ))}
        </SetupShell>
      );

    case 'notice':
      return (
        <SetupShell
          {...shell}
          hero={<HeroIcon icon="shield-checkmark" badge="lock-closed" />}
          title={copy.noticeTitle}
          subtitle={copy.noticeIntro}
          footer={
            <>
              <Checkbox checked={requiredOk} onChange={setRequiredOk} label={copy.requiredLabel} />
              <Button title={copy.agree} disabled={!requiredOk} onPress={next} />
              <Text style={st.textLink} onPress={() => go('declined')}>
                {copy.noThanks}
              </Text>
            </>
          }
        >
          <View style={st.card}>
            {(expanded ? copy.dataItems : copy.dataItems.slice(0, 3)).map((d) => (
              <View key={d.data} style={st.dataRow}>
                <Ionicons name="checkmark-circle" size={18} color={c.success} style={{ marginTop: 1 }} />
                <View style={{ flex: 1 }}>
                  <Text style={st.dataTitle}>{d.data}</Text>
                  <Text style={st.muted}>{d.purpose}</Text>
                </View>
              </View>
            ))}
            {copy.dataItems.length > 3 ? (
              <Pressable onPress={() => setExpanded((v) => !v)} hitSlop={8}>
                <Text style={st.link}>{expanded ? 'Show less' : `Show all ${copy.dataItems.length}`}</Text>
              </Pressable>
            ) : null}
          </View>
          <WhyNote icon="hand-left-outline" text={`${copy.rightsTitle}: ${copy.rights}`} />
          <Text style={st.link} onPress={() => router.push('/legal/privacy')}>
            {copy.privacyLink} →
          </Text>
        </SetupShell>
      );

    case 'declined':
      return (
        <SetupShell
          {...shell}
          hero={<HeroIcon icon="heart-outline" tint={c.lime} />}
          title={copy.noThanksTitle}
          subtitle={copy.noThanksBody}
          footer={
            <>
              <Button title={copy.continue} onPress={() => go('notice')} />
              <Button title="Exit" variant="outline" onPress={() => void session.logout()} />
            </>
          }
        />
      );

    case 'partner':
      return (
        <SetupShell
          {...shell}
          hero={<HeroIcon icon="people" badge="gift" tint={c.highlight} />}
          title={copy.partnerTitle}
          subtitle={copy.partnerBody}
          footer={
            <>
              {errorBanner}
              <Button
                title={copy.continue}
                icon="arrow-forward"
                loading={busy}
                onPress={() =>
                  void run(async () => {
                    await api.post('/me/consent', { body: { language, required: true, partnerSharing: partnerOk } });
                    next();
                  })
                }
              />
            </>
          }
        >
          <BigChoice
            icon="flash"
            title="Yes, share with partners"
            subtitle="Faster redemptions with a one-time token"
            selected={partnerOk}
            onPress={() => setPartnerOk(true)}
          />
          <BigChoice icon="pricetag-outline" title="No, just give me codes" subtitle="Coupon codes and links only" selected={!partnerOk} onPress={() => setPartnerOk(false)} />
          <WhyNote icon="sync-outline" text="You can change this any time in Profile, Privacy and consent." />
        </SetupShell>
      );

    case 'name':
      return (
        <SetupShell
          {...shell}
          hero={<HeroIcon icon="hand-right-outline" />}
          title="What should we call you?"
          subtitle="This is how you’ll appear in the club."
          footer={<Button title="Continue" icon="arrow-forward" disabled={!name.trim()} onPress={next} />}
        >
          <TextField
            icon="person-outline"
            placeholder="Your name"
            value={name}
            onChangeText={setName}
            maxLength={50}
            autoFocus
            autoCapitalize="words"
            returnKeyType="next"
            onSubmitEditing={() => name.trim() && next()}
          />
        </SetupShell>
      );

    case 'dob':
      return (
        <SetupShell
          {...shell}
          hero={<HeroIcon icon="calendar" badge="sparkles" />}
          title={firstName ? `Nice to meet you, ${firstName}. When’s your birthday?` : 'When’s your birthday?'}
          footer={<Button title="Continue" icon="arrow-forward" disabled={!dob} onPress={next} />}
        >
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <DigitInput
              label="Day"
              placeholder="DD"
              maxLength={2}
              value={dd}
              autoFocus
              onChangeText={(v) => {
                setDd(v);
                if (v.length === 2) mmRef.current?.focus();
              }}
            />
            <DigitInput
              ref={mmRef}
              label="Month"
              placeholder="MM"
              maxLength={2}
              value={mm}
              onChangeText={(v) => {
                setMm(v);
                if (v.length === 2) yyyyRef.current?.focus();
              }}
            />
            <DigitInput ref={yyyyRef} label="Year" placeholder="YYYY" maxLength={4} flex={1.5} value={yyyy} onChangeText={setYyyy} onSubmitEditing={() => dob && next()} />
          </View>
          {yyyy.length === 4 && !dob ? <Text style={st.error}>That date doesn’t look right. Check the day and month.</Text> : null}
          <WhyNote text="Used to set up your account. It is never shown to partners." />
        </SetupShell>
      );

    case 'sex':
      return (
        <SetupShell {...shell} title="Which best describes you?" subtitle="Needed, with height and weight, to calculate your BMI.">
          {SEX_OPTIONS.map((o) => (
            <BigChoice
              key={o.value}
              icon={o.icon}
              title={o.label}
              selected={sex === o.value}
              onPress={() => {
                setSex(o.value);
                advanceSoon();
              }}
            />
          ))}
        </SetupShell>
      );

    case 'height':
      return (
        <SetupShell
          {...shell}
          title="How tall are you?"
          subtitle="Scroll the ruler to set your height."
          footer={<Button title="Continue" icon="arrow-forward" onPress={next} />}
        >
          <UnitToggle options={['cm', 'ft'] as const} value={hUnit} onChange={setHUnit} />
          {hUnit === 'cm' ? (
            <Ruler key="cm" min={100} max={230} value={Math.round(heightCm)} onChange={setHeightCm} label={(v) => formatHeight(v, 'cm')} />
          ) : (
            <Ruler key="in" min={40} max={90} majorEvery={12} value={cmToIn(heightCm)} onChange={(v) => setHeightCm(inToCm(v))} label={(v) => formatHeight(inToCm(v), 'ft')} />
          )}
        </SetupShell>
      );

    case 'weight':
      return (
        <SetupShell
          {...shell}
          title="What’s your weight?"
          subtitle="Private to you. It is only used for your BMI."
          footer={<Button title="See my BMI" icon="arrow-forward" onPress={next} />}
        >
          <UnitToggle options={['kg', 'lb'] as const} value={wUnit} onChange={setWUnit} />
          {wUnit === 'kg' ? (
            <Ruler key="kg" min={30} max={200} step={0.5} value={weightKg} onChange={setWeightKg} label={(v) => formatWeight(v, 'kg')} />
          ) : (
            <Ruler key="lb" min={66} max={440} value={kgToLb(weightKg)} onChange={(v) => setWeightKg(lbToKg(v))} label={(v) => `${v} lb`} />
          )}
        </SetupShell>
      );

    case 'bmi': {
      const ins = bmiInsight(heightCm, weightKg);
      const range = healthyWeightRange(heightCm);
      return (
        <SetupShell
          {...shell}
          title={`Your BMI is ${ins.bmi.toFixed(1)}`}
          subtitle={ins.message}
          footer={<Button title="Continue" icon="arrow-forward" onPress={next} />}
        >
          <View style={st.card}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
              <Text style={st.bmiBig}>{ins.bmi.toFixed(1)}</Text>
              <Text style={st.bmiCat}>{BMI_LABELS[ins.category]}</Text>
            </View>
            <BmiGauge bmi={ins.bmi} />
          </View>
          <View style={st.statRow}>
            <View style={st.stat}>
              <Text style={st.statLabel}>Healthy range for {formatHeight(heightCm, hUnit)}</Text>
              <Text style={st.statValue}>
                {wUnit === 'kg' ? `${range.min}–${range.max} kg` : `${kgToLb(range.min)}–${kgToLb(range.max)} lb`}
              </Text>
            </View>
          </View>
          <WhyNote icon="shield-checkmark-outline" text="Indian cut-offs (23 and 25). BMI is just for you: it never affects your score or tier." />
        </SetupShell>
      );
    }

    case 'location':
      return (
        <SetupShell
          {...shell}
          hero={<HeroIcon icon="location" />}
          title="Where are you based?"
          subtitle="So we can show rewards that are available near you."
          footer={
            <>
              {errorBanner}
              <Button
                title="Save and continue"
                icon="arrow-forward"
                loading={busy}
                disabled={!city.trim() || !country.trim()}
                onPress={() =>
                  void run(async () => {
                    member.set(
                      await api.put('/me/details', {
                        body: { displayName: name.trim(), dateOfBirth: dob, sex, heightCm, weightKg, city: city.trim(), country: country.trim() },
                        schema: NourvanaMeSchema,
                      }),
                    );
                    next();
                  })
                }
              />
            </>
          }
        >
          {locState === 'asking' ? (
            <View style={{ gap: 14 }}>
              <View style={st.finding}>
                <ActivityIndicator color={c.primary} />
                <Text style={st.muted}>Finding your city…</Text>
              </View>
              <Text style={st.link} onPress={() => setLocState('denied')}>
                Choose it myself →
              </Text>
            </View>
          ) : null}
          {locState === 'granted' || locState === 'manual' ? (
            <>
              {locState === 'granted' ? <Banner tone="green" icon="navigate" text="Filled in from your location. Edit it if it’s off." /> : null}
              <TextField label="City" icon="business-outline" value={city} onChangeText={setCity} maxLength={80} />
              <TextField label="Country" icon="flag-outline" value={country} onChangeText={setCountry} maxLength={80} />
            </>
          ) : null}
          {locState === 'denied' ? (
            <>
              <Picker label="Country" icon="flag-outline" placeholder="Select country" options={COUNTRY_NAMES} value={country} onChange={(v) => { setCountry(v); setCity(''); }} />
              {country && !COUNTRIES[country] ? (
                <TextField label="City" icon="business-outline" value={city} onChangeText={setCity} maxLength={80} />
              ) : (
                <Picker label="City" icon="business-outline" placeholder={country ? 'Select city' : 'Pick a country first'} options={COUNTRIES[country] ?? []} value={city} onChange={setCity} />
              )}
              <Text style={st.link} onPress={() => setLocState('manual')}>
                My city isn’t listed, type it instead →
              </Text>
            </>
          ) : null}
        </SetupShell>
      );

    case 'categories':
      return (
        <SetupShell
          {...shell}
          title="What would you love to be rewarded with?"
          subtitle="Pick as many as you like. We’ll fill your Rewards Vault with these."
          footer={
            <>
              {errorBanner}
              <Button
                title={categories.length ? `Continue with ${categories.length}` : 'Pick at least one'}
                icon="arrow-forward"
                loading={busy}
                disabled={categories.length === 0}
                onPress={() =>
                  void run(async () => {
                    member.set(await api.put('/me/categories', { body: { categories }, schema: NourvanaMeSchema }));
                    next();
                  })
                }
              />
            </>
          }
        >
          <View style={st.grid}>
            {(Object.keys(REWARD_CATEGORY_LABELS) as RewardCategory[]).map((cat) => {
              const on = categories.includes(cat);
              return (
                <BigChoice
                  key={cat}
                  compact
                  multi
                  emoji={CATEGORY_EMOJI[cat]}
                  title={REWARD_CATEGORY_LABELS[cat]}
                  subtitle={CATEGORY_HINT[cat]}
                  selected={on}
                  onPress={() => setCategories((p) => (on ? p.filter((x) => x !== cat) : [...p, cat]))}
                />
              );
            })}
          </View>
        </SetupShell>
      );

    case 'tiers':
      return (
        <SetupShell
          {...shell}
          title="Your path through the club"
          subtitle="Everyone starts at Nour for free. The rest are earned with points, never bought."
          footer={<Button title="Start at Nour" icon="leaf" onPress={next} />}
        >
          <View style={{ gap: 0 }}>
            {TIERS.map((tier, i) => {
              const active = tier === 'nour';
              const col = TIER_COLORS[tier];
              return (
                <View key={tier} style={{ flexDirection: 'row', gap: 14 }}>
                  <View style={{ alignItems: 'center', width: 30 }}>
                    <View style={[st.node, { backgroundColor: active ? col.fg : c.surfaceAlt, borderColor: col.fg }]}>
                      <Ionicons name={active ? 'checkmark' : 'lock-closed'} size={14} color={active ? '#FFFFFF' : c.textMuted} />
                    </View>
                    {i < TIERS.length - 1 ? <View style={[st.line, { backgroundColor: active ? col.fg : c.border }]} /> : null}
                  </View>
                  <View style={[st.tierCard, active && { borderColor: col.fg, backgroundColor: col.bg }, !active && { opacity: 0.6 }]}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <TierBadge tier={tier} size="sm" />
                      <Text style={st.muted}>{active ? 'You’re here' : `${TIER_THRESHOLDS[tier].toLocaleString('en-IN')} pts`}</Text>
                    </View>
                    <Text style={[st.dataTitle, active && { color: '#23263A' }]}>{TIER_COPY[tier].perks.join(' · ')}</Text>
                  </View>
                </View>
              );
            })}
          </View>
        </SetupShell>
      );

    case 'steps':
      return (
        <SetupShell
          {...shell}
          hero={<HeroIcon icon="footsteps" badge="sync" />}
          title="Connect your step data"
          subtitle="Required. Your points come only from steps your phone counts, so every member plays fair."
          footer={
            stepsPerm === 'granted' ? (
              <Button title="Continue" icon="arrow-forward" onPress={next} />
            ) : (
              <>
                {errorBanner}
                <Button
                  title={stepsPerm === 'denied' ? 'Try again' : 'Connect step data'}
                  icon="link"
                  loading={busy}
                  onPress={() =>
                    void run(async () => {
                      let r: 'granted' | 'denied' = 'denied';
                      try {
                        r = await getStepPermissionRequester().requestStepPermission();
                      } catch {
                        r = 'denied';
                      }
                      setStepsPerm(r);
                      if (r === 'granted') advanceSoon();
                    })
                  }
                />
                {stepsPerm === 'denied' ? <Button title="Open app settings" variant="secondary" onPress={() => void Linking.openSettings()} /> : null}
              </>
            )
          }
        >
          <Benefit icon="flash" title="10 points per 100 steps" body="Up to 1,200 points a day, counted by your phone." />
          <Benefit icon="shield-checkmark-outline" title="No typed numbers" body="Steps entered by hand in a health app don’t count. Only measured steps do." />
          <Benefit icon="eye-off-outline" title="Read only" body="We never write to your health data. Sleep is read too, if you allow it." />
          {stepsPerm === 'granted' ? <Banner tone="green" text="Step data connected." /> : null}
          {stepsPerm === 'denied' ? <Banner tone="amber" text="Step access is needed to use Nourvana Club. Allow it, or turn it on in Settings." /> : null}
        </SetupShell>
      );

    case 'walks':
      return (
        <SetupShell
          {...shell}
          hero={<HeroIcon icon="navigate" badge="footsteps" tint={c.highlight} />}
          title="Prove your steps were walked"
          subtitle="Required. Like the best step-reward apps, we only count steps your phone sees you moving for. Shaking the phone or a car ride won’t count."
          footer={
            walksOk ? (
              <Button title="Continue" icon="arrow-forward" onPress={next} />
            ) : (
              <>
                {errorBanner}
                <Button
                  title={walksOk === false ? 'Try again' : 'Allow location'}
                  icon="navigate-outline"
                  loading={busy}
                  onPress={() =>
                    void run(async () => {
                      const ok = await requestLocationAccess();
                      setWalksOk(ok);
                      if (ok) advanceSoon();
                    })
                  }
                />
                {walksOk === false ? <Button title="Open app settings" variant="secondary" onPress={() => void Linking.openSettings()} /> : null}
              </>
            )
          }
        >
          <View style={st.card}>
            <Text style={st.dataTitle}>When asked, choose</Text>
            <Text style={st.muted}>1. “While using the app”, with Precise location on.</Text>
            {Platform.OS === 'android' ? (
              <Text style={st.muted}>2. Settings opens: tap Permissions → Location → “Allow all the time”, then come back.</Text>
            ) : (
              <Text style={st.muted}>2. Then “Change to Always Allow”, so walks count even when the app is closed.</Text>
            )}
          </View>
          <Benefit icon="lock-closed-outline" title="Private by design" body="Used only to check your steps. Kept 30 days, then deleted. Never shared with partners." />
          <Benefit icon="battery-charging-outline" title="Easy on battery" body="A point is saved only after you move about 20 m, so a phone lying still costs little." />
          {Platform.OS === 'android' ? (
            <Benefit icon="notifications-outline" title="A small notification" body="Android shows “Verifying your walks” while this runs. That’s expected." />
          ) : null}
          {walksOk ? <Banner tone="green" text="Walk verification is on." /> : null}
          {walksOk === false ? (
            <Banner tone="amber" text="Location all the time, with precise location, is needed. Open settings, choose Location, then “Allow all the time”." />
          ) : null}
        </SetupShell>
      );

    case 'screentime':
      if (Platform.OS !== 'android') return null;
      return (
        <SetupShell
          {...shell}
          hero={<HeroIcon icon="phone-portrait" badge="time" tint={c.highlight} />}
          title="Let your phone measure screen time"
          subtitle="Required. Turn on Usage access for Nourvana Club so screen-time points come from real usage, not guesses."
          footer={
            usageOk ? (
              <Button title="Continue" icon="arrow-forward" onPress={next} />
            ) : (
              <>
                <Button title="Open Usage access" icon="settings-outline" disabled={!screenTimeSupported} onPress={openUsageAccessSettings} />
                <Text style={st.textLink} onPress={() => setUsageOk(hasUsageAccess())}>
                  I’ve turned it on
                </Text>
              </>
            )
          }
        >
          <View style={st.card}>
            <Text style={st.dataTitle}>How to turn it on</Text>
            <Text style={st.muted}>1. Tap Open Usage access.</Text>
            <Text style={st.muted}>2. Find Nourvana Club in the list.</Text>
            <Text style={st.muted}>3. Switch on “Permit usage access”, then come back.</Text>
          </View>
          <Benefit icon="trending-down" title="Up to 600 points a day" body="2 points for every minute under 5 hours, paid after the day ends." />
          <Benefit icon="eye-off-outline" title="Totals only" body="We read your total screen time. We don’t look at or share which apps you use." />
          {usageOk ? <Banner tone="green" text="Screen time connected." /> : null}
          {!screenTimeSupported ? <Banner tone="red" text="This build can’t read screen time. Update the app to continue." /> : null}
        </SetupShell>
      );

    case 'notifications':
      return (
        <SetupShell
          {...shell}
          hero={<HeroIcon icon="notifications" badge="flame" tint={c.lime} />}
          title="Never lose your streak"
          subtitle="A gentle nudge when your streak is at risk, and a cheer when you rise a tier."
          onSkip={next}
          footer={
            <>
              <Button
                title="Turn on reminders"
                icon="notifications-outline"
                loading={busy}
                onPress={() =>
                  void run(async () => {
                    try {
                      await expoNotificationPermission.requestNotificationPermission();
                    } catch {
                      /* denied is fine */
                    }
                    next();
                  })
                }
              />
              <Text style={st.textLink} onPress={next}>
                Not now
              </Text>
            </>
          }
        >
          <View style={st.preview}>
            <View style={st.previewIcon}>
              <Ionicons name="leaf" size={16} color="#F2CC8F" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={st.previewApp}>NOURVANA CLUB · now</Text>
              <Text style={st.dataTitle}>Your 6-day streak is waiting 🔥</Text>
              <Text style={st.muted}>A short walk today keeps your 1.30x multiplier.</Text>
            </View>
          </View>
        </SetupShell>
      );

    case 'limit': {
      const p = limitPreview(limit);
      return (
        <SetupShell
          {...shell}
          hero={<HeroIcon icon="hourglass" badge="phone-portrait" />}
          title="Set your daily screen-time goal"
          subtitle="Stay at or under it, as measured by your phone, and you earn a 150 point discipline bonus."
          onSkip={next}
          footer={
            <>
              {errorBanner}
              <Button
                title={`Set ${formatMinutes(limit)} a day`}
                icon="checkmark"
                loading={busy}
                onPress={() =>
                  void run(async () => {
                    member.set(await api.put('/me/app-limit', { body: { screenLimitMinutes: limit }, schema: NourvanaMeSchema }));
                    next();
                  })
                }
              />
            </>
          }
        >
          <View style={st.chips}>
            {LIMIT_CHOICES.map((m) => (
              <Pressable
                key={m}
                onPress={() => {
                  tap();
                  setLimit(m);
                }}
                style={[st.chip, limit === m && st.chipOn]}
                accessibilityRole="radio"
                accessibilityState={{ selected: limit === m }}
              >
                <Text style={[st.chipText, limit === m && st.chipTextOn]}>{formatMinutes(m)}</Text>
              </Pressable>
            ))}
          </View>
          <View style={st.card}>
            <Text style={st.statLabel}>A day at your goal earns</Text>
            <Text style={st.bmiBig}>+{p.total} pts</Text>
            <Text style={st.muted}>
              {p.screenPoints} for staying under 5 hours, plus the {p.bonus} point bonus, paid after the day ends. Before your streak multiplier.
            </Text>
          </View>
        </SetupShell>
      );
    }

    case 'ready':
      return (
        <View style={{ flex: 1 }}>
          <SetupShell
            {...shell}
            onBack={undefined}
            hero={<HeroIcon icon="leaf" badge="checkmark" size={128} />}
            title={firstName ? `You’re in, ${firstName}!` : 'You’re in!'}
            subtitle="Welcome to Nourvana Club. Here’s your starting point."
            footer={
              <>
                {errorBanner}
                <Button
                  title="Go to my dashboard"
                  icon="arrow-forward"
                  loading={busy}
                  onPress={() =>
                    void run(async () => {
                      member.set(await api.post('/me/setup/complete', { schema: NourvanaMeSchema }));
                      router.replace('/');
                    })
                  }
                />
              </>
            }
          >
            <View style={st.card}>
              <SummaryRow icon="leaf" label="Tier" value={`${TIER_LABELS.nour} · 0 points`} />
              <SummaryRow icon="trending-up" label="Next tier" value={`${TIER_LABELS.rise} at ${TIER_THRESHOLDS.rise.toLocaleString('en-IN')} points`} />
              <SummaryRow icon="pricetags" label="Rewards" value={categories.map((x) => REWARD_CATEGORY_LABELS[x]).join(', ') || '–'} />
              <SummaryRow icon="hourglass" label="Screen goal" value={me?.screenLimitMinutes ? `${formatMinutes(me.screenLimitMinutes)} a day` : 'Not set'} />
              <SummaryRow icon="footsteps" label="Steps" value="Counted when GPS shows you walking" />
              {Platform.OS === 'android' ? <SummaryRow icon="phone-portrait" label="Screen time" value="Measured by your phone" /> : null}
            </View>
            <WhyNote icon="bulb-outline" text="Tip: 10,000 steps plus a 2-hour screen day earns about 1,600 points. That’s Rise in a single day." />
          </SetupShell>
          <Confetti run />
        </View>
      );
  }
}

function SummaryRow({ icon, label, value }: { icon: keyof typeof Ionicons.glyphMap; label: string; value: string }) {
  const st = useStyles();
  const { colors: c } = useTheme();
  return (
    <View style={st.summary}>
      <Ionicons name={icon} size={18} color={c.primary} />
      <Text style={st.summaryLabel}>{label}</Text>
      <Text style={st.summaryValue} numberOfLines={2}>
        {value}
      </Text>
    </View>
  );
}

const useStyles = makeStyles((t) => {
  const c = t.colors;
  return StyleSheet.create({
    card: { backgroundColor: c.surface, borderRadius: 22, padding: 16, gap: 12, ...t.card },
    dataRow: { flexDirection: 'row', gap: 10 },
    dataTitle: { color: c.text, fontSize: 15, fontWeight: '700' },
    muted: { color: c.textMuted, fontSize: 13, lineHeight: 19 },
    link: { color: c.highlight, fontWeight: '800', fontSize: 14 },
    textLink: { color: c.textMuted, fontWeight: '700', fontSize: 15, textAlign: 'center', paddingVertical: 6 },
    error: { color: c.danger, fontSize: 13, fontWeight: '600' },
    grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
    bmiBig: { color: c.text, fontSize: 40, fontWeight: '900', letterSpacing: -1.2 },
    bmiCat: { color: c.highlight, fontSize: 18, fontWeight: '800' },
    statRow: { flexDirection: 'row', gap: 12 },
    stat: { flex: 1, backgroundColor: c.surfaceAlt, borderRadius: 16, padding: 14, gap: 4 },
    statLabel: { color: c.textMuted, fontSize: 12, fontWeight: '700' },
    statValue: { color: c.text, fontSize: 20, fontWeight: '800' },
    finding: { flexDirection: 'row', gap: 10, alignItems: 'center' },
    node: { width: 30, height: 30, borderRadius: 15, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
    line: { width: 3, flex: 1, minHeight: 18, borderRadius: 2 },
    tierCard: { flex: 1, backgroundColor: c.surface, borderRadius: 18, padding: 14, gap: 8, borderWidth: 1.5, borderColor: c.border, marginBottom: 12 },
    preview: { flexDirection: 'row', gap: 12, backgroundColor: c.surface, borderRadius: 20, padding: 14, ...t.card },
    previewIcon: { width: 34, height: 34, borderRadius: 10, backgroundColor: '#3D405B', alignItems: 'center', justifyContent: 'center' },
    previewApp: { color: c.textFaint, fontSize: 11, fontWeight: '800', letterSpacing: 0.6 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
    chip: { paddingHorizontal: 18, paddingVertical: 12, borderRadius: 999, borderWidth: 2, borderColor: c.border, backgroundColor: c.surface },
    chipOn: { backgroundColor: c.primary, borderColor: c.primary },
    chipText: { color: c.text, fontWeight: '800', fontSize: 15 },
    chipTextOn: { color: c.onPrimary },
    summary: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    summaryLabel: { color: c.textMuted, fontSize: 14, fontWeight: '700', width: 92 },
    summaryValue: { flex: 1, color: c.text, fontSize: 14, fontWeight: '700', textAlign: 'right' },
  });
});
