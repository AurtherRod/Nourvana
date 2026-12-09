import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '../../ui/kit';
import { BrandMark } from '../../ui/nv';
import { makeStyles, useTheme } from '../../ui/ThemeContext';

const POINTS = [
  { icon: 'footsteps', text: 'Earn points for steps and less screen time' },
  { icon: 'flame', text: 'Build streaks for up to 2.5x points' },
  { icon: 'gift', text: 'Unlock partner rewards as you rise through tiers' },
] as const;

/** Landing: invite holders sign up, everyone else joins the waitlist, members log in. */
export default function WelcomeScreen() {
  const router = useRouter();
  const st = useStyles();
  const { colors: c } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={[st.screen, { paddingTop: insets.top + 32, paddingBottom: insets.bottom + 20 }]}>
      <View style={{ gap: 18 }}>
        <BrandMark size={64} />
        <Text style={st.title}>
          Nourvana{'\n'}
          <Text style={{ color: c.highlight }}>Club</Text>
        </Text>
        <Text style={st.subtitle}>A members-only wellness club that rewards the healthy things you already do.</Text>
      </View>
      <View style={st.list}>
        {POINTS.map((p) => (
          <View key={p.text} style={st.row}>
            <View style={st.icon}>
              <Ionicons name={p.icon} size={18} color={c.primary} />
            </View>
            <Text style={st.rowText}>{p.text}</Text>
          </View>
        ))}
      </View>
      <View style={{ flex: 1 }} />
      <View style={{ gap: 12 }}>
        <Button title="I have an invite code" icon="key-outline" onPress={() => router.push('/register')} />
        <Button title="Join the waitlist" variant="secondary" icon="mail-outline" onPress={() => router.push('/waitlist')} />
        <Text style={st.login}>
          Already a member?{' '}
          <Text style={st.loginLink} onPress={() => router.push('/login')}>
            Log in
          </Text>
        </Text>
      </View>
    </View>
  );
}

const useStyles = makeStyles((t) => {
  const c = t.colors;
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.bg, paddingHorizontal: 24 },
    title: { color: c.text, fontSize: 44, fontWeight: '900', letterSpacing: -1.2, lineHeight: 48 },
    subtitle: { color: c.textMuted, fontSize: 16, lineHeight: 23 },
    list: { marginTop: 32, gap: 14 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    icon: { width: 38, height: 38, borderRadius: 12, backgroundColor: c.primarySoft, alignItems: 'center', justifyContent: 'center' },
    rowText: { flex: 1, color: c.text, fontSize: 15, fontWeight: '600' },
    login: { color: c.textMuted, fontSize: 14, textAlign: 'center', marginTop: 4 },
    loginLink: { color: c.highlight, fontWeight: '800' },
  });
});
