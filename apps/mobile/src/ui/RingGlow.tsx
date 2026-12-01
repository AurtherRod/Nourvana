import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';

/**
 * Soft round glow drawn with a radial gradient (no elevation shadow, so Android cannot
 * render it as a polygon). Positioned to sit centred behind a ring of ingSize px.
 */
export function RingGlow({ color, ringSize = 168, size = ringSize * 1.43 }: { color: string; ringSize?: number; size?: number }) {
  const offset = (ringSize - size) / 2;
  return (
    <Svg pointerEvents="none" width={size} height={size} style={{ position: 'absolute', left: offset, top: offset }}>
      <Defs>
        <RadialGradient id="glow" cx="50%" cy="50%" r="50%">
          <Stop offset="0.35" stopColor={color} stopOpacity="0.38" />
          <Stop offset="1" stopColor={color} stopOpacity="0" />
        </RadialGradient>
      </Defs>
      <Circle cx={size / 2} cy={size / 2} r={size / 2} fill="url(#glow)" />
    </Svg>
  );
}
