import { Slot, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useFonts } from 'expo-font';
import { ActivityIndicator, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ThemeProvider, useTheme } from '../ui/ThemeContext';
import { AuthProvider, useAuth } from '../auth/AuthContext';
import { MemberProvider, useMember } from '../member/MemberContext';
import { startWalkTracking, stopWalkTracking } from '../location/tracking';
import { accessComplete } from '../metrics/access';
import { AccessRequired } from '../metrics/AccessRequired';
import { useAccess } from '../metrics/useAccess';
import { Button } from '../ui/kit';
import { BrandMark } from '../ui/nv';
import { setStepPermissionRequester } from '../onboarding/providers';
import { useNotifications } from '../notifications/useNotifications';
import { getHealthAdapter } from '../sync/runtime';
import { useStepSync } from '../sync/useStepSync';

// Wire the real Health_Source permission request into onboarding at app start.
setStepPermissionRequester({
  async requestStepPermission() {
    const adapter = await getHealthAdapter();
    return adapter && (await adapter.requestPermission()) ? 'granted' : 'denied';
  },
});

/** Keeps step data syncing while a user is signed in. */
function StepSyncBootstrap() {
  const { state, api } = useAuth();
  useStepSync(api, state.status === 'signedIn');
  return null;
}

/** Registers the push token and handles notification taps while signed in. */
function NotificationsBootstrap() {
  const { state, api } = useAuth();
  useNotifications(api, state.status === 'signedIn' ? state.user.id : null);
  return null;
}

/** Navigation guard: auth stack when signed out, first-run setup until complete, then the tabs. */
function AuthGate() {
  const { state } = useAuth();
  const t = useTheme();
  const colors = t.colors;
  const member = useMember();
  const segments = useSegments();
  const router = useRouter();
  const top = segments[0];
  const inAuthGroup = top === '(auth)';
  const inSetup = top === 'setup';
  const inLegal = top === 'legal';
  const resolvingMember = state.status === 'signedIn' && member.status === 'unknown';
  // Load the icon font up front so icons never render blank; on failure, log it and carry on.
  const [fontsLoaded, fontError] = useFonts(Ionicons.font);
  useEffect(() => {
    if (fontError) console.warn('Icon font failed to load', fontError);
  }, [fontError]);
  const fontsReady = fontsLoaded || fontError !== null;
  const setupComplete = member.me?.setupComplete ?? false;
  // After setup, required data access is checked continuously; missing access locks the app.
  const { access, recheck } = useAccess(state.status === 'signedIn' && setupComplete);
  // Walk tracking runs whenever a member is in and location access is on.
  const trackWalks = state.status === 'signedIn' && setupComplete && access?.location === true;
  useEffect(() => {
    if (trackWalks) void startWalkTracking();
  }, [trackWalks]);
  useEffect(() => {
    if (state.status === 'signedOut') void stopWalkTracking();
  }, [state.status]);

  useEffect(() => {
    if (state.status === 'loading' || resolvingMember || !fontsReady) return;
    if (state.status === 'signedOut') {
      if (!inAuthGroup) router.replace('/welcome');
    } else if (member.status !== 'ready') {
      return;
    } else if (!setupComplete) {
      if (!inSetup && !inLegal) router.replace('/setup');
    } else if (inAuthGroup || inSetup) {
      router.replace('/');
    }
  }, [state.status, member.status, setupComplete, resolvingMember, fontsReady, inAuthGroup, inSetup, inLegal, router]);
  if (state.status === 'loading' || resolvingMember || !fontsReady) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, backgroundColor: colors.bg }}>
        <BrandMark size={84} />
        <Text style={{ color: colors.text, fontSize: 28, fontWeight: '900', letterSpacing: -0.6 }}>
          Nourvana <Text style={{ color: colors.highlight }}>Club</Text>
        </Text>
        <ActivityIndicator color={colors.primary} style={{ marginTop: 8 }} />
      </View>
    );
  }
  if (state.status === 'signedIn' && member.status === 'error') {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 32, backgroundColor: colors.bg }}>
        <BrandMark size={64} />
        <Text style={{ color: colors.text, fontSize: 18, fontWeight: '800', textAlign: 'center' }}>We couldn’t load your membership</Text>
        <Text style={{ color: colors.textMuted, fontSize: 14, textAlign: 'center' }}>Check your connection and try again.</Text>
        <Button title="Try again" onPress={() => void member.refresh()} />
      </View>
    );
  }
  if (state.status === 'signedIn' && setupComplete && access && !accessComplete(access) && !inLegal) {
    return <AccessRequired access={access} onRecheck={recheck} />;
  }
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <Slot />
    </View>
  );
}
function ThemedStatusBar() {
  const t = useTheme();
  return <StatusBar style={t.dark ? 'light' : 'dark'} />;
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
    <ThemeProvider>
    <ThemedStatusBar />
    <AuthProvider>
      <StepSyncBootstrap />
      <NotificationsBootstrap />
      <MemberProvider>
        <AuthGate />
      </MemberProvider>
    </AuthProvider>
    </ThemeProvider>
    </SafeAreaProvider>
  );
}
