export interface OnboardingPage {
  title: string;
  body: string;
  /** Ionicons glyph shown in the illustration. */
  icon: string;
  /** Short highlight chip floating over the illustration. */
  chip: string;
  /** Small caption above the title. */
  eyebrow: string;
}

/** Intro pages explaining step tracking, coin earning, and rewards (Requirement 2.1). */
export const ONBOARDING_PAGES: readonly OnboardingPage[] = [
  {
    eyebrow: 'Welcome to FitBro',
    title: 'Get rewarded for every step',
    body: 'Walk more, earn coins and treat yourself. FitBro turns your daily movement into real rewards.',
    icon: 'walk',
    chip: 'Move · Earn · Enjoy',
  },
  {
    eyebrow: 'Step 1',
    title: 'Track your steps',
    body: 'FitBro reads your daily steps from your phone’s health app, automatically in the background.',
    icon: 'footsteps',
    chip: '8,420 steps today',
  },
  {
    eyebrow: 'Step 2',
    title: 'Earn coins',
    body: 'Every step you walk turns into coins, up to a daily limit. Keep moving to keep earning.',
    icon: 'flash',
    chip: '+8 coins earned',
  },
  {
    eyebrow: 'Step 3',
    title: 'Redeem rewards',
    body: 'Spend your coins in the marketplace on rewards and vouchers.',
    icon: 'gift',
    chip: 'Coffee voucher unlocked',
  },
];
