import { describe, expect, it } from 'vitest';
import {
  FLOW, bmiInsight, formatHeight, formatWeight, gaugePosition, healthyWeightRange, inToCm, lbToKg, limitPreview,
  nextStep, prevStep, progressOf, resumeStep, sectionOf,
} from './logic';

describe('setup flow', () => {
  it('walks the main path in order and clamps at the ends', () => {
    expect(FLOW[0]).toBe('language');
    expect(nextStep('notice')).toBe('partner');
    expect(nextStep('ready')).toBe('ready');
    expect(prevStep('language')).toBeNull();
    expect(prevStep('declined')).toBe('notice');
    expect(progressOf('language')).toBe(0);
    expect(progressOf('ready')).toBe(1);
    expect(progressOf('declined')).toBe(progressOf('notice'));
    expect(sectionOf('height')).toBe('About you');
  });
  it('resumes from server state', () => {
    expect(resumeStep(null)).toBe('language');
    expect(resumeStep({ hasRequiredConsent: true, hasDetails: false, hasCategories: false })).toBe('name');
    expect(resumeStep({ hasRequiredConsent: true, hasDetails: true, hasCategories: false })).toBe('categories');
    expect(resumeStep({ hasRequiredConsent: true, hasDetails: true, hasCategories: true })).toBe('tiers');
  });
});

describe('units', () => {
  it('formats and converts height and weight', () => {
    expect(formatHeight(170, 'cm')).toBe('170 cm');
    expect(formatHeight(170, 'ft')).toBe('5′ 7″');
    expect(inToCm(67)).toBe(170.2);
    expect(formatWeight(62.5, 'kg')).toBe('62.5 kg');
    expect(formatWeight(70, 'lb')).toBe('154 lb');
    expect(lbToKg(154)).toBe(69.9);
  });
});

describe('BMI insight', () => {
  it('uses Indian cut-offs and gives a healthy range for the height', () => {
    expect(bmiInsight(170, 65)).toMatchObject({ bmi: 22.5, category: 'healthy' });
    expect(bmiInsight(170, 68).category).toBe('overweight');
    expect(healthyWeightRange(170)).toEqual({ min: 53.5, max: 66.2 });
    expect(gaugePosition(10)).toBe(0);
    expect(gaugePosition(25)).toBe(0.5);
    expect(gaugePosition(50)).toBe(1);
  });
  it('previews app-limit points', () => {
    expect(limitPreview(120)).toEqual({ screenPoints: 360, bonus: 150, total: 510 });
    expect(limitPreview(360).screenPoints).toBe(0);
  });
});
