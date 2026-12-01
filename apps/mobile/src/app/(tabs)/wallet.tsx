import { TransactionsResponseSchema, WalletSchema, type Transaction } from '@fitbro/shared';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useCallback } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '../../auth/AuthContext';
import { ErrorText } from '../../ui/components';
import { useLoadOnFocus, usePagedList } from '../../ui/hooks';
import { Button, EmptyState, Header, ProgressBar, SectionTitle, type IconName } from '../../ui/kit';
import { makeStyles, useTheme } from '../../ui/ThemeContext';
import { formatCoins } from '../../wallet/format';

const TX_META: Record<Transaction['type'], { label: string; icon: IconName }> = {
  earn: { label: 'Steps reward', icon: 'footsteps' },
  redeem: { label: 'Reward redeemed', icon: 'gift' },
  refund: { label: 'Refund', icon: 'arrow-undo' },
  adjustment: { label: 'Balance adjustment', icon: 'construct' },
};

function TxRow({ tx }: { tx: Transaction }) {
  const st = useStyles();
  const { colors: c } = useTheme();
  const meta = TX_META[tx.type];
  const positive = tx.amount > 0;
  return (
    <View style={st.tx}>
      <View style={[st.txIcon, { backgroundColor: positive ? c.lime : c.primary }]}>
        <Ionicons name={meta.icon} size={20} color={positive ? c.onLime : c.white} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={st.txTitle}>{meta.label}</Text>
        <Text style={st.txDate}>
          {new Date(tx.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} ·{' '}
          {new Date(tx.createdAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
        </Text>
      </View>
      <Text style={[st.txAmount, { color: positive ? c.success : c.text }]}>{formatCoins(tx.amount)}</Text>
    </View>
  );
}

export default function WalletScreen() {
  const { api } = useAuth();
  const st = useStyles();
  const t = useTheme();
  const c = t.colors;
  const loadWallet = useCallback(() => api.get('/wallet', { schema: WalletSchema }), [api]);
  const wallet = useLoadOnFocus(loadWallet);
  const fetchPage = useCallback(
    (page: number) => api.get(`/wallet/transactions?page=${page}&pageSize=20`, { schema: TransactionsResponseSchema }),
    [api],
  );
  const txs = usePagedList(fetchPage);
  const w = wallet.data;
  const spent = w ? Math.max(0, w.lifetimeCoinsEarned - w.balance) : 0;

  return (
    <SafeAreaView style={st.screen} edges={['top']}>
      <FlatList
        contentContainerStyle={st.content}
        data={txs.items}
        keyExtractor={(tx) => tx.id}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={txs.loading && txs.items.length === 0}
            onRefresh={() => void Promise.all([wallet.reload(), txs.refresh()])}
            tintColor={c.primary}
            colors={[c.primary]}
          />
        }
        ListHeaderComponent={
          <View style={{ gap: 16, marginBottom: 6 }}>
            <Header title="Wallet" subtitle="Your coins and every movement on them." />
            <LinearGradient colors={t.gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={st.balanceCard}>
              <View style={st.blob} />
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <View style={st.coin}>
                  <Ionicons name="flash" size={16} color={c.onLime} />
                </View>
                <Text style={st.balanceLabel}>Available balance</Text>
              </View>
              <Text style={st.balance}>
                {w?.balance.toLocaleString('en-US') ?? '–'} <Text style={st.balanceUnit}>coins</Text>
              </Text>
              <View style={st.balanceRow}>
                <View>
                  <Text style={st.miniValue}>{w?.lifetimeCoinsEarned.toLocaleString('en-US') ?? '–'}</Text>
                  <Text style={st.miniLabel}>Lifetime earned</Text>
                </View>
                <View>
                  <Text style={st.miniValue}>{w ? spent.toLocaleString('en-US') : '–'}</Text>
                  <Text style={st.miniLabel}>Spent</Text>
                </View>
                <View>
                  <Text style={st.miniValue}>{w?.dailyCap ?? '–'}</Text>
                  <Text style={st.miniLabel}>Daily cap</Text>
                </View>
              </View>
              {w && w.lifetimeCoinsEarned > 0 ? (
                <View style={{ gap: 6 }}>
                  <ProgressBar progress={w.balance / w.lifetimeCoinsEarned} color={c.lime} track="rgba(255,255,255,0.25)" />
                  <Text style={st.miniLabel}>{Math.round((w.balance / w.lifetimeCoinsEarned) * 100)}% of everything you earned is still yours to spend</Text>
                </View>
              ) : null}
            </LinearGradient>
            <ErrorText error={wallet.error ?? txs.error} />
            <SectionTitle title="Activity" />
          </View>
        }
        renderItem={({ item }) => <TxRow tx={item} />}
        ItemSeparatorComponent={() => <View style={st.sep} />}
        ListEmptyComponent={
          txs.loading ? (
            <ActivityIndicator color={c.primary} style={{ marginTop: 24 }} />
          ) : (
            <EmptyState icon="receipt-outline" title="No activity yet" message="Walk to earn your first coins. They will appear here." />
          )
        }
        ListFooterComponent={
          txs.hasMore ? <Button title="Load more" variant="secondary" small style={{ marginTop: 16 }} onPress={() => void txs.loadMore()} /> : null
        }
      />
    </SafeAreaView>
  );
}

const useStyles = makeStyles((t) => {
  const c = t.colors;
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.bg },
    content: { padding: 20, paddingBottom: 120 },
    balanceCard: { borderRadius: 28, padding: 22, gap: 14, overflow: 'hidden' },
    blob: { position: 'absolute', width: 200, height: 200, borderRadius: 100, backgroundColor: 'rgba(226,241,99,0.16)', top: -70, right: -50 },
    coin: { width: 26, height: 26, borderRadius: 13, backgroundColor: c.lime, alignItems: 'center', justifyContent: 'center' },
    balanceLabel: { color: '#EDE8FF', fontWeight: '700', fontSize: 14 },
    balance: { color: '#FFFFFF', fontSize: 44, fontWeight: '900', letterSpacing: -1.5 },
    balanceUnit: { fontSize: 18, fontWeight: '700', color: '#EDE8FF' },
    balanceRow: { flexDirection: 'row', justifyContent: 'space-between' },
    miniValue: { color: c.lime, fontSize: 18, fontWeight: '800' },
    miniLabel: { color: '#EDE8FF', fontSize: 12, fontWeight: '600' },
    tx: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: c.surface, padding: 14, borderRadius: 18, ...t.card },
    txIcon: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
    txTitle: { color: c.text, fontWeight: '700', fontSize: 15 },
    txDate: { color: c.textMuted, fontSize: 12, marginTop: 2 },
    txAmount: { fontSize: 17, fontWeight: '900' },
    sep: { height: 10 },
  });
});
