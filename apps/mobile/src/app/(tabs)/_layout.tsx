import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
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

/** Tab icon that lifts slightly and shows a chromatic underline when focused (no bubble). */
function TabIcon({ focused, on, off, active, inactive }: { focused: boolean; on: IconName; off: IconName; active: string; inactive: string }) {
  const v = useRef(new Animated.Value(focused ? 1 : 0)).current;
  useEffect(() => {
    Animated.spring(v, { toValue: focused ? 1 : 0, friction: 6, tension: 140, useNativeDriver: true }).start();
  }, [focused, v]);
  const lift = v.interpolate({ inputRange: [0, 1], outputRange: [0, -3] });
  const scale = v.interpolate({ inputRange: [0, 1], outputRange: [1, 1.12] });
  return (
    <View style={st.icon}>
      <Animated.View style={{ transform: [{ translateY: lift }, { scale }] }}>
        <Ionicons name={focused ? on : off} size={22} color={focused ? active : inactive} />
      </Animated.View>
      <Animated.View style={{ opacity: v, transform: [{ scaleX: v }], marginTop: 4 }}>
        <View style={[st.indicator, { backgroundColor: active }]} />
      </Animated.View>
    </View>
  );
}
/** FitBody tab bar: lavender bar, white icons, the active tab sits in a dark bubble with a lime icon. */
export default function TabsLayout() {
  const insets = useSafeAreaInsets();
  const { colors, dark } = useTheme();
  const barBg = dark ? colors.surface : colors.band;
  return (
    <Tabs
      screenOptions={({ route }) => ({
        headerShown: false,
        sceneStyle: { backgroundColor: colors.bg },
        tabBarActiveTintColor: dark ? colors.white : '#232323',
        tabBarInactiveTintColor: dark ? colors.textMuted : 'rgba(35,35,35,0.55)',
        tabBarLabelStyle: { fontSize: 11, fontWeight: '800', marginTop: 2 },
        tabBarStyle: [st.bar, { backgroundColor: barBg, borderTopWidth: dark ? 1 : 0, borderTopColor: colors.border, height: 66 + insets.bottom, paddingBottom: insets.bottom + 6 }],
        tabBarIcon: ({ focused }) => {
          const [on, off] = ICONS[route.name] ?? ['ellipse', 'ellipse-outline'];
          return <TabIcon focused={focused} on={on} off={off} active={colors.lime} inactive={dark ? colors.textMuted : colors.white} />;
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
  icon: { width: 46, height: 36, alignItems: 'center', justifyContent: 'center' },
  indicator: { width: 18, height: 3, borderRadius: 2 },
});
