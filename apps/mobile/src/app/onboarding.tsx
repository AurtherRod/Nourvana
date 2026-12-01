import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ONBOARDING_PAGES } from '../onboarding/content';
import { isPermissionsStep, nextStep, permissionsStepIndex } from '../onboarding/flow';
import { expoNotificationPermission } from '../onboarding/notifications';
import { useOnboarding } from '../onboarding/OnboardingContext';
import { requestOnboardingPermissions, STEP_PERMISSION_EXPLANATION } from '../onboarding/permissions';
import { getStepPermissionRequester } from '../onboarding/providers';
import { Banner, Button, type IconName } from '../ui/kit';
import { radius } from '../ui/theme';
import { makeStyles, useTheme } from '../ui/ThemeContext';

const PAGE_ART: Record<number, { badges: Array<{ icon: IconName; text: string }> }> = {
  0: { badges: [{ icon: 'trophy', text: 'Rewards' }, { icon: 'flame', text: '7-day streak' }] },
  1: { badges: [{ icon: 'footsteps', text: '8,420 steps' }, { icon: 'pulse', text: 'Auto sync' }] },
  2: { badges: [{ icon: 'flash', text: '+8 coins' }, { icon: 'speedometer', text: 'Daily cap 10' }] },
  3: { badges: [{ icon: 'gift', text: 'Vouchers' }, { icon: 'cafe', text: 'Free coffee' }] },
};

