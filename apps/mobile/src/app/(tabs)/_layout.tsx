import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { IconName } from '../../ui/kit';
import { useTheme } from '../../ui/ThemeContext';

const ICONS: Record<string, [IconName, IconName]> = {
  index: ['home', 'home-outline'],
  marketplace: ['diamond', 'diamond-outline'],
  wallet: ['receipt', 'receipt-outline'],
  stats: ['analytics', 'analytics-outline'],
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
/** Floating tab bar on the surface colour; the active tab lifts and shows an accent underline. */
export default function TabsLayout() {
  const insets = useSafeAreaInsets();
  const { colors, dark } = useTheme();
  const barBg = colors.surface;
  return (
    <Tabs
      screenOptions={({ route }) => ({
        headerShown: false,
        sceneStyle: { backgroundColor: colors.bg },
        tabBarActiveTintColor: colors.text,
        tabBarInactiveTintColor: colors.textFaint,
        tabBarLabelStyle: { fontSize: 11, fontWeight: '800', marginTop: 2 },
        tabBarStyle: [st.bar, { backgroundColor: barBg, borderTopWidth: dark ? 1 : 0, borderTopColor: colors.border, height: 66 + insets.bottom, paddingBottom: insets.bottom + 6 }],
        tabBarIcon: ({ focused }) => {
          const [on, off] = ICONS[route.name] ?? ['ellipse', 'ellipse-outline'];
          return <TabIcon focused={focused} on={on} off={off} active={colors.lime} inactive={colors.textFaint} />;
        },
      })}
    >
      <Tabs.Screen name="index" options={{ title: 'Home' }} />
      <Tabs.Screen name="marketplace" options={{ title: 'Vault' }} />
      <Tabs.Screen name="stats" options={{ title: 'Insights' }} />
      <Tabs.Screen name="wallet" options={{ title: 'Points' }} />
      <Tabs.Screen name="profile" options={{ title: 'Profile' }} />
    </Tabs>
  );
}

const st = StyleSheet.create({
  bar: { position: 'absolute', borderTopWidth: 0, paddingTop: 8, borderTopLeftRadius: 28, borderTopRightRadius: 28, elevation: 12, shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 16, shadowOffset: { width: 0, height: -4 } },
  icon: { width: 46, height: 36, alignItems: 'center', justifyContent: 'center' },
  indicator: { width: 18, height: 3, borderRadius: 2 },
});
