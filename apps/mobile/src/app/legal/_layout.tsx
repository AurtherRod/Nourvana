import { Stack } from 'expo-router';
import { useTheme } from '../../ui/ThemeContext';

export default function LegalLayout() {
  const { colors } = useTheme();
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }} />;
}
