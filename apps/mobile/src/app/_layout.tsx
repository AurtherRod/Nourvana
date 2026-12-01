import { Slot, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useFonts } from 'expo-font';
import { LinearGradient } from 'expo-linear-gradient';
import { ActivityIndicator, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ThemeProvider, useTheme } from '../ui/ThemeContext';
import { AuthProvider, useAuth } from '../auth/AuthContext';
import { OnboardingProvider, useOnboarding } from '../onboarding/OnboardingContext';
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

/** Navigation guard: signed-out users see the auth stack, signed-in users see the app tabs. */
function AuthGate() {
  const { state } = useAuth();
  const t = useTheme();
  const colors = t.colors;
  const onboarding = useOnboarding();
  const segments = useSegments();
  const router = useRouter();
  const inAuthGroup = segments[0] === '(auth)';
  const inOnboarding = segments[0] === 'onboarding';
  const resolvingOnboarding = state.status === 'signedIn' && onboarding.status === 'unknown';
  // Load the icon font up front so icons never render blank; on failure, log it and carry on.
  const [fontsLoaded, fontError] = useFonts(Ionicons.font);
  useEffect(() => {
    if (fontError) console.warn('Icon font failed to load', fontError);
  }, [fontError]);
  const fontsReady = fontsLoaded || fontError !== null;
  useEffect(() => {
    if (state.status === 'loading' || resolvingOnboarding || !fontsReady) return;
    if (state.status === 'signedOut') {
      if (!inAuthGroup) router.replace('/login');
    } else if (onboarding.status === 'required') {
      if (!inOnboarding) router.replace('/onboarding');
    } else if (inAuthGroup || inOnboarding) {
      router.replace('/');
    }
  }, [state.status, onboarding.status, resolvingOnboarding, fontsReady, inAuthGroup, inOnboarding, router]);
  if (state.status === 'loading' || resolvingOnboarding || !fontsReady) {
    return (
      <LinearGradient colors={t.gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16 }}>
        <View style={{ width: 84, height: 84, borderRadius: 28, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center', transform: [{ rotate: '-8deg' }] }}>
          <Ionicons name="walk" size={42} color={colors.primaryDark} />
        </View>
        <Text style={{ color: colors.white, fontSize: 32, fontWeight: '900', letterSpacing: -0.6 }}>
          Fit<Text style={{ color: colors.lime }}>Bro</Text>
        </Text>
        <ActivityIndicator color={colors.white} style={{ marginTop: 8 }} />
      </LinearGradient>
    );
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
      <OnboardingProvider>
        <AuthGate />
      </OnboardingProvider>
    </AuthProvider>
    </ThemeProvider>
    </SafeAreaProvider>
  );
}
