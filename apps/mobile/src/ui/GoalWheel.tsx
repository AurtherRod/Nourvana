import { useEffect, useRef, useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, Text, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { GOAL_OPTIONS } from '../home/stepGoal';
import { tap } from './kit';
import { makeStyles, useTheme } from './ThemeContext';

const ITEM_H = 52;
const VISIBLE = 5;

/** Bottom-sheet wheel picker for the daily step target. */
export function GoalWheel({
  visible,
  value,
  onCancel,
  onSave,
}: {
  visible: boolean;
  value: number;
  onCancel: () => void;
  onSave: (goal: number) => void;
}) {
  const st = useStyles();
  const { colors } = useTheme();
  const listRef = useRef<FlatList<number>>(null);
  const [selected, setSelected] = useState(value);

  useEffect(() => {
    if (visible) setSelected(value);
  }, [visible, value]);

  const indexOf = (v: number) => Math.max(0, GOAL_OPTIONS.indexOf(v));

  const settle = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const i = Math.min(GOAL_OPTIONS.length - 1, Math.max(0, Math.round(e.nativeEvent.contentOffset.y / ITEM_H)));
    const next = GOAL_OPTIONS[i];
    if (next !== undefined && next !== selected) {
      setSelected(next);
      tap();
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onCancel}>
      <Pressable style={st.backdrop} onPress={onCancel} accessibilityLabel="Close" />
      <View style={st.sheet}>
        <View style={st.grab} />
        <Text style={st.title}>Daily step target</Text>
        <Text style={st.sub}>Spin to choose how many steps you want to hit each day.</Text>
        <View style={{ height: ITEM_H * VISIBLE }}>
          <View pointerEvents="none" style={[st.highlight, { top: ITEM_H * Math.floor(VISIBLE / 2) }]} />
          <FlatList
            ref={listRef}
            data={GOAL_OPTIONS}
            keyExtractor={(n) => String(n)}
            showsVerticalScrollIndicator={false}
            snapToInterval={ITEM_H}
            decelerationRate="fast"
            getItemLayout={(_, index) => ({ length: ITEM_H, offset: ITEM_H * index, index })}
            initialScrollIndex={indexOf(value)}
            contentContainerStyle={{ paddingVertical: ITEM_H * Math.floor(VISIBLE / 2) }}
            onMomentumScrollEnd={settle}
            onScrollEndDrag={settle}
            renderItem={({ item }) => {
              const dist = Math.abs(GOAL_OPTIONS.indexOf(item) - indexOf(selected));
              return (
                <Pressable
                  style={st.item}
                  onPress={() => {
                    setSelected(item);
                    listRef.current?.scrollToIndex({ index: indexOf(item), animated: true });
                  }}
                >
                  <Text
                    style={[
                      st.itemText,
                      { opacity: dist === 0 ? 1 : dist === 1 ? 0.55 : 0.28, fontSize: dist === 0 ? 30 : 22 },
                      dist === 0 && { color: colors.primary },
                    ]}
                  >
                    {item.toLocaleString()}
                  </Text>
                </Pressable>
              );
            }}
          />
        </View>
        <View style={st.row}>
          <Pressable style={[st.btn, st.btnGhost]} onPress={onCancel} accessibilityRole="button">
            <Text style={st.btnGhostText}>Cancel</Text>
          </Pressable>
          <Pressable
            style={[st.btn, st.btnPrimary]}
            onPress={() => {
              tap();
              onSave(selected);
            }}
            accessibilityRole="button"
          >
            <Text style={st.btnPrimaryText}>Set target</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const useStyles = makeStyles((t) => {
  const c = t.colors;
  return StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)' },
    sheet: { backgroundColor: c.bg, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 20, paddingBottom: 32, gap: 8 },
    grab: { alignSelf: 'center', width: 44, height: 5, borderRadius: 3, backgroundColor: c.textMuted, opacity: 0.4, marginBottom: 6 },
    title: { color: c.text, fontSize: 20, fontWeight: '800', textAlign: 'center' },
    sub: { color: c.textMuted, fontSize: 13, textAlign: 'center', marginBottom: 8 },
    highlight: { position: 'absolute', left: 0, right: 0, height: ITEM_H, borderRadius: 16, backgroundColor: c.primaryLight, opacity: 0.35 },
    item: { height: ITEM_H, alignItems: 'center', justifyContent: 'center' },
    itemText: { color: c.text, fontWeight: '800', letterSpacing: -0.5 },
    row: { flexDirection: 'row', gap: 12, marginTop: 12 },
    btn: { flex: 1, height: 50, borderRadius: 25, alignItems: 'center', justifyContent: 'center' },
    btnGhost: { borderWidth: 1.5, borderColor: c.primary },
    btnGhostText: { color: c.primary, fontWeight: '800', fontSize: 15 },
    btnPrimary: { backgroundColor: c.primary },
    btnPrimaryText: { color: '#FFFFFF', fontWeight: '800', fontSize: 15 },
  });
});
