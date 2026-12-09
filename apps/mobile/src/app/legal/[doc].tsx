import { useLocalSearchParams, useRouter } from 'expo-router';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { Button, Card, Header, Screen } from '../../ui/kit';
import { makeStyles } from '../../ui/ThemeContext';

interface Doc {
  title: string;
  sections: ReadonlyArray<{ heading: string; body: string }>;
}

const SUPPORT_EMAIL = 'support@nourvanaclub.com';
const GRIEVANCE_EMAIL = 'grievance@nourvanaclub.com';

/**
 * Short in-app versions of the legal pages. Drafting placeholders: final wording must be reviewed
 * by an Indian data-protection lawyer before launch.
 */
const DOCS: Record<string, Doc> = {
  privacy: {
    title: 'Privacy Policy',
    sections: [
      { heading: 'What we collect', body: 'Name, date of birth, sex, height, weight, city and country; steps, sleep and screen time you sync or log; reward categories; and your claims.' },
      { heading: 'Location', body: 'While you use the club, your phone records a location point after every ~20 m you move. We use it only to check that counted steps were really walked (not a shaken phone or a vehicle). Points are kept for 30 days, then deleted, and are never shared with partners. Location from fake-location apps is ignored.' },
      { heading: 'Why we use it', body: 'To run your account, calculate your daily score, streak and tier, show your BMI, and filter rewards. BMI is shown to you only and is never part of your score or tier.' },
      { heading: 'Partners', body: 'Only if you opt in, we send a reward partner a one-time redemption token when you claim. With partner sharing off, you get a coupon code or link and nothing about you is passed on.' },
      { heading: 'Your rights', body: 'You can access, download, correct or delete your data, and withdraw consent at any time from Profile, Privacy and consent.' },
      { heading: 'Retention', body: 'We keep your data while your account is open. Deleting your account removes your personal data; anonymous point records are kept for accounting.' },
    ],
  },
  terms: {
    title: 'Terms of Use',
    sections: [
      { heading: 'Membership', body: 'Nourvana Club is invite-only. Nour is free. Rise, Flow and Nirvana are earned with points only and cannot be bought.' },
      { heading: 'Points', body: 'Points are earned from steps, screen time under your baseline, keeping your own app limit, and streaks. Points have no cash value. Your tier is based on lifetime points earned, so spending points does not lower it.' },
      { heading: 'Fair use', body: 'Logging false data or tampering with step sources can lead to points being removed or the account being suspended.' },
      { heading: 'Rewards', body: 'Rewards are provided by partners and are subject to their own terms and availability.' },
    ],
  },
  cookies: {
    title: 'Cookie Policy',
    sections: [
      { heading: 'In the app', body: 'The app does not use advertising cookies or trackers. It stores your sign-in session securely on your device.' },
      { heading: 'On partner sites', body: 'When you continue to a partner site, that partner’s own cookie and privacy policies apply.' },
    ],
  },
  contact: {
    title: 'Contact',
    sections: [
      { heading: 'Support', body: `Questions about your account, points or rewards: ${SUPPORT_EMAIL}` },
      { heading: 'Grievance officer', body: `For privacy complaints or to exercise your data rights, write to our grievance officer at ${GRIEVANCE_EMAIL}. We respond within the time required by law.` },
    ],
  },
};

export default function LegalScreen() {
  const { doc } = useLocalSearchParams<{ doc: string }>();
  const router = useRouter();
  const st = useStyles();
  const d = DOCS[doc ?? ''] ?? DOCS.privacy!;
  return (
    <Screen>
      <Header title={d.title} back={() => (router.canGoBack() ? router.back() : router.replace('/'))} />
      {d.sections.map((s) => (
        <Card key={s.heading}>
          <Text style={st.heading}>{s.heading}</Text>
          <Text style={st.body}>{s.body}</Text>
        </Card>
      ))}
      {doc === 'contact' ? (
        <View style={{ gap: 10 }}>
          <Button title="Email support" icon="mail-outline" onPress={() => void Linking.openURL(`mailto:${SUPPORT_EMAIL}`)} />
          <Button title="Email grievance officer" variant="secondary" icon="help-buoy-outline" onPress={() => void Linking.openURL(`mailto:${GRIEVANCE_EMAIL}`)} />
        </View>
      ) : null}
    </Screen>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    heading: { color: t.colors.text, fontSize: 16, fontWeight: '800' },
    body: { color: t.colors.textMuted, fontSize: 14, lineHeight: 21 },
  }),
);
