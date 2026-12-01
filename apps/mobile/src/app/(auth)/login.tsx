import { LoginRequestSchema } from '@fitbro/shared';
import { Link } from 'expo-router';
import { useState } from 'react';
import { Text } from 'react-native';
import { useAuth } from '../../auth/AuthContext';
import { AuthShell } from '../../auth/AuthShell';
import { describeAuthError } from '../../auth/forms';
import { Banner, Button, TextField } from '../../ui/kit';
import { useTheme } from '../../ui/ThemeContext';

export default function LoginScreen() {
  const { session } = useAuth();
  const { colors } = useTheme();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const parsed = LoginRequestSchema.safeParse({ email: email.trim(), password });
    if (!parsed.success) {
      setError('Enter a valid email and your password.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await session.login(parsed.data);
    } catch (e) {
      setError(describeAuthError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      screenTitle="Log In"
      title="Welcome back 👋"
      subtitle="Log in to keep your streak going and collect today's coins."
      fields={
        <>
          <TextField
            label="Email"
            labelColor="#232323"
            icon="mail-outline"
            placeholder="example@example.com"
            autoCapitalize="none"
            autoComplete="email"
            keyboardType="email-address"
            value={email}
            onChangeText={setEmail}
            returnKeyType="next"
          />
          <TextField
            label="Password"
            labelColor="#232323"
            icon="lock-closed-outline"
            placeholder="••••••••"
            secure
            autoComplete="password"
            value={password}
            onChangeText={setPassword}
            returnKeyType="go"
            onSubmitEditing={() => void submit()}
          />
        </>
      }
      actions={
        <>
          {error ? <Banner tone="red" text={error} /> : null}
          <Button title="Log in" icon="arrow-forward" loading={busy} onPress={() => void submit()} />
          <Text style={{ color: colors.textMuted, fontSize: 14, textAlign: 'center' }}>
            Don’t have an account?{' '}
            <Link href="/register" style={{ color: colors.highlight, fontWeight: '800' }}>
              Create an account
            </Link>
          </Text>
        </>
      }
    />
  );
}
