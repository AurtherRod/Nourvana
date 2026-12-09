import {
  REWARD_CATEGORY_LABELS,
  RedemptionSchema,
  RedemptionsResponseSchema,
  RewardsResponseSchema,
  tierRank,
  type Redemption,
  type Reward,
} from '@fitbro/shared';
import { Ionicons } from '@expo/vector-icons';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, FlatList, Image, Linking, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../../auth/AuthContext';
import { CATEGORY_ICONS } from '../../member/copy';
import { useMember } from '../../member/MemberContext';
import { describeRedeemError, REDEMPTION_STATUS_LABELS } from '../../marketplace/errors';
import { RedeemAttempts } from '../../marketplace/idempotency';
import { ErrorText } from '../../ui/components';
import { usePagedList } from '../../ui/hooks';
import { Badge, Banner, Button, EmptyState, Header, Segmented, ThemedRefreshControl, type Tone } from '../../ui/kit';
import { TierBadge } from '../../ui/nv';
import { TIER_COLORS } from '../../ui/theme';
import { makeStyles, useTheme } from '../../ui/ThemeContext';

type Tab = 'vault' | 'claims';
type Scope = 'mine' | 'all';
const STATUS_TONE: Record<Redemption['status'], Tone> = { pending: 'amber', fulfilled: 'green', refunded: 'gray', failed: 'red' };

