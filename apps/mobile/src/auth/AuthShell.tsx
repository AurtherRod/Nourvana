import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BrandMark } from '../ui/nv';
import { makeStyles } from '../ui/ThemeContext';

/** Nourvana auth layout: brand mark, heading, a card holding the fields, then actions. */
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
  const insets = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView style={st.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, paddingBottom: insets.bottom + 24 }} keyboardShouldPersistTaps="handled" bounces={false}>
        <View style={[st.top, { paddingTop: insets.top + 24 }]}>
          <View style={st.brandRow}>
            <BrandMark size={40} />
            <Text style={st.brand}>Nourvana Club</Text>
          </View>
          <Text style={st.eyebrow}>{screenTitle}</Text>
          <Text style={st.title}>{title}</Text>
          <Text style={st.subtitle}>{subtitle}</Text>
        </View>
        <View style={st.card}>{fields}</View>
        <View style={st.actions}>{actions}</View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const useStyles = makeStyles((t) => {
  const c = t.colors;
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.bg },
    top: { paddingHorizontal: 24, paddingBottom: 22, gap: 6 },
    brandRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 26 },
    brand: { color: c.text, fontSize: 18, fontWeight: '800', letterSpacing: 0.2 },
    eyebrow: { color: c.highlight, fontSize: 13, fontWeight: '800', letterSpacing: 1.2, textTransform: 'uppercase' },
    title: { color: c.text, fontSize: 30, fontWeight: '800', letterSpacing: -0.6 },
    subtitle: { color: c.textMuted, fontSize: 15, lineHeight: 22 },
    card: { marginHorizontal: 20, backgroundColor: c.surface, borderRadius: 24, padding: 18, gap: 14, ...t.card },
    actions: { paddingHorizontal: 24, paddingTop: 22, gap: 14, alignItems: 'stretch' },
  });
});
