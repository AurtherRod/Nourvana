import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useEffect, useMemo, useRef } from 'react';
import { Animated, Dimensions, Easing, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useTheme } from './ThemeContext';

const { width: W, height: H } = Dimensions.get('window');
const PIECES = 36;
const COLORS = ['#896CFE', '#8FD14F', '#FFD166', '#FF6B9A', '#4CC9F0', '#FFFFFF'];

interface Piece {
  x: number;
  drift: number;
  size: number;
  color: string;
  delay: number;
  spin: number;
  fall: Animated.Value;
}

/** Full-screen confetti plus a badge that pops in when the daily step target is reached. */
export function Celebration({
  visible,
  goal,
  onClose,
}: {
  visible: boolean;
  goal: number;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const pop = useRef(new Animated.Value(0)).current;
  const pieces = useMemo<Piece[]>(
    () =>
      Array.from({ length: PIECES }, (_, i) => ({
        x: Math.random() * W,
        drift: (Math.random() - 0.5) * 120,
        size: 8 + Math.random() * 8,
        color: COLORS[i % COLORS.length] as string,
        delay: Math.random() * 500,
        spin: 2 + Math.random() * 4,
        fall: new Animated.Value(0),
      })),
    [visible],
  );

  useEffect(() => {
    if (!visible) return;
    pop.setValue(0);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    Animated.spring(pop, { toValue: 1, friction: 5, tension: 70, useNativeDriver: true }).start();
    const anims = pieces.map((p) =>
      Animated.timing(p.fall, { toValue: 1, duration: 2200 + Math.random() * 1200, delay: p.delay, easing: Easing.in(Easing.quad), useNativeDriver: true }),
    );
    Animated.parallel(anims).start();
  }, [visible, pieces, pop]);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={st.backdrop} onPress={onClose}>
        {pieces.map((p, i) => (
          <Animated.View
            key={i}
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: p.x,
              top: -20,
              width: p.size,
              height: p.size * 0.5,
              borderRadius: 2,
              backgroundColor: p.color,
              transform: [
                { translateY: p.fall.interpolate({ inputRange: [0, 1], outputRange: [0, H + 40] }) },
                { translateX: p.fall.interpolate({ inputRange: [0, 1], outputRange: [0, p.drift] }) },
                { rotate: p.fall.interpolate({ inputRange: [0, 1], outputRange: ['0deg', `${p.spin * 360}deg`] }) },
              ],
            }}
          />
        ))}
        <Animated.View style={[st.card, { backgroundColor: colors.bg, transform: [{ scale: pop }], opacity: pop }]}>
          <View style={[st.badge, { backgroundColor: colors.lime }]}>
            <Ionicons name="trophy" size={44} color={colors.onLime} />
          </View>
          <Text style={[st.title, { color: colors.text }]}>Target reached!</Text>
          <Text style={[st.body, { color: colors.textMuted }]}>You hit {goal.toLocaleString()} steps today. Amazing work!</Text>
          <Pressable style={[st.btn, { backgroundColor: colors.primary }]} onPress={onClose} accessibilityRole="button">
            <Text style={st.btnText}>Awesome</Text>
          </Pressable>
        </Animated.View>
      </Pressable>
    </Modal>
  );
}

const st = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center' },
  card: { width: W * 0.8, borderRadius: 28, padding: 24, alignItems: 'center', gap: 10 },
  badge: { width: 88, height: 88, borderRadius: 44, alignItems: 'center', justifyContent: 'center', marginTop: -62 },
  title: { fontSize: 24, fontWeight: '900', letterSpacing: -0.5 },
  body: { fontSize: 14, textAlign: 'center', lineHeight: 20 },
  btn: { marginTop: 8, paddingHorizontal: 36, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  btnText: { color: '#FFFFFF', fontWeight: '800', fontSize: 15 },
});
