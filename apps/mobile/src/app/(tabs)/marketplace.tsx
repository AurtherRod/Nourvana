import {
  RedemptionSchema,
  RedemptionsResponseSchema,
  RewardsResponseSchema,
  WalletSchema,
  type Redemption,
  type Reward,
} from '@fitbro/shared';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Image, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '../../auth/AuthContext';
import { describeRedeemError, REDEMPTION_STATUS_LABELS } from '../../marketplace/errors';
import { RedeemAttempts } from '../../marketplace/idempotency';
import { ErrorText } from '../../ui/components';
import { useLoadOnFocus, usePagedList } from '../../ui/hooks';
import { Badge, Banner, Button, CoinAmount, EmptyState, Header, ProgressBar, Segmented, type Tone } from '../../ui/kit';
import { makeStyles, useTheme } from '../../ui/ThemeContext';

type Tab = 'rewards' | 'redemptions';

const STATUS_TONE: Record<Redemption['status'], Tone> = {
  pending: 'amber',
  fulfilled: 'green',
  refunded: 'gray',
  failed: 'red',
};

function RewardImage({ uri }: { uri: string | null }) {
  const st = useStyles();
  const t = useTheme();
  const [failed, setFailed] = useState(false);
  if (uri && !failed) return <Image source={{ uri }} style={st.image} onError={() => setFailed(true)} />;
  return (
    <LinearGradient colors={t.gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[st.image, st.imagePlaceholder]}>
      <Ionicons name="gift" size={40} color={t.colors.lime} />
    </LinearGradient>
  );
}

function RewardCard({ reward, balance, busy, disabled, onRedeem }: { reward: Reward; balance: number | null; busy: boolean; disabled: boolean; onRedeem: () => void }) {
  const st = useStyles();
  const { colors: c } = useTheme();
  const out = reward.stock <= 0;
  const short = balance !== null ? reward.coinPrice - balance : 0;
  const affordable = balance === null || short <= 0;
  return (
    <View style={st.reward}>
      <View>
        <RewardImage uri={reward.imageUrl} />
        <View style={st.priceTag}>
          <Ionicons name="flash" size={12} color={c.onLime} />
          <Text style={st.priceText}>{reward.coinPrice}</Text>
        </View>
        {reward.stock > 0 && reward.stock <= 5 ? (
          <View style={st.stockTag}>
            <Text style={st.stockText}>Only {reward.stock} left</Text>
          </View>
        ) : null}
      </View>
      <View style={st.rewardBody}>
        <Text style={st.rewardTitle} numberOfLines={2}>
          {reward.title}
        </Text>
        <Text style={st.rewardDesc} numberOfLines={2}>
          {reward.description}
        </Text>
        <View style={{ flex: 1 }} />
        {out ? (
          <Badge label="Out of stock" tone="gray" />
        ) : !affordable && balance !== null ? (
          <View style={{ gap: 4 }}>
            <ProgressBar progress={balance / reward.coinPrice} color={c.lime} />
            <Text style={st.need}>{short} more coins needed</Text>
          </View>
        ) : null}
        <Button
          title={busy ? 'Redeeming…' : 'Redeem'}
          variant={affordable && !out ? 'lime' : 'secondary'}
          small
          disabled={disabled || out}
          loading={busy}
          onPress={onRedeem}
        />
      </View>
    </View>
  );
}

