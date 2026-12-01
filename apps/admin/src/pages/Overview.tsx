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
  { key: 'totalUsers', label: 'Total users', icon: 'users', tone: 'indigo' },
  { key: 'dailyActiveUsers', label: 'Daily active users', icon: 'activity', tone: 'sky' },
  { key: 'acceptedStepsToday', label: 'Accepted steps today', icon: 'steps', tone: 'coral' },
  { key: 'totalCoinsIssued', label: 'Coins issued', icon: 'coins', tone: 'amber' },
  { key: 'totalCoinsRedeemed', label: 'Coins redeemed', icon: 'rewards', tone: 'violet' },
  { key: 'pendingRedemptions', label: 'Pending redemptions', icon: 'inbox', tone: 'amber', attention: '/redemptions' },
  { key: 'reviewQueueCount', label: 'Review queue', icon: 'alert', tone: 'red', attention: '/review' },
];

const CHARTS: ReadonlyArray<{ key: keyof Omit<TrendPoint, 'date'>; title: string; color: string; wide?: boolean }> = [
  { key: 'acceptedSteps', title: 'Accepted steps', color: '#896cfe', wide: true },
  { key: 'dailyActiveUsers', title: 'Daily active users', color: '#0ea5e9' },
  { key: 'newUsers', title: 'New users', color: '#a38bff' },
  { key: 'coinsIssued', title: 'Coins issued', color: '#a3b81f' },
  { key: 'coinsRedeemed', title: 'Coins redeemed', color: '#f59e0b' },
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
  const trends = useApiData<{ days: TrendPoint[] }>(trendsPath);
  const reloadMetrics = metrics.reload;
  const reloadTrends = trends.reload;

  useEffect(() => {
    const id = setInterval(() => {
      reloadMetrics();
      reloadTrends();
    }, refreshMs);
    return () => clearInterval(id);
  }, [refreshMs, reloadMetrics, reloadTrends]);

  const days = useMemo(() => trends.data?.days ?? [], [trends.data]);
  const error = metrics.error ?? trends.error;

  const m = metrics.data;
  const coinsInCirculation = m ? m.totalCoinsIssued - m.totalCoinsRedeemed : 0;
  return (
    <section>
      <div className="hero">
        <h2>Overview</h2>
        <p>
          {greeting(new Date())}. Here is how the FitBro community is moving today. Metrics refresh automatically every
          minute.
        </p>
        {m ? (
          <div className="hero-stats">
            <div>
              <strong>{m.acceptedStepsToday.toLocaleString('en-US')}</strong>
              <span>Steps today</span>
            </div>
            <div>
              <strong>{m.dailyActiveUsers.toLocaleString('en-US')}</strong>
              <span>Active today</span>
            </div>
            <div>
              <strong>{coinsInCirculation.toLocaleString('en-US')}</strong>
              <span>Coins in circulation</span>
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
                <strong>{value.toLocaleString('en-US')}</strong>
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