function Art({ icon, badges }: { icon: IconName; badges: Array<{ icon: IconName; text: string }> }) {
  const st = useStyles();
  const t = useTheme();
  const float = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(float, { toValue: 1, duration: 1800, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(float, { toValue: 0, duration: 1800, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [float]);
  const up = float.interpolate({ inputRange: [0, 1], outputRange: [0, -10] });
  const down = float.interpolate({ inputRange: [0, 1], outputRange: [0, 8] });
  return (
    <LinearGradient colors={t.dark ? ['#2E2A44', '#232323'] : ['#E7E0FF', '#F6F4FE']} style={st.art}>
      <View style={st.ring1} />
      <View style={st.ring2} />
      <Animated.View style={{ transform: [{ translateY: up }] }}>
        <LinearGradient colors={t.gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={st.core}>
          <Ionicons name={icon} size={92} color={t.colors.lime} />
        </LinearGradient>
      </Animated.View>
      {badges[0] ? (
        <Animated.View style={[st.floatChip, { top: 130, left: 22, transform: [{ translateY: down }] }]}>
          <Ionicons name={badges[0].icon} size={16} color={t.colors.onLime} />
          <Text style={st.floatText}>{badges[0].text}</Text>
        </Animated.View>
      ) : null}
      {badges[1] ? (
        <Animated.View style={[st.floatChip, st.floatChipAlt, { bottom: 60, right: 22, transform: [{ translateY: up }] }]}>
          <Ionicons name={badges[1].icon} size={16} color={t.colors.white} />
          <Text style={[st.floatText, { color: t.colors.white }]}>{badges[1].text}</Text>
        </Animated.View>
      ) : null}
    </LinearGradient>
  );
}

function Dots({ count, active }: { count: number; active: number }) {
  const st = useStyles();
  return (
    <View style={st.dots}>
      {Array.from({ length: count }, (_, i) => (
        <View key={i} style={[st.dot, i === active && st.dotActive]} />
      ))}
    </View>
  );
}

function PermissionRow({ icon, title, body }: { icon: IconName; title: string; body: string }) {
  const st = useStyles();
  const t = useTheme();
  return (
    <View style={st.perm}>
      <View style={st.permIcon}>
        <Ionicons name={icon} size={22} color={t.colors.lime} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={st.permTitle}>{title}</Text>
        <Text style={st.permBody}>{body}</Text>
      </View>
    </View>
  );
}

export default function OnboardingScreen() {
  const { complete } = useOnboarding();
  const st = useStyles();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [denied, setDenied] = useState(false);
  const fade = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    fade.setValue(0);
    Animated.timing(fade, { toValue: 1, duration: 360, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [step, fade]);
  const slide = fade.interpolate({ inputRange: [0, 1], outputRange: [20, 0] });
  const total = ONBOARDING_PAGES.length + 1;

  const request = async () => {
    setBusy(true);
    try {
      const outcome = await requestOnboardingPermissions({
        steps: getStepPermissionRequester(),
        notifications: expoNotificationPermission,
      });
      if (outcome.showStepDeniedExplanation) setDenied(true);
      else await complete();
    } finally {
      setBusy(false);
    }
  };

  const permissions = isPermissionsStep(step);
  const page = permissions ? null : ONBOARDING_PAGES[step]!;
  const last = step === ONBOARDING_PAGES.length - 1;

  return (
    <View style={st.screen}>
      <View style={[st.topBar, { paddingTop: insets.top + 8 }]}>
        {step > 0 ? (
          <Pressable onPress={() => setStep(step - 1)} hitSlop={12} accessibilityLabel="Back" style={st.topBtn}>
            <Ionicons name="chevron-back" size={20} color={t.colors.lime} />
          </Pressable>
        ) : (
          <View style={st.topBtn} />
        )}
        {!permissions ? (
          <Pressable onPress={() => setStep(permissionsStepIndex())} hitSlop={12} style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Text style={st.skip}>Skip</Text>
            <Ionicons name="caret-forward" size={14} color={t.colors.lime} />
          </Pressable>
        ) : null}
      </View>

      <Animated.View style={{ flex: 1, opacity: fade, transform: [{ translateY: slide }] }}>
        <Art
          icon={(permissions ? 'shield-checkmark' : page!.icon) as IconName}
          badges={permissions ? [{ icon: 'lock-closed', text: 'Private' }, { icon: 'notifications', text: 'Updates' }] : (PAGE_ART[step]?.badges ?? [])}
        />
        <View style={st.band}>
          <Ionicons name={(permissions ? 'shield-checkmark' : page!.icon) as IconName} size={30} color={t.colors.lime} />
          <Text style={st.eyebrow}>{permissions ? 'ALMOST THERE' : page!.eyebrow.toUpperCase()}</Text>
          <Text style={st.title}>{permissions ? 'Permissions' : page!.title}</Text>
          <Dots count={total} active={step} />
        </View>
        <View style={st.body}>
          {permissions ? (
            <>
              <Text style={st.text}>Allow access to your step data and notifications so you can start earning right away.</Text>
              <PermissionRow icon="footsteps" title="Step data" body="Counts your daily steps so we can turn them into coins." />
              <PermissionRow icon="notifications" title="Notifications" body="Coins earned, reward updates and gentle reminders." />
              {denied ? <Banner tone="amber" text={STEP_PERMISSION_EXPLANATION} icon="footsteps-outline" /> : null}
            </>
          ) : (
            <Text style={st.text}>{page!.body}</Text>
          )}
        </View>
      </Animated.View>

      <View style={[st.footer, { paddingBottom: insets.bottom + 20 }]}>
        {!permissions ? (
          <Button
            title={last ? 'Continue' : step === 0 ? 'Get started' : 'Next'}
            variant="dark"
            icon="arrow-forward"
            onPress={() => setStep(nextStep(step))}
          />
        ) : denied ? (
          <>
            <Button title="Open settings" icon="settings-outline" onPress={() => void Linking.openSettings()} />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Button title="Try again" variant="lime" style={{ flex: 1 }} loading={busy} onPress={() => void request()} />
              <Button title="Continue without step access" variant="outline" small style={{ flex: 1.5 }} onPress={() => void complete()} />
            </View>
          </>
        ) : (
          <Button title="Allow permissions" variant="lime" icon="lock-open-outline" loading={busy} onPress={() => void request()} />
        )}
      </View>
    </View>
  );
}

const useStyles = makeStyles((t) => {
  const c = t.colors;
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.bg },
    topBar: { position: 'absolute', zIndex: 2, left: 0, right: 0, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20 },
    topBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: t.dark ? 'rgba(255,255,255,0.08)' : 'rgba(35,35,35,0.85)' },
    skip: { color: c.lime, fontWeight: '800', fontSize: 15, marginRight: 2, textShadowColor: 'rgba(0,0,0,0.25)', textShadowRadius: 4 },
    art: { flex: 1, minHeight: 280, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
    ring1: { position: 'absolute', width: 300, height: 300, borderRadius: 150, borderWidth: 1.5, borderColor: t.dark ? 'rgba(179,160,255,0.25)' : 'rgba(114,84,243,0.18)' },
    ring2: { position: 'absolute', width: 420, height: 420, borderRadius: 210, borderWidth: 1, borderColor: t.dark ? 'rgba(179,160,255,0.12)' : 'rgba(114,84,243,0.1)' },
    core: { width: 168, height: 168, borderRadius: 56, alignItems: 'center', justifyContent: 'center', transform: [{ rotate: '-8deg' }], shadowColor: c.primary, shadowOpacity: 0.5, shadowRadius: 26, shadowOffset: { width: 0, height: 14 }, elevation: 12 },
    floatChip: { position: 'absolute', flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: c.lime, paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.pill },
    floatChipAlt: { backgroundColor: c.primary },
    floatText: { fontWeight: '800', fontSize: 13, color: c.onLime },
    band: { backgroundColor: c.band, alignItems: 'center', paddingVertical: 20, paddingHorizontal: 28, gap: 6 },
    eyebrow: { color: '#232323', opacity: 0.6, fontWeight: '800', fontSize: 11, letterSpacing: 1.4 },
    title: { color: c.white, fontSize: 24, fontWeight: '800', textAlign: 'center', letterSpacing: -0.3, textShadowColor: 'rgba(60,40,140,0.25)', textShadowRadius: 6 },
    dots: { flexDirection: 'row', gap: 6, marginTop: 8 },
    dot: { width: 18, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.55)' },
    dotActive: { width: 30, backgroundColor: c.white },
    body: { paddingHorizontal: 24, paddingTop: 20, gap: 12 },
    text: { color: c.textMuted, fontSize: 16, lineHeight: 24, textAlign: 'center' },
    perm: { flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: c.surface, padding: 14, borderRadius: radius.lg, ...t.card },
    permIcon: { width: 44, height: 44, borderRadius: 14, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center' },
    permTitle: { fontSize: 16, fontWeight: '800', color: c.text },
    permBody: { fontSize: 13, color: c.textMuted, marginTop: 2 },
    footer: { paddingHorizontal: 24, paddingTop: 12, gap: 12 },
  });
});
