import { REWARD_CATEGORY_LABELS, TIERS, TIER_LABELS, type ClubStats, type RewardCategory } from '@fitbro/shared';
import { useEffect, useMemo, type ReactNode } from 'react';
import { Link, useInRouterContext } from 'react-router-dom';
import { Icon, type IconName } from '../components/Icon.js';
import { TrendChart } from '../components/TrendChart.js';
import { toQuery, useApiData } from '../components/useApiData.js';

export const OVERVIEW_REFRESH_MS = 60_000;
const TREND_DAYS = 90;

interface OverviewMetrics {
  totalUsers: number;
  dailyActiveUsers: number;
  acceptedStepsToday: number;
  totalCoinsIssued: number;
  totalCoinsRedeemed: number;
  pendingRedemptions: number;
  reviewQueueCount: number;
}
interface TrendPoint {
  date: string;
  newUsers: number;
  dailyActiveUsers: number;
  acceptedSteps: number;
  coinsIssued: number;
  coinsRedeemed: number;
}

interface CardDef {
  key: keyof OverviewMetrics;
  label: string;
  icon: IconName;
  tone: string;
  /** Route to open when the value needs attention (non-zero). */
  attention?: string;
}

const CARDS: readonly CardDef[] = [
  { key: 'totalUsers', label: 'Total members', icon: 'users', tone: 'indigo' },
  { key: 'dailyActiveUsers', label: 'Daily active users', icon: 'activity', tone: 'sky' },
  { key: 'acceptedStepsToday', label: 'Accepted steps today', icon: 'steps', tone: 'coral' },
  { key: 'totalCoinsIssued', label: 'Points issued', icon: 'coins', tone: 'amber' },
  { key: 'totalCoinsRedeemed', label: 'Points spent', icon: 'rewards', tone: 'violet' },
  { key: 'pendingRedemptions', label: 'Pending claims', icon: 'inbox', tone: 'amber', attention: '/redemptions' },
  { key: 'reviewQueueCount', label: 'Review queue', icon: 'alert', tone: 'red', attention: '/review' },
];

const CHARTS: ReadonlyArray<{ key: keyof Omit<TrendPoint, 'date'>; title: string; color: string; wide?: boolean }> = [
  { key: 'acceptedSteps', title: 'Accepted steps', color: '#3f7d63', wide: true },
  { key: 'dailyActiveUsers', title: 'Daily active members', color: '#4e6aa8' },
  { key: 'newUsers', title: 'New members', color: '#81b29a' },
  { key: 'coinsIssued', title: 'Points issued', color: '#d9a24e' },
  { key: 'coinsRedeemed', title: 'Points spent', color: '#e07a5f' },
];

