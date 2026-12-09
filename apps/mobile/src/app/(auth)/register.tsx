import { RegisterRequestSchema } from '@fitbro/shared';
import { Link } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { useAuth } from '../../auth/AuthContext';
import { AuthShell } from '../../auth/AuthShell';
import { describeAuthError } from '../../auth/forms';
import { Banner, Button, ProgressBar, TextField } from '../../ui/kit';
import { useTheme } from '../../ui/ThemeContext';

const FIELD_NAMES: Record<string, string> = { displayName: 'Name', email: 'Email', password: 'Password', inviteCode: 'Invite code' };

/** Rough strength meter for the password field (guidance only; the server enforces the rules). */
function passwordStrength(pw: string): { score: number; label: string; color: string } {
  let points = 0;
  if (pw.length >= 8) points++;
  if (pw.length >= 12) points++;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) points++;
  if (/\d/.test(pw) || /[^A-Za-z0-9]/.test(pw)) points++;
  if (points <= 1) return { score: 0.25, label: 'Weak', color: '#C0473A' };
  if (points === 2) return { score: 0.5, label: 'Fair', color: '#B7832F' };
  if (points === 3) return { score: 0.75, label: 'Good', color: '#4E6AA8' };
  return { score: 1, label: 'Strong', color: '#3F7D63' };
}

export default function RegisterScreen() {
  const { session } = useAuth();
  const { colors } = useTheme();
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const strength = passwordStrength(password);

  const submit = async () => {
    const parsed = RegisterRequestSchema.safeParse({
      displayName: displayName.trim(),
      email: email.trim(),
      password,
      inviteCode: inviteCode.trim() ? inviteCode.trim().toUpperCase() : undefined,
    });
    if (!parsed.success) {
      setError(
        parsed.error.issues.map((i) => `${FIELD_NAMES[String(i.path[0])] ?? i.path.join('.')}: ${i.message}`).join('\n'),
      );
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await session.register(parsed.data);
    } catch (e) {
      setError(describeAuthError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      screenTitle="Invite"
      title="Claim your spot"
      subtitle="Enter the invite code a member shared with you, then create your account."
      fields={
        <>
          <TextField label="Invite code" icon="key-outline" placeholder="e.g. 7F3A9C21B0" autoCapitalize="characters" autoCorrect={false} value={inviteCode} onChangeText={setInviteCode} maxLength={32} />
          <TextField label="Full name" icon="person-outline" placeholder="Your name" value={displayName} onChangeText={setDisplayName} maxLength={50} />
          <TextField
            label="Email"
            icon="mail-outline"
            placeholder="example@example.com"
            autoCapitalize="none"
            autoComplete="email"
            keyboardType="email-address"
            value={email}
            onChangeText={setEmail}
          />
          <TextField
            label="Password"
            icon="lock-closed-outline"
            placeholder="At least 8 characters"
            secure
            autoComplete="new-password"
            value={password}
            onChangeText={setPassword}
          />
          {password ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={{ flex: 1 }}>
                <ProgressBar progress={strength.score} color={strength.color}  />
              </View>
              <Text style={{ fontSize: 12, fontWeight: '800', color: colors.text, width: 48, textAlign: 'right' }}>{strength.label}</Text>
            </View>
          ) : null}
        </>
      }
      actions={
        <>
          {error ? <Banner tone="red" text={error} /> : null}
          <Text style={{ color: colors.textMuted, fontSize: 12, textAlign: 'center' }}>
            By continuing, you agree to the <Text style={{ color: colors.highlight, fontWeight: '700' }}>Terms of Use</Text> and{' '}
            <Text style={{ color: colors.highlight, fontWeight: '700' }}>Privacy Policy</Text>.
          </Text>
          <Button title="Create account" icon="arrow-forward" loading={busy} onPress={() => void submit()} />
          <Text style={{ color: colors.textMuted, fontSize: 14, textAlign: 'center' }}>
            No code?{' '}
            <Link href="/waitlist" style={{ color: colors.highlight, fontWeight: '800' }}>
              Join the waitlist
            </Link>
            {'  ·  '}
            <Link href="/login" style={{ color: colors.highlight, fontWeight: '800' }}>
              Log in
            </Link>
          </Text>
        </>
      }
    />
  );
}
