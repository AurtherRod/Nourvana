import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { IconName } from '../../ui/kit';
import { useTheme } from '../../ui/ThemeContext';

const ICONS: Record<string, [IconName, IconName]> = {
  index: ['home', 'home-outline'],
  marketplace: ['gift', 'gift-outline'],
  wallet: ['wallet', 'wallet-outline'],
  stats: ['stats-chart', 'stats-chart-outline'],
  profile: ['person', 'person-outline'],
};

/** FitBody tab bar: lavender bar, white icons, the active tab sits in a dark bubble with a lime icon. */
export default function TabsLayout() {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  return (
    <Tabs
      screenOptions={({ route }) => ({
        headerShown: false,
        sceneStyle: { backgroundColor: colors.bg },
        tabBarActiveTintColor: '#232323',
        tabBarInactiveTintColor: 'rgba(35,35,35,0.55)',
        tabBarLabelStyle: { fontSize: 11, fontWeight: '800', marginTop: 2 },
        tabBarStyle: [st.bar, { backgroundColor: colors.band, height: 66 + insets.bottom, paddingBottom: insets.bottom + 6 }],
        tabBarIcon: ({ focused }) => {
          const [on, off] = ICONS[route.name] ?? ['ellipse', 'ellipse-outline'];
          return (
            <View style={[st.icon, focused && st.iconActive]}>
              <Ionicons name={focused ? on : off} size={20} color={focused ? colors.lime : colors.white} />
            </View>
          );
        },
      })}
    >
      <Tabs.Screen name="index" options={{ title: 'Home' }} />
      <Tabs.Screen name="marketplace" options={{ title: 'Rewards' }} />
      <Tabs.Screen name="wallet" options={{ title: 'Wallet' }} />
      <Tabs.Screen name="stats" options={{ title: 'Stats' }} />
      <Tabs.Screen name="profile" options={{ title: 'Profile' }} />
    </Tabs>
  );
}

const st = StyleSheet.create({
  bar: { position: 'absolute', borderTopWidth: 0, paddingTop: 8, borderTopLeftRadius: 28, borderTopRightRadius: 28, elevation: 12, shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 16, shadowOffset: { width: 0, height: -4 } },
  icon: { width: 46, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  iconActive: { backgroundColor: '#232323' },
});
