import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { makeStyles, useTheme } from '../ui/ThemeContext';

/**
 * FitBody-style auth layout: lime screen title, welcome copy, a lavender band holding the form
 * fields, then actions below on the page background.
 */
export function AuthShell({
  screenTitle,
  title,
  subtitle,
  fields,
  actions,
}: {
  screenTitle: string;
  title: string;
  subtitle: string;
  fields: ReactNode;
  actions: ReactNode;
}) {
  const st = useStyles();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView style={st.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, paddingBottom: insets.bottom + 24 }} keyboardShouldPersistTaps="handled" bounces={false}>
        <View style={[st.top, { paddingTop: insets.top + 18 }]}>
          <Text style={st.screenTitle}>{screenTitle}</Text>
          <LinearGradient colors={t.gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={st.logo}>
            <Ionicons name="walk" size={30} color={t.colors.lime} />
          </LinearGradient>
          <Text style={st.title}>{title}</Text>
          <Text style={st.subtitle}>{subtitle}</Text>
        </View>
        <View style={st.band}>{fields}</View>
        <View style={st.actions}>{actions}</View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const useStyles = makeStyles((t) => {
  const c = t.colors;
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.bg },
    top: { alignItems: 'center', paddingHorizontal: 28, paddingBottom: 26, gap: 8 },
    screenTitle: { color: c.highlight, fontSize: 20, fontWeight: '800', marginBottom: 14 },
    logo: { width: 62, height: 62, borderRadius: 20, alignItems: 'center', justifyContent: 'center', transform: [{ rotate: '-8deg' }], marginBottom: 6 },
    title: { color: c.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.4 },
    subtitle: { color: c.textMuted, fontSize: 15, textAlign: 'center', lineHeight: 21 },
    band: { backgroundColor: c.band, paddingHorizontal: 28, paddingVertical: 26, gap: 14 },
    actions: { paddingHorizontal: 28, paddingTop: 26, gap: 16, alignItems: 'stretch' },
  });
});
