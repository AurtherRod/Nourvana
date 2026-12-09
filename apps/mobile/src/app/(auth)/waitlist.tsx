import { WaitlistRequestSchema } from '@fitbro/shared';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Text } from 'react-native';
import { useAuth } from '../../auth/AuthContext';
import { AuthShell } from '../../auth/AuthShell';
import { describeAuthError } from '../../auth/forms';
import { Banner, Button, TextField } from '../../ui/kit';
import { useTheme } from '../../ui/ThemeContext';

export default function WaitlistScreen() {
  const { api } = useAuth();
  const router = useRouter();
  const { colors } = useTheme();
  const [email, setEmail] = useState('');
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const parsed = WaitlistRequestSchema.safeParse({ email: email.trim() });
    if (!parsed.success) {
      setError('Enter a valid email address.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.post('/waitlist', { body: parsed.data, auth: false });
      setDone(true);
    } catch (e) {
      setError(describeAuthError(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthShell
      screenTitle="Waitlist"
      title={done ? 'You’re on the list' : 'Join the waitlist'}
      subtitle={
        done
          ? 'We approve new members in weekly batches. Watch your inbox for an email with the store link.'
          : 'No invite yet? Leave your email and we’ll let you know when a spot opens.'
      }
      fields={
        done ? (
          <Banner tone="green" text={`We’ll email ${email.trim()} when you’re approved.`} />
        ) : (
          <TextField label="Email" icon="mail-outline" placeholder="you@example.com" autoCapitalize="none" autoComplete="email" keyboardType="email-address" value={email} onChangeText={setEmail} />
        )
      }
      actions={
        <>
          {error ? <Banner tone="red" text={error} /> : null}
          {done ? (
            <Button title="Back to start" variant="secondary" onPress={() => router.replace('/welcome')} />
          ) : (
            <Button title="Join waitlist" icon="arrow-forward" loading={busy} onPress={() => void submit()} />
          )}
          <Text style={{ color: colors.textMuted, fontSize: 14, textAlign: 'center' }}>
            Got an invite?{' '}
            <Text style={{ color: colors.highlight, fontWeight: '800' }} onPress={() => router.replace('/register')}>
              Enter your code
            </Text>
          </Text>
        </>
      }
    />
  );
}
