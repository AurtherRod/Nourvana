import type { Language } from '@fitbro/shared';

export const LANGUAGES: ReadonlyArray<{ value: Language; label: string; native: string }> = [
  { value: 'en', label: 'English', native: 'English' },
  { value: 'hi', label: 'Hindi', native: 'हिन्दी' },
  { value: 'bn', label: 'Bengali', native: 'বাংলা' },
];

export interface ConsentCopy {
  noticeTitle: string;
  noticeIntro: string;
  dataItems: ReadonlyArray<{ data: string; purpose: string }>;
  rightsTitle: string;
  rights: string;
  requiredLabel: string;
  agree: string;
  noThanks: string;
  noThanksTitle: string;
  noThanksBody: string;
  partnerTitle: string;
  partnerBody: string;
  partnerLabel: string;
  continue: string;
  privacyLink: string;
}

/**
 * Consent text per language. Drafting guidance only: have an Indian data-protection lawyer
 * review the final wording before launch.
 */
export const CONSENT_COPY: Record<Language, ConsentCopy> = {
  en: {
    noticeTitle: 'Before you join',
    noticeIntro: 'Here is exactly what Nourvana Club collects and why. We only use it for the purposes listed.',
    dataItems: [
      { data: 'Name and date of birth', purpose: 'To set up your account' },
      { data: 'Sex, height and weight', purpose: 'To calculate your BMI (never used for your score or tier)' },
      { data: 'City and country', purpose: 'To show rewards available near you' },
      { data: 'Steps, sleep and screen time', purpose: 'To calculate your daily score and streak' },
      { data: 'Location during the day', purpose: 'Only to check your steps were really walked. Kept 30 days, never shared' },
      { data: 'Reward categories', purpose: 'To filter the Rewards Vault for you' },
    ],
    rightsTitle: 'Your rights',
    rights: 'You can see, download or delete your data, and withdraw consent at any time from Settings. For complaints, contact our grievance officer from Settings, Contact.',
    requiredLabel: 'I agree to Nourvana Club processing my data for the purposes above.',
    agree: 'Agree and continue',
    noThanks: 'No thanks',
    noThanksTitle: 'We need this to set up your account',
    noThanksBody: 'Nourvana Club cannot work without this consent. You can come back any time.',
    partnerTitle: 'Share with reward partners? (optional)',
    partnerBody: 'If you agree, when you claim a reward we pass a one-time redemption token to the partner so they can confirm it. Only your reward categories and tier are shared, never your health data. If you say no, you still get rewards as coupon codes or links.',
    partnerLabel: 'Share my reward categories and tier with partners when I claim',
    continue: 'Continue',
    privacyLink: 'Read the Privacy Policy',
  },
  hi: {
    noticeTitle: 'जुड़ने से पहले',
    noticeIntro: 'नूरवाना क्लब कौन सा डेटा लेता है और क्यों, यह नीचे दिया गया है। हम इसे केवल इन्हीं कामों के लिए उपयोग करते हैं।',
    dataItems: [
      { data: 'नाम और जन्म तिथि', purpose: 'आपका खाता बनाने के लिए' },
      { data: 'लिंग, ऊंचाई और वजन', purpose: 'आपका BMI निकालने के लिए (स्कोर या टियर में उपयोग नहीं)' },
      { data: 'शहर और देश', purpose: 'आपके पास उपलब्ध रिवॉर्ड दिखाने के लिए' },
      { data: 'कदम, नींद और स्क्रीन टाइम', purpose: 'आपका दैनिक स्कोर और स्ट्रीक निकालने के लिए' },
      { data: 'दिन भर की लोकेशन', purpose: 'सिर्फ़ यह जाँचने के लिए कि कदम सच में चले गए। 30 दिन रखी जाती है, कभी साझा नहीं होती' },
      { data: 'रिवॉर्ड श्रेणियाँ', purpose: 'रिवॉर्ड्स वॉल्ट को आपके लिए छांटने के लिए' },
    ],
    rightsTitle: 'आपके अधिकार',
    rights: 'आप कभी भी सेटिंग्स से अपना डेटा देख, डाउनलोड या हटा सकते हैं और सहमति वापस ले सकते हैं। शिकायत के लिए सेटिंग्स में संपर्क से शिकायत अधिकारी से बात करें।',
    requiredLabel: 'मैं ऊपर बताए गए कामों के लिए नूरवाना क्लब को अपना डेटा उपयोग करने की सहमति देता/देती हूँ।',
    agree: 'सहमत हूँ, आगे बढ़ें',
    noThanks: 'नहीं, धन्यवाद',
    noThanksTitle: 'खाता बनाने के लिए यह ज़रूरी है',
    noThanksBody: 'इस सहमति के बिना नूरवाना क्लब काम नहीं कर सकता। आप कभी भी वापस आ सकते हैं।',
    partnerTitle: 'रिवॉर्ड पार्टनर्स के साथ साझा करें? (वैकल्पिक)',
    partnerBody: 'सहमति देने पर, रिवॉर्ड क्लेम करते समय हम पार्टनर को एक बार उपयोग होने वाला टोकन भेजते हैं। केवल आपकी रिवॉर्ड श्रेणियाँ और टियर साझा होते हैं, स्वास्थ्य डेटा कभी नहीं। मना करने पर भी आपको कूपन कोड या लिंक मिलेंगे।',
    partnerLabel: 'क्लेम करते समय मेरी रिवॉर्ड श्रेणियाँ और टियर पार्टनर्स से साझा करें',
    continue: 'आगे बढ़ें',
    privacyLink: 'गोपनीयता नीति पढ़ें',
  },
  bn: {
    noticeTitle: 'যোগ দেওয়ার আগে',
    noticeIntro: 'নূরভানা ক্লাব কোন তথ্য নেয় এবং কেন, তা নিচে দেওয়া হলো। আমরা কেবল এই কাজগুলোর জন্যই তথ্য ব্যবহার করি।',
    dataItems: [
      { data: 'নাম ও জন্ম তারিখ', purpose: 'আপনার অ্যাকাউন্ট তৈরির জন্য' },
      { data: 'লিঙ্গ, উচ্চতা ও ওজন', purpose: 'আপনার BMI হিসাবের জন্য (স্কোর বা টিয়ারে ব্যবহার হয় না)' },
      { data: 'শহর ও দেশ', purpose: 'আপনার কাছাকাছি রিওয়ার্ড দেখানোর জন্য' },
      { data: 'পদক্ষেপ, ঘুম ও স্ক্রিন টাইম', purpose: 'আপনার দৈনিক স্কোর ও স্ট্রিক হিসাবের জন্য' },
      { data: 'দিনের লোকেশন', purpose: 'শুধু পদক্ষেপ সত্যিই হাঁটা হয়েছে কি না যাচাই করতে। ৩০ দিন রাখা হয়, কখনও শেয়ার হয় না' },
      { data: 'রিওয়ার্ড বিভাগ', purpose: 'রিওয়ার্ডস ভল্ট আপনার জন্য সাজাতে' },
    ],
    rightsTitle: 'আপনার অধিকার',
    rights: 'আপনি যেকোনো সময় সেটিংস থেকে আপনার তথ্য দেখতে, ডাউনলোড বা মুছে ফেলতে এবং সম্মতি প্রত্যাহার করতে পারেন। অভিযোগের জন্য সেটিংসে যোগাযোগ থেকে অভিযোগ কর্মকর্তার সাথে যোগাযোগ করুন।',
    requiredLabel: 'উপরের কাজগুলোর জন্য নূরভানা ক্লাবকে আমার তথ্য ব্যবহারের সম্মতি দিচ্ছি।',
    agree: 'সম্মত, এগিয়ে যান',
    noThanks: 'না, ধন্যবাদ',
    noThanksTitle: 'অ্যাকাউন্ট তৈরির জন্য এটি প্রয়োজন',
    noThanksBody: 'এই সম্মতি ছাড়া নূরভানা ক্লাব কাজ করতে পারে না। আপনি যেকোনো সময় ফিরে আসতে পারেন।',
    partnerTitle: 'রিওয়ার্ড পার্টনারদের সাথে শেয়ার করবেন? (ঐচ্ছিক)',
    partnerBody: 'সম্মতি দিলে, রিওয়ার্ড ক্লেম করার সময় আমরা পার্টনারকে একবার ব্যবহারযোগ্য একটি টোকেন পাঠাই। শুধু আপনার রিওয়ার্ড বিভাগ ও টিয়ার শেয়ার হয়, স্বাস্থ্য তথ্য কখনও নয়। না বললেও আপনি কুপন কোড বা লিংক পাবেন।',
    partnerLabel: 'ক্লেম করার সময় আমার রিওয়ার্ড বিভাগ ও টিয়ার পার্টনারদের সাথে শেয়ার করুন',
    continue: 'এগিয়ে যান',
    privacyLink: 'গোপনীয়তা নীতি পড়ুন',
  },
};

export const TIER_COPY = {
  nour: { tagline: 'Where every member begins', perks: ['Everyday rewards', 'Weekly insights', 'Streak multiplier'] },
  rise: { tagline: 'Earned at 1,000 points', perks: ['Better partner offers', 'Priority on new rewards'] },
  flow: { tagline: 'Earned at 5,000 points', perks: ['Premium partner rewards', 'Bigger discounts'] },
  nirvana: { tagline: 'Earned at 15,000 points', perks: ['Top-tier experiences', 'Invite friends to the club'] },
} as const;

export const CATEGORY_ICONS = {
  entertainment: 'film',
  food_beverage: 'cafe',
  e_commerce: 'bag-handle',
  travel: 'airplane',
} as const;

export const BMI_LABELS = {
  underweight: 'Underweight',
  healthy: 'Healthy',
  overweight: 'Overweight',
  obese: 'Obese',
} as const;
