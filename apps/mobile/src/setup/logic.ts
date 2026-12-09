import { bmiCategory, computeBmi, type BmiCategory } from '@fitbro/shared';

/* ---------- Flow ---------- */
export type SetupStep =
  | 'language'
  | 'notice'
  | 'declined'
  | 'partner'
  | 'name'
  | 'dob'
  | 'sex'
  | 'height'
  | 'weight'
  | 'bmi'
  | 'location'
  | 'categories'
  | 'tiers'
  | 'steps'
  | 'walks'
  | 'screentime'
  | 'notifications'
  | 'limit'
  | 'ready';

/** Main path in order. `declined` is a side branch of `notice`. */
export const FLOW: readonly SetupStep[] = [
  'language', 'notice', 'partner',
  'name', 'dob', 'sex', 'height', 'weight', 'bmi', 'location',
  'categories', 'tiers',
  'steps', 'walks', 'screentime', 'notifications', 'limit',
  'ready',
];

export type SetupSection = 'Privacy' | 'About you' | 'Your club' | 'Connect' | 'Ready';
const SECTION: Record<SetupStep, SetupSection> = {
  language: 'Privacy', notice: 'Privacy', declined: 'Privacy', partner: 'Privacy',
  name: 'About you', dob: 'About you', sex: 'About you', height: 'About you', weight: 'About you', bmi: 'About you', location: 'About you',
  categories: 'Your club', tiers: 'Your club',
  steps: 'Connect', walks: 'Connect', screentime: 'Connect', notifications: 'Connect', limit: 'Connect',
  ready: 'Ready',
};
export const sectionOf = (s: SetupStep): SetupSection => SECTION[s];

/** 0..1 through the main path (the declined branch shows the notice's progress). */
export function progressOf(s: SetupStep): number {
  const i = FLOW.indexOf(s === 'declined' ? 'notice' : s);
  return Math.max(0, i) / (FLOW.length - 1);
}
export function nextStep(s: SetupStep): SetupStep {
  const i = FLOW.indexOf(s);
  return FLOW[Math.min(FLOW.length - 1, i + 1)]!;
}
export function prevStep(s: SetupStep): SetupStep | null {
  if (s === 'declined') return 'notice';
  const i = FLOW.indexOf(s);
  return i > 0 ? FLOW[i - 1]! : null;
}

/** Where to resume for a member who left setup part-way (server state decides). */
export function resumeStep(me: { hasRequiredConsent: boolean; hasDetails: boolean; hasCategories: boolean } | null): SetupStep {
  if (!me?.hasRequiredConsent) return 'language';
  if (!me.hasDetails) return 'name';
  if (!me.hasCategories) return 'categories';
  return 'tiers';
}

/* ---------- Units ---------- */
export type HeightUnit = 'cm' | 'ft';
export type WeightUnit = 'kg' | 'lb';
export const CM_PER_IN = 2.54;
export const KG_PER_LB = 0.45359237;

export const cmToIn = (cm: number) => Math.round(cm / CM_PER_IN);
export const inToCm = (inches: number) => Math.round(inches * CM_PER_IN * 10) / 10;
export const kgToLb = (kg: number) => Math.round(kg / KG_PER_LB);
export const lbToKg = (lb: number) => Math.round(lb * KG_PER_LB * 10) / 10;

export function formatHeight(cm: number, unit: HeightUnit): string {
  if (unit === 'cm') return `${Math.round(cm)} cm`;
  const total = cmToIn(cm);
  return `${Math.floor(total / 12)}′ ${total % 12}″`;
}
export function formatWeight(kg: number, unit: WeightUnit): string {
  return unit === 'kg' ? `${kg % 1 === 0 ? kg : kg.toFixed(1)} kg` : `${kgToLb(kg)} lb`;
}

/* ---------- BMI insight (Indian cut-offs) ---------- */
export const BMI_HEALTHY_MIN = 18.5;
export const BMI_HEALTHY_MAX = 22.9;
export const GAUGE_MIN = 15;
export const GAUGE_MAX = 35;

export function healthyWeightRange(heightCm: number): { min: number; max: number } {
  const m2 = (heightCm / 100) ** 2;
  return { min: Math.round(BMI_HEALTHY_MIN * m2 * 10) / 10, max: Math.round(BMI_HEALTHY_MAX * m2 * 10) / 10 };
}
/** Marker position on the gauge, clamped to 0..1. */
export const gaugePosition = (bmi: number) => Math.min(1, Math.max(0, (bmi - GAUGE_MIN) / (GAUGE_MAX - GAUGE_MIN)));

export function bmiInsight(heightCm: number, weightKg: number): { bmi: number; category: BmiCategory; message: string } {
  const bmi = computeBmi(heightCm, weightKg);
  const category = bmiCategory(bmi);
  const message = {
    underweight: 'A little under the healthy range. Steady movement and good sleep help build strength.',
    healthy: 'Right in the healthy range. Your daily habits will help you keep it there.',
    overweight: 'Just above the healthy range. Small daily walks add up faster than you think.',
    obese: 'Above the healthy range. Every step you log counts, and we’ll cheer each one.',
  }[category];
  return { bmi, category, message };
}

/* ---------- App limit preview ---------- */
/** Points a member would earn from screen time if they stay exactly at `limitMinutes`. */
export function limitPreview(limitMinutes: number): { screenPoints: number; bonus: number; total: number } {
  const screenPoints = Math.min(600, Math.max(0, 300 - limitMinutes) * 2);
  return { screenPoints, bonus: 150, total: screenPoints + 150 };
}