function RewardRow({ reward, locked, affordable, busy, disabled, onClaim }: { reward: Reward; locked: boolean; affordable: boolean; busy: boolean; disabled: boolean; onClaim: () => void }) {
  const st = useStyles();
  const [imgFailed, setImgFailed] = useState(false);
  const out = reward.stock <= 0;
  const col = TIER_COLORS[reward.requiredTier];
  return (
    <View style={[st.reward, locked && { opacity: 0.7 }]}>
      <View style={[st.thumb, { backgroundColor: col.bg }]}>
        {reward.imageUrl && !imgFailed ? (
          <Image source={{ uri: reward.imageUrl }} style={StyleSheet.absoluteFill} onError={() => setImgFailed(true)} />
        ) : (
          <Ionicons name={reward.category ? CATEGORY_ICONS[reward.category] : 'gift'} size={30} color={col.fg} />
        )}
        {locked ? (
          <View style={st.lockOverlay}>
            <Ionicons name="lock-closed" size={22} color="#FFFFFF" />
          </View>
        ) : null}
      </View>
      <View style={{ flex: 1, gap: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {reward.partnerName ? <Text style={st.partner}>{reward.partnerName}</Text> : null}
          {reward.category ? <Text style={st.category}>{REWARD_CATEGORY_LABELS[reward.category]}</Text> : null}
        </View>
        <Text style={st.title} numberOfLines={2}>{reward.title}</Text>
        {reward.description ? <Text style={st.desc} numberOfLines={2}>{reward.description}</Text> : null}
        <View style={st.rewardFoot}>
          <Text style={st.price}>{reward.coinPrice.toLocaleString('en-IN')} pts</Text>
          {locked ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={st.lockText}>Unlocks at</Text>
              <TierBadge tier={reward.requiredTier} size="sm" />
            </View>
          ) : out ? (
            <Badge label="Out of stock" tone="gray" />
          ) : (
            <Button title="Claim" small variant={affordable ? 'lime' : 'secondary'} loading={busy} disabled={disabled || !affordable} onPress={onClaim} />
          )}
        </View>
        {!locked && !out && !affordable ? <Text style={st.lockText}>Not enough points yet</Text> : null}
      </View>
    </View>
  );
}

function ClaimInfo({ r, onOpen }: { r: Redemption; onOpen: (r: Redemption) => void }) {
  const st = useStyles();
  if (r.status === 'refunded' || r.status === 'failed') return null;
  const claim = r.claim;
  if (claim?.mode === 'coupon' && claim.couponCode) {
    return (
      <View style={st.voucher}>
        <Text style={st.voucherLabel}>COUPON CODE</Text>
        <Text style={st.voucherCode} selectable>{claim.couponCode}</Text>
        {claim.partnerUrl ? <Button title={`Open ${claim.partnerName ?? 'partner'}`} variant="secondary" small onPress={() => onOpen(r)} /> : null}
      </View>
    );
  }
  if (claim?.partnerUrl && (claim.mode === 'coupon' || r.status === 'pending')) {
    return <Button title={`Continue to ${claim.partnerName ?? 'partner'}`} variant="secondary" small icon="open-outline" onPress={() => onOpen(r)} />;
  }
  if (r.status === 'fulfilled' && r.fulfillmentDetails?.voucherCode) {
    return (
      <View style={st.voucher}>
        <Text style={st.voucherLabel}>VOUCHER CODE</Text>
        <Text style={st.voucherCode} selectable>{r.fulfillmentDetails.voucherCode}</Text>
      </View>
    );
  }
  if (r.status === 'pending') return <Text style={st.desc}>We’re preparing your reward. You’ll get a notification when it’s ready.</Text>;
  return null;
}

export default function VaultScreen() {
  const { api } = useAuth();
  const member = useMember();
  const me = member.me;
  const st = useStyles();
  const { colors: c } = useTheme();
  const insets = useSafeAreaInsets();
  const attempts = useRef(new RedeemAttempts()).current;
  const [tab, setTab] = useState<Tab>('vault');
  const [scope, setScope] = useState<Scope>('mine');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [confirm, setConfirm] = useState<Reward | null>(null);
  const [leaving, setLeaving] = useState<Redemption | null>(null);
  const [coupon, setCoupon] = useState<Redemption | null>(null);

  const fetchRewards = useCallback(
    (page: number) => api.get(`/rewards?page=${page}&pageSize=20${scope === 'all' ? '&all=true' : ''}`, { schema: RewardsResponseSchema }),
    [api, scope],
  );
  const fetchClaims = useCallback((page: number) => api.get(`/redemptions?page=${page}&pageSize=20`, { schema: RedemptionsResponseSchema }), [api]);
  const rewards = usePagedList(fetchRewards);
  const claims = usePagedList(fetchClaims);
  const balance = me?.balance ?? 0;
  const myRank = me ? tierRank(me.tier) : 0;

  const openPartner = (r: Redemption) => {
    const url = r.claim?.partnerUrl;
    if (url) void Linking.openURL(url).catch(() => setMessage({ text: 'Could not open the partner page.', error: true }));
  };
  /** Opted-in claims show the leaving notice first; coupon links open straight away. */
  const open = (r: Redemption) => (r.claim?.mode === 'partner' ? setLeaving(r) : openPartner(r));

  const claim = async (reward: Reward) => {
    setConfirm(null);
    setBusyId(reward.id);
    setMessage(null);
    const idempotencyKey = attempts.keyFor(reward.id);
    try {
      const r = await api.post('/redemptions', { body: { rewardId: reward.id, idempotencyKey }, schema: RedemptionSchema });
      attempts.resolve(reward.id);
      await Promise.all([rewards.refresh(), claims.refresh(), member.refresh()]);
      if (r.claim?.mode === 'partner') setLeaving(r);
      else if (r.claim?.mode === 'coupon') setCoupon(r);
      else setMessage({ text: `Claimed "${reward.title}". Check My claims for updates.`, error: false });
    } catch (e) {
      const info = describeRedeemError(e);
      if (!info.retryable) attempts.resolve(reward.id);
      setMessage({ text: info.message, error: true });
      if (!info.retryable) void rewards.refresh();
    } finally {
      setBusyId(null);
    }
  };

  const header = (
    <View style={{ gap: 14, marginBottom: 10 }}>
      <Header
        title="Rewards Vault"
        subtitle={me ? `${me.balance.toLocaleString('en-IN')} points to spend` : undefined}
        right={me ? <TierBadge tier={me.tier} /> : undefined}
      />
      <Segmented options={[{ value: 'vault', label: 'Vault' }, { value: 'claims', label: 'My claims' }]} value={tab} onChange={setTab} />
      {tab === 'vault' ? (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {(['mine', 'all'] as const).map((s) => (
            <Pressable key={s} onPress={() => setScope(s)} style={[st.filter, scope === s && st.filterOn]}>
              <Text style={[st.filterText, scope === s && st.filterTextOn]}>{s === 'mine' ? 'My categories' : 'Everything'}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {message ? <Banner tone={message.error ? 'red' : 'green'} text={message.text} /> : null}
      <ErrorText error={tab === 'vault' ? rewards.error : claims.error} />
    </View>
  );
  const refresh = <ThemedRefreshControl onRefresh={() => void Promise.all([rewards.refresh(), claims.refresh(), member.refresh()])} />;

  return (
    <SafeAreaView style={st.screen} edges={['top']}>
      {tab === 'vault' ? (
        <FlatList
          key="vault"
          contentContainerStyle={st.content}
          data={rewards.items}
          keyExtractor={(r) => r.id}
          refreshControl={refresh}
          showsVerticalScrollIndicator={false}
          ListHeaderComponent={header}
          ItemSeparatorComponent={() => <View style={{ height: 12 }} />}
          renderItem={({ item }) => (
            <RewardRow
              reward={item}
              locked={tierRank(item.requiredTier) > myRank}
              affordable={balance >= item.coinPrice}
              busy={busyId === item.id}
              disabled={busyId !== null}
              onClaim={() => setConfirm(item)}
            />
          )}
          ListEmptyComponent={
            rewards.loading ? (
              <ActivityIndicator color={c.primary} style={{ marginTop: 24 }} />
            ) : (
              <EmptyState icon="gift-outline" title="Nothing here yet" message={scope === 'mine' ? 'No rewards in your categories right now. Try Everything, or check back soon.' : 'New partner rewards are added regularly.'} />
            )
          }
          ListFooterComponent={rewards.hasMore ? <Button title="Load more" variant="secondary" small style={{ marginTop: 16 }} onPress={() => void rewards.loadMore()} /> : null}
        />
      ) : (
        <FlatList
          key="claims"
          contentContainerStyle={st.content}
          data={claims.items}
          keyExtractor={(r) => r.id}
          refreshControl={refresh}
          showsVerticalScrollIndicator={false}
          ListHeaderComponent={header}
          ItemSeparatorComponent={() => <View style={{ height: 12 }} />}
          renderItem={({ item }) => (
            <View style={st.claim}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <View style={st.claimIcon}>
                  <Ionicons name="gift" size={20} color={c.primary} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={st.title}>{item.rewardTitle}</Text>
                  <Text style={st.desc}>
                    {item.coinPrice.toLocaleString('en-IN')} pts · {new Date(item.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                  </Text>
                </View>
                <Badge label={REDEMPTION_STATUS_LABELS[item.status]} tone={STATUS_TONE[item.status]} />
              </View>
              <ClaimInfo r={item} onOpen={open} />
            </View>
          )}
          ListEmptyComponent={
            claims.loading ? (
              <ActivityIndicator color={c.primary} style={{ marginTop: 24 }} />
            ) : (
              <EmptyState icon="bag-handle-outline" title="No claims yet" message="Rewards you claim appear here with their codes and links." action={<Button title="Open the vault" small onPress={() => setTab('vault')} />} />
            )
          }
          ListFooterComponent={claims.hasMore ? <Button title="Load more" variant="secondary" small style={{ marginTop: 16 }} onPress={() => void claims.loadMore()} /> : null}
        />
      )}

      <Sheet visible={confirm !== null} onClose={() => setConfirm(null)} bottom={insets.bottom}>
        {confirm ? (
          <>
            <Text style={st.sheetTitle}>Claim {confirm.title}?</Text>
            <Text style={st.desc}>This spends {confirm.coinPrice.toLocaleString('en-IN')} points. Spending points never lowers your tier.</Text>
            <Button title="Claim with points" icon="checkmark" onPress={() => void claim(confirm)} />
            <Button title="Cancel" variant="outline" onPress={() => setConfirm(null)} />
          </>
        ) : null}
      </Sheet>

      <Sheet visible={leaving !== null} onClose={() => setLeaving(null)} bottom={insets.bottom}>
        {leaving ? (
          <>
            <Ionicons name="exit-outline" size={30} color={c.primary} />
            <Text style={st.sheetTitle}>You are leaving Nourvana Club</Text>
            <Text style={st.desc}>
              You’re going to {leaving.claim?.partnerName ?? 'our partner'}’s site to finish redeeming. Their privacy policy applies there. We send them a one-time redemption token only.
            </Text>
            <Button
              title={`Continue to ${leaving.claim?.partnerName ?? 'partner'}`}
              icon="open-outline"
              onPress={() => {
                openPartner(leaving);
                setLeaving(null);
              }}
            />
            <Button title="Not now" variant="outline" onPress={() => setLeaving(null)} />
          </>
        ) : null}
      </Sheet>

      <Sheet visible={coupon !== null} onClose={() => setCoupon(null)} bottom={insets.bottom}>
        {coupon ? (
          <>
            <Ionicons name="pricetag-outline" size={30} color={c.primary} />
            <Text style={st.sheetTitle}>Reward claimed</Text>
            {coupon.claim?.couponCode ? (
              <View style={st.voucher}>
                <Text style={st.voucherLabel}>COUPON CODE</Text>
                <Text style={st.voucherCode} selectable>{coupon.claim.couponCode}</Text>
              </View>
            ) : null}
            <Text style={st.desc}>No personal data was shared with the partner. Your code is saved in My claims.</Text>
            {coupon.claim?.partnerUrl ? <Button title={`Open ${coupon.claim.partnerName ?? 'partner'}`} icon="open-outline" onPress={() => openPartner(coupon)} /> : null}
            <Button title="Done" variant="outline" onPress={() => setCoupon(null)} />
          </>
        ) : null}
      </Sheet>
    </SafeAreaView>
  );
}

function Sheet({ visible, onClose, bottom, children }: { visible: boolean; onClose: () => void; bottom: number; children: ReactNode }) {
  const st = useStyles();
  const { colors: c } = useTheme();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: c.overlay }]} onPress={onClose} />
      <View style={[st.sheet, { paddingBottom: bottom + 16 }]}>{children}</View>
    </Modal>
  );
}

const useStyles = makeStyles((t) => {
  const c = t.colors;
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.bg },
    content: { padding: 20, paddingBottom: 120 },
    filter: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, borderWidth: 1.5, borderColor: c.border },
    filterOn: { backgroundColor: c.text, borderColor: c.text },
    filterText: { color: c.text, fontWeight: '700', fontSize: 13 },
    filterTextOn: { color: c.bg },
    reward: { flexDirection: 'row', gap: 14, backgroundColor: c.surface, borderRadius: 22, padding: 12, ...t.card },
    thumb: { width: 92, height: 92, borderRadius: 18, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
    lockOverlay: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(35,38,58,0.55)', alignItems: 'center', justifyContent: 'center' },
    partner: { color: c.highlight, fontSize: 12, fontWeight: '800' },
    category: { color: c.textMuted, fontSize: 12, fontWeight: '600' },
    title: { color: c.text, fontSize: 16, fontWeight: '800' },
    desc: { color: c.textMuted, fontSize: 13, lineHeight: 18 },
    rewardFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4, gap: 8 },
    price: { color: c.text, fontSize: 15, fontWeight: '900' },
    lockText: { color: c.textMuted, fontSize: 12, fontWeight: '700' },
    claim: { backgroundColor: c.surface, borderRadius: 22, padding: 14, gap: 12, ...t.card },
    claimIcon: { width: 42, height: 42, borderRadius: 14, backgroundColor: c.primarySoft, alignItems: 'center', justifyContent: 'center' },
    voucher: { backgroundColor: c.surfaceAlt, borderRadius: 16, padding: 14, borderWidth: 1.5, borderStyle: 'dashed', borderColor: c.primaryLight, gap: 6 },
    voucherLabel: { color: c.textMuted, fontSize: 11, fontWeight: '800', letterSpacing: 1.2 },
    voucherCode: { color: c.text, fontSize: 22, fontWeight: '900', letterSpacing: 2 },
    sheet: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: c.surface, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 22, gap: 12 },
    sheetTitle: { color: c.text, fontSize: 22, fontWeight: '800' },
  });
});
