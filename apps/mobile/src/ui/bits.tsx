import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { Animated, Dimensions, Easing, Pressable, StyleSheet, View, type PressableProps, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';

/*
 * Small animation primitives in the spirit of React Bits (Aurora, Shiny Text, Split Text,
 * Pulse, Magnet), rebuilt on React Native's Animated API with the native driver.
 */

const loop = (v: Animated.Value, duration: number, delay = 0) =>
  Animated.loop(
    Animated.sequence([
      Animated.timing(v, { toValue: 1, duration, delay, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      Animated.timing(v, { toValue: 0, duration, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
    ]),
  );

/** A diagonal band of light that sweeps across its parent every few seconds. */
export function Shine({ every = 4200, opacity = 0.22 }: { every?: number; opacity?: number }) {
  const x = useRef(new Animated.Value(0)).current;
  const width = Dimensions.get('window').width;
  useEffect(() => {
    const l = Animated.loop(
      Animated.sequence([
        Animated.delay(every),
        Animated.timing(x, { toValue: 1, duration: 1100, easing: Easing.inOut(Easing.cubic), useNativeDriver: true }),
        Animated.timing(x, { toValue: 0, duration: 0, useNativeDriver: true }),
      ]),
    );
    l.start();
    return () => l.stop();
  }, [x, every]);
  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: 'absolute',
        top: -40,
        bottom: -40,
        width: 90,
        transform: [{ translateX: x.interpolate({ inputRange: [0, 1], outputRange: [-140, width + 60] }) }, { rotate: '18deg' }],
      }}
    >
      <LinearGradient colors={['transparent', `rgba(255,255,255,${opacity})`, 'transparent']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={StyleSheet.absoluteFill} />
    </Animated.View>
  );
}

/** Thin chromatic gradient line used as an accent edge on matte surfaces. */
export function Hairline({ colors, height = 2, style }: { colors: readonly [string, string, string]; height?: number; style?: StyleProp<ViewStyle> }) {
  return <LinearGradient colors={[...colors]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={[{ height }, style]} />;
}

/** Characters rise and fade in one after another. */
export function SplitText({ text, style, delay = 0, stagger = 35 }: { text: string; style?: StyleProp<TextStyle>; delay?: number; stagger?: number }) {
  const chars = useMemo(() => Array.from(text), [text]);
  const values = useMemo(() => chars.map(() => new Animated.Value(0)), [chars]);
  useEffect(() => {
    const anim = Animated.stagger(
      stagger,
      values.map((v) => Animated.spring(v, { toValue: 1, friction: 7, tension: 90, useNativeDriver: true })),
    );
    const t = setTimeout(() => anim.start(), delay);
    return () => {
      clearTimeout(t);
      anim.stop();
    };
  }, [values, delay, stagger]);
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
      {chars.map((ch, i) => (
        <Animated.Text
          key={i}
          style={[style, { opacity: values[i], transform: [{ translateY: (values[i] as Animated.Value).interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) }] }]}
        >
          {ch === ' ' ? '\u00A0' : ch}
        </Animated.Text>
      ))}
    </View>
  );
}

/** Gently scales its children up and down; good for flames, badges and call-to-action icons. */
export function Pulse({ children, amount = 0.12, duration = 900 }: { children: ReactNode; amount?: number; duration?: number }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const l = loop(v, duration);
    l.start();
    return () => l.stop();
  }, [v, duration]);
  return <Animated.View style={{ transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [1, 1 + amount] }) }] }}>{children}</Animated.View>;
}

/** Pressable that springs down on touch. */
export function PressableScale({ children, style, scaleTo = 0.96, ...rest }: PressableProps & { scaleTo?: number; style?: StyleProp<ViewStyle> }) {
  const s = useRef(new Animated.Value(1)).current;
  const to = (n: number) => Animated.spring(s, { toValue: n, friction: 6, tension: 220, useNativeDriver: true }).start();
  return (
    <Pressable {...rest} onPressIn={(e) => { to(scaleTo); rest.onPressIn?.(e); }} onPressOut={(e) => { to(1); rest.onPressOut?.(e); }}>
      <Animated.View style={[style, { transform: [{ scale: s }] }]}>{children as ReactNode}</Animated.View>
    </Pressable>
  );
}