function greeting(now: Date): string {
  const h = now.getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

function AttentionLink({ to, children }: { to: string; children: ReactNode }) {
  return useInRouterContext() ? <Link to={to}>{children}</Link> : <span>{children}</span>;
}

/** Inclusive UTC range of the last 90 days ending today. */
export function trendRange(now: Date = new Date()): { from: string; to: string } {
  const to = now.toISOString().slice(0, 10);
  const from = new Date(Date.parse(`${to}T00:00:00Z`) - (TREND_DAYS - 1) * 86_400_000).toISOString().slice(0, 10);
  return { from, to };
}

export function Overview({ refreshMs = OVERVIEW_REFRESH_MS }: { refreshMs?: number }) {
  const range = trendRange();
  const trendsPath = `/overview/trends?${toQuery(range)}`;
  const metrics = useApiData<OverviewMetrics>('/overview');
  const club = useApiData<ClubStats>('/club/stats');
  const trends = useApiData<{ days: TrendPoint[] }>(trendsPath);
  const reloadMetrics = metrics.reload;
  const reloadTrends = trends.reload;
  const reloadClub = club.reload;

  useEffect(() => {
    const id = setInterval(() => {
      reloadMetrics();
      reloadTrends();
      reloadClub();
    }, refreshMs);
    return () => clearInterval(id);
  }, [refreshMs, reloadMetrics, reloadTrends, reloadClub]);

  const days = useMemo(() => trends.data?.days ?? [], [trends.data]);
  const error = metrics.error ?? trends.error;

  const m = metrics.data;
  const coinsInCirculation = m ? m.totalCoinsIssued - m.totalCoinsRedeemed : 0;
  return (
    <section>
      <div className="hero">
        <h2>Overview</h2>
        <p>
          {greeting(new Date())}. Here is how the Nourvana Club community is moving today. Metrics refresh automatically every
          minute.
        </p>
        {m ? (
          <div className="hero-stats">
            <div>
              <strong>{m.acceptedStepsToday.toLocaleString('en-IN')}</strong>
              <span>Steps today</span>
            </div>
            <div>
              <strong>{m.dailyActiveUsers.toLocaleString('en-IN')}</strong>
              <span>Active today</span>
            </div>
            <div>
              <strong>{coinsInCirculation.toLocaleString('en-IN')}</strong>
              <span>Points in circulation</span>
            </div>
          </div>
        ) : null}
      </div>
      {error ? <p role="alert">{error}</p> : null}
      {m ? (
        <div aria-label="Metrics" className="kpis">
          {CARDS.map((card) => {
            const value = m[card.key];
            const needsAttention = card.attention !== undefined && value > 0;
            return (
              <div key={card.key} data-testid={`metric-${card.key}`} className={`kpi${needsAttention ? ' attention' : ''}`}>
                <div className="kpi-top">
                  <div>{card.label}</div>
                  <div className={`kpi-icon tone-${card.tone}`}>
                    <Icon name={card.icon} />
                  </div>
                </div>
                <strong>{value.toLocaleString('en-IN')}</strong>
                {needsAttention ? (
                  <AttentionLink to={card.attention!}>Needs attention →</AttentionLink>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : metrics.loading ? (
        <p className="loading">Loading…</p>
      ) : null}
      {club.data?.tiers ? <ClubPanel stats={club.data} /> : null}
      <h3>Last {TREND_DAYS} days</h3>
      <div className="charts">
        {CHARTS.map((c) => (
          <TrendChart
            key={c.key}
            title={c.title}
            color={c.color}
            wide={c.wide}
            values={days.map((d) => d[c.key])}
            labels={days.map((d) => d.date)}
          />
        ))}
      </div>
    </section>
  );
}

const TIER_TONES = { nour: 'green', rise: 'amber', flow: 'sky', nirvana: 'coral' } as const;

/** Club health: tier distribution, waitlist, consent and logging. */
function ClubPanel({ stats }: { stats: ClubStats }) {
  const members = TIERS.reduce((a, t) => a + (stats.tiers[t] ?? 0), 0);
  const pct = (n: number) => (members > 0 ? Math.round((n / members) * 100) : 0);
  return (
    <section aria-label="Club">
      <h3>Club</h3>
      <div className="kpis">
        <div className={`kpi${stats.waitlistPending > 0 ? ' attention' : ''}`} data-testid="club-waitlist">
          <div className="kpi-top">
            <div>Waitlist pending</div>
            <div className="kpi-icon tone-amber">
              <Icon name="waitlist" />
            </div>
          </div>
          <strong>{stats.waitlistPending.toLocaleString('en-IN')}</strong>
          {stats.waitlistPending > 0 ? <AttentionLink to="/waitlist">Approve a batch →</AttentionLink> : null}
        </div>
        <div className="kpi">
          <div className="kpi-top">
            <div>Logged today</div>
            <div className="kpi-icon tone-sky">
              <Icon name="activity" />
            </div>
          </div>
          <strong>{stats.loggedToday.toLocaleString('en-IN')}</strong>
        </div>
        <div className="kpi">
          <div className="kpi-top">
            <div>Setup complete</div>
            <div className="kpi-icon tone-indigo">
              <Icon name="leaf" />
            </div>
          </div>
          <strong>{stats.setupComplete.toLocaleString('en-IN')}</strong>
        </div>
        <div className="kpi">
          <div className="kpi-top">
            <div>Partner sharing on</div>
            <div className="kpi-icon tone-violet">
              <Icon name="shield" />
            </div>
          </div>
          <strong>{stats.partnerSharingOptIn.toLocaleString('en-IN')}</strong>
        </div>
      </div>
      <div className="club-grid">
        <div className="club-card">
          <h4>Members by tier</h4>
          {TIERS.map((t) => (
            <div key={t} className="bar-row">
              <span className="bar-label">{TIER_LABELS[t]}</span>
              <div className="bar-track">
                <div className={`bar-fill tone-bg-${TIER_TONES[t]}`} style={{ width: `${pct(stats.tiers[t] ?? 0)}%` }} />
              </div>
              <span className="bar-value">{(stats.tiers[t] ?? 0).toLocaleString('en-IN')}</span>
            </div>
          ))}
        </div>
        <div className="club-card">
          <h4>Reward categories chosen</h4>
          {(Object.keys(REWARD_CATEGORY_LABELS) as RewardCategory[]).map((c) => (
            <div key={c} className="bar-row">
              <span className="bar-label">{REWARD_CATEGORY_LABELS[c]}</span>
              <div className="bar-track">
                <div className="bar-fill tone-bg-green" style={{ width: `${pct(stats.categories[c] ?? 0)}%` }} />
              </div>
              <span className="bar-value">{(stats.categories[c] ?? 0).toLocaleString('en-IN')}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