function RedemptionCard({ r }: { r: Redemption }) {
  const st = useStyles();
  const { colors: c } = useTheme();
  return (
    <View style={st.redemption}>
      <View style={st.redemptionTop}>
        <View style={st.redemptionIcon}>
          <Ionicons name="gift" size={20} color={c.lime} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={st.rewardTitle}>{r.rewardTitle}</Text>
          <Text style={st.rewardDesc}>
            {r.coinPrice} coins · {new Date(r.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
          </Text>
        </View>
        <Badge label={REDEMPTION_STATUS_LABELS[r.status]} tone={STATUS_TONE[r.status]} />
      </View>
      {r.status === 'fulfilled' && r.fulfillmentDetails ? (
        <View style={st.voucher}>
          {r.fulfillmentDetails.voucherCode ? (
            <>
              <Text style={st.voucherLabel}>VOUCHER CODE</Text>
              <Text style={st.voucherCode} selectable>
                {r.fulfillmentDetails.voucherCode}
              </Text>
            </>
          ) : null}
          {r.fulfillmentDetails.note ? (
            <Text style={st.voucherNote} selectable>
              {r.fulfillmentDetails.note}
            </Text>
          ) : null}
        </View>
      ) : r.status === 'pending' ? (
        <Text style={st.pendingNote}>We’re preparing your reward. You’ll get a notification when it’s ready.</Text>
      ) : null}
    </View>
  );
}

export default function MarketplaceScreen() {
  const { api } = useAuth();
  const st = useStyles();
  const { colors: c } = useTheme();
  const attempts = useRef(new RedeemAttempts()).current;
  const [tab, setTab] = useState<Tab>('rewards');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  const fetchRewards = useCallback(
    (page: number) => api.get(`/rewards?page=${page}&pageSize=20`, { schema: RewardsResponseSchema }),
    [api],
  );
  const fetchRedemptions = useCallback(
    (page: number) => api.get(`/redemptions?page=${page}&pageSize=20`, { schema: RedemptionsResponseSchema }),
    [api],
  );
  const loadWallet = useCallback(() => api.get('/wallet', { schema: WalletSchema }), [api]);
  const rewards = usePagedList(fetchRewards);
  const redemptions = usePagedList(fetchRedemptions);
  const wallet = useLoadOnFocus(loadWallet);
  const balance = wallet.data?.balance ?? null;

  const redeem = async (reward: Reward) => {
    setBusyId(reward.id);
    setMessage(null);
    const idempotencyKey = attempts.keyFor(reward.id);
    try {
      await api.post('/redemptions', { body: { rewardId: reward.id, idempotencyKey }, schema: RedemptionSchema });
      attempts.resolve(reward.id);
      setMessage({ text: `Redeemed "${reward.title}". Check My redemptions for updates.`, error: false });
      await Promise.all([rewards.refresh(), redemptions.refresh(), wallet.reload()]);
    } catch (e) {
      const info = describeRedeemError(e);
      if (!info.retryable) attempts.resolve(reward.id); // keep the key only when a retry is the same attempt
      setMessage({ text: info.message, error: true });
      if (!info.retryable) void rewards.refresh();
    } finally {
      setBusyId(null);
    }
  };

  const confirmRedeem = (reward: Reward) =>
    Alert.alert(`Redeem ${reward.title}?`, `This spends ${reward.coinPrice} coins from your balance.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Redeem', onPress: () => void redeem(reward) },
    ]);

  const header = (
    <View style={{ gap: 16, marginBottom: 8 }}>
      <Header title="Rewards" subtitle="Spend your coins on treats you’ve earned." right={<CoinAmount value={balance ?? '–'} size={16} />} />
      <Segmented
        options={[
          { value: 'rewards', label: 'Marketplace' },
          { value: 'redemptions', label: 'My redemptions' },
        ]}
        value={tab}
        onChange={setTab}
      />
      {message ? <Banner tone={message.error ? 'red' : 'green'} text={message.text} /> : null}
      <ErrorText error={tab === 'rewards' ? rewards.error : redemptions.error} />
    </View>
  );

  const refresh = (
    <RefreshControl
      refreshing={false}
      onRefresh={() => void Promise.all([rewards.refresh(), redemptions.refresh(), wallet.reload()])}
      tintColor={c.primary}
      colors={[c.primary]}
    />
  );

  return (
    <SafeAreaView style={st.screen} edges={['top']}>
      {tab === 'rewards' ? (
        <FlatList
          key="rewards"
          contentContainerStyle={st.content}
          columnWrapperStyle={{ gap: 12 }}
          numColumns={2}
          data={rewards.items}
          keyExtractor={(r) => r.id}
          refreshControl={refresh}
          showsVerticalScrollIndicator={false}
          ListHeaderComponent={header}
          ItemSeparatorComponent={() => <View style={{ height: 12 }} />}
          renderItem={({ item }) => (
            <RewardCard
              reward={item}
              balance={balance}
              busy={busyId === item.id}
              disabled={busyId !== null}
              onRedeem={() => confirmRedeem(item)}
            />
          )}
          ListEmptyComponent={
            rewards.loading ? (
              <ActivityIndicator color={c.primary} style={{ marginTop: 24 }} />
            ) : (
              <EmptyState icon="gift-outline" title="No rewards yet" message="New rewards are added regularly. Check back soon." />
            )
          }
          ListFooterComponent={
            rewards.hasMore ? <Button title="Load more rewards" variant="secondary" small style={{ marginTop: 16 }} onPress={() => void rewards.loadMore()} /> : null
          }
        />
      ) : (
        <FlatList
          key="redemptions"
          contentContainerStyle={st.content}
          data={redemptions.items}
          keyExtractor={(r) => r.id}
          refreshControl={refresh}
          showsVerticalScrollIndicator={false}
          ListHeaderComponent={header}
          ItemSeparatorComponent={() => <View style={{ height: 12 }} />}
          renderItem={({ item }) => <RedemptionCard r={item} />}
          ListEmptyComponent={
            redemptions.loading ? (
              <ActivityIndicator color={c.primary} style={{ marginTop: 24 }} />
            ) : (
              <EmptyState
                icon="bag-handle-outline"
                title="No redemptions yet"
                message="Rewards you redeem will show up here with their status and voucher codes."
                action={<Button title="Browse rewards" small onPress={() => setTab('rewards')} />}
              />
            )
          }
          ListFooterComponent={
            redemptions.hasMore ? (
              <Button title="Load more redemptions" variant="secondary" small style={{ marginTop: 16 }} onPress={() => void redemptions.loadMore()} />
            ) : null
          }
        />
      )}
    </SafeAreaView>
  );
}

const useStyles = makeStyles((t) => {
  const c = t.colors;
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.bg },
    content: { padding: 20, paddingBottom: 120 },
    reward: { flex: 1, backgroundColor: c.surface, borderRadius: 22, overflow: 'hidden', ...t.card, borderColor: t.dark ? c.primaryLight : 'transparent' },
    image: { width: '100%', height: 116 },
    imagePlaceholder: { alignItems: 'center', justifyContent: 'center' },
    priceTag: { position: 'absolute', top: 10, left: 10, flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: c.lime, paddingHorizontal: 9, paddingVertical: 4, borderRadius: 999 },
    priceText: { color: c.onLime, fontWeight: '900', fontSize: 13 },
    stockTag: { position: 'absolute', bottom: 8, right: 8, backgroundColor: 'rgba(35,35,35,0.85)', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
    stockText: { color: c.lime, fontWeight: '800', fontSize: 11 },
    rewardBody: { padding: 12, gap: 6, flex: 1, minHeight: 150 },
    rewardTitle: { color: t.dark ? c.lime : c.text, fontWeight: '800', fontSize: 15 },
    rewardDesc: { color: c.textMuted, fontSize: 12, lineHeight: 16 },
    need: { color: c.textMuted, fontSize: 11, fontWeight: '700' },
    redemption: { backgroundColor: c.surface, borderRadius: 22, padding: 14, gap: 12, ...t.card },
    redemptionTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    redemptionIcon: { width: 42, height: 42, borderRadius: 14, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center' },
    voucher: { backgroundColor: t.dark ? '#2F2B45' : c.primarySoft, borderRadius: 16, padding: 14, borderWidth: 1.5, borderStyle: 'dashed', borderColor: c.primaryLight, gap: 4 },
    voucherLabel: { color: c.textMuted, fontSize: 11, fontWeight: '800', letterSpacing: 1.2 },
    voucherCode: { color: c.highlight, fontSize: 22, fontWeight: '900', letterSpacing: 2 },
    voucherNote: { color: c.text, fontSize: 13 },
    pendingNote: { color: c.textMuted, fontSize: 13 },
  });
});
