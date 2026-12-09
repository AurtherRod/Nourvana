import { Ionicons } from '@expo/vector-icons';
import { useState, type ReactNode } from 'react';
import { Linking, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../auth/AuthContext';
import { getHealthAdapter } from '../sync/runtime';
import { Button } from '../ui/kit';
import { BrandMark } from '../ui/nv';
import { makeStyles, useTheme } from '../ui/ThemeContext';
import type { AccessState } from './access';
import { requestLocationAccess } from '../location/tracking';
import { openUsageAccessSettings } from './native';

/**
 * Shown instead of the app while required data access is missing. Nourvana Club scores only
 * what the phone measured, so there is no manual alternative.
 */
export function AccessRequired({ access, onRecheck }: { access: AccessState; onRecheck: () => Promise<AccessState> }) {
  const st = useStyles();
  const { colors: c } = useTheme();
  const { session } = useAuth();
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const [triedSteps, setTriedSteps] = useState(false);
  const [triedLocation, setTriedLocation] = useState(false);

  const grantLocation = async () => {
    setBusy(true);
    try {
      await requestLocationAccess();
      const a = await onRecheck();
      if (!a.location) setTriedLocation(true);
    } finally {
      setBusy(false);
    }
  };

  const grantSteps = async () => {
    setBusy(true);
    try {
      const adapter = await getHealthAdapter();
      await adapter?.requestPermission().catch(() => false);
      const a = await onRecheck();
      if (!a.steps) setTriedSteps(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView style={st.screen} contentContainerStyle={[st.body, { paddingTop: insets.top + 32, paddingBottom: insets.bottom + 24 }]}>
      <BrandMark size={60} />
      <Text style={st.title}>Turn on access to continue</Text>
      <Text style={st.sub}>
        Nourvana Club only scores what your phone measures. Without this access the club can’t verify your day, so the app stays locked.
      </Text>

      <Row
        icon="footsteps"
        title="Step data"
        body="Read steps from Health Connect or your phone’s step counter."
        ok={access.steps}
        action={
          access.steps ? null : (
            <View style={{ gap: 8 }}>
              <Button title="Allow step access" small loading={busy} onPress={() => void grantSteps()} />
              {triedSteps ? (
                <Button title="Open app settings" small variant="secondary" onPress={() => void Linking.openSettings()} />
              ) : null}
            </View>
          )
        }
      />
      <Row
        icon="phone-portrait"
        title="Screen time (Usage access)"
        body="Lets the app read how long you used your phone today. Find Nourvana Club in the list and switch it on."
        ok={access.screenTime}
        action={access.screenTime ? null : <Button title="Open Usage access" small onPress={openUsageAccessSettings} />}
      />

      <Row
        icon="navigate"
        title="Location, all the time"
        body={Platform.OS === "android" ? "Steps only count when your phone sees you moving. In Settings tap Permissions → Location → “Allow all the time”, and keep “Use precise location” on." : "Steps only count when your phone sees you moving. Choose “Always” and keep Precise Location on."}
        ok={access.location}
        action={
          access.location ? null : (
            <View style={{ gap: 8 }}>
              <Button title={Platform.OS === "android" ? "Open location settings" : "Allow location"} small loading={busy} onPress={() => void grantLocation()} />
              {triedLocation ? <Button title="Open app settings" small variant="secondary" onPress={() => void Linking.openSettings()} /> : null}
            </View>
          )
        }
      />

      <View style={st.note}>
        <Ionicons name="shield-checkmark-outline" size={18} color={c.textMuted} />
        <Text style={st.noteText}>Read only. We see total screen time, not which apps. Location is used only to check your steps, kept 30 days, and never shared with partners.</Text>
      </View>
      <Button title="I’ve turned it on" variant="outline" onPress={() => void onRecheck()} />
      <Text style={st.logout} onPress={() => void session.logout()}>
        Log out
      </Text>
    </ScrollView>
  );
}

function Row({ icon, title, body, ok, action }: { icon: keyof typeof Ionicons.glyphMap; title: string; body: string; ok: boolean; action: ReactNode }) {
  const st = useStyles();
  const { colors: c } = useTheme();
  return (
    <View style={[st.card, ok && { borderColor: c.success }]}>
      <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
        <View style={st.icon}>
          <Ionicons name={icon} size={20} color={c.primary} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={st.rowTitle}>{title}</Text>
          <Text style={st.rowBody}>{body}</Text>
        </View>
        <Ionicons name={ok ? 'checkmark-circle' : 'alert-circle'} size={24} color={ok ? c.success : c.lime} />
      </View>
      {action}
    </View>
  );
}

const useStyles = makeStyles((t) => {
  const c = t.colors;
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.bg },
    body: { paddingHorizontal: 22, gap: 16 },
    title: { color: c.text, fontSize: 28, fontWeight: '800', letterSpacing: -0.6, marginTop: 8 },
    sub: { color: c.textMuted, fontSize: 15, lineHeight: 22 },
    card: { backgroundColor: c.surface, borderRadius: 20, padding: 16, gap: 12, borderWidth: 1.5, borderColor: c.border },
    icon: { width: 42, height: 42, borderRadius: 14, backgroundColor: c.primarySoft, alignItems: 'center', justifyContent: 'center' },
    rowTitle: { color: c.text, fontSize: 16, fontWeight: '800' },
    rowBody: { color: c.textMuted, fontSize: 13, lineHeight: 19, marginTop: 2 },
    note: { flexDirection: 'row', gap: 8, backgroundColor: c.surfaceAlt, borderRadius: 14, padding: 12 },
    noteText: { flex: 1, color: c.textMuted, fontSize: 13, lineHeight: 19 },
    logout: { color: c.textMuted, fontWeight: '700', textAlign: 'center', paddingVertical: 8 },
  });
});
