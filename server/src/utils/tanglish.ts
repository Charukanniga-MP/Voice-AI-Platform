/**
 * Shared Tanglish (Tamil + English code-mixed) language utilities.
 * Extracted into a leaf module to avoid circular imports between translation, knowledge, and conversation services.
 */

export function normalizeLangCode(code?: string): string {
  const lower = (code || 'en').toLowerCase().trim();
  if (lower === 'tanglish' || lower === 'ta-en' || lower === 'en-ta') return 'tanglish';
  return lower.slice(0, 2) || 'en';
}

const UNAMBIGUOUS_TAMIL_WORDS =
  /\b(vanakkam|vanakam|sollunga|solunga|eppadi|epdi|epadi|evlo|evvalavu|ungaloda|ungalukku|ungaluku|engaluku|engalukku|irukku|iruku|irukka|iruka|irukinga|irukkeenga|irukum|pannunga|pannuvigala|pannuveengala|pannuvangala|pannalam|panlam|pannirukinga|panringa|panranga|kidaikuma|kedaikuma|tharuvingala|kudukuringala|theriyuma|theriyathu|theriyadhu|pesalama|pesanum|pesunga|venum|vendum|vendaam|vendam|konjam|nandri|nanri|kandippa|nichayama|mudiyum|mudiyuma|mudiyathu|mudiyadhu|niruthunga|mugavari|kattanam|kovilpatti\s+la)\b/i;

const TAMIL_SUPPORT_WORDS =
  /\b(unga|engal|namma|nama|enaku|enakku|namakku|namaku|enga|enge|enna|ethuku|edhuku|eppo|eppothu|yaaru|aagum|agum|panna|pathi|paththi|illa|illai|aama|ama|romba|nalla|seri|sari|parunga|paarunga|vandhu|vanthu|irunga|vaanga|vanga|ponga|athu|adhu|ithu|idhu|ippo|naanga|neenga|avanga|la|da|di)\b/gi;

export function isTanglishText(text: string): boolean {
  const lower = (text || '').toLowerCase().replace(/[.,!?'"():;]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!lower) return false;
  if (UNAMBIGUOUS_TAMIL_WORDS.test(lower)) return true;
  const matches = lower.match(TAMIL_SUPPORT_WORDS) || [];
  return matches.length >= 2;
}

export function expandTanglishForSearch(query: string): string {
  const lower = (query || '').toLowerCase();
  const extras: string[] = [];
  if (/\b(evlo|evvalavu|kattanam|selavu|vilai|rate|amount)\b/i.test(lower)) extras.push('pricing price cost rate starting from');
  if (/\b(enga|enge|mugavari|oor|kovilpatti)\b/i.test(lower)) extras.push('location address kovilpatti pudu road');
  if (/\b(enna|irukku|iruku|irukka|pannuvigala|pannuveengala|tharuvingala|seivingala|services?)\b/i.test(lower)) extras.push('services offered available');
  if (/\b(thodarbu|pesanum|pesalama|number|phone|call)\b/i.test(lower)) extras.push('contact phone email number');
  if (/\b(vela|velai|job|work|opening)\b/i.test(lower)) extras.push('careers job openings hiring');
  if (/\b(free|ilavasam|audit|check)\b/i.test(lower)) extras.push('free seo audit 15 mins assessment');
  if (/\b(ethana|experience|project|client|award)\b/i.test(lower)) extras.push('results achievements projects clients awards industries');
  if (/\b(nal|naal|time|duration|eppo|mudiyum)\b/i.test(lower)) extras.push('timeline weeks months how long');
  if (extras.length === 0) return query;
  return `${query} ${extras.join(' ')}`;
}

const TANGLISH_KB_BY_ID: Record<string, string> = {
  'kaira-kvp-company-overview':
    'Kaira Technologies Kovilpatti la irukkura leading digital marketing agency and IT services company. Naanga Social Media Marketing, Website Development, Local SEO, Google SEO, Meta Ads, Reels Making and Posters ellame startups matrum enterprises-ku panni tharom.',
  'kaira-kvp-location-contact':
    'Kaira Technologies office 52b, Pudu Road, Kovilpatti, Thoothukudi, Tamil Nadu 628501 la irukku. Contact panna +91 6379430293 ku call pannalam illana kairateamkvp@gmail.com ku mail anuppalam.',
  'kaira-kvp-services-pricing-overview':
    'Kaira Technologies la Social Media Marketing ₹8,000 la irunthu, Website Development ₹12,000, Local SEO matrum Google SEO ₹5,000, Meta Ads ₹20,000, Reels & Brand Videos ₹3,500, Creative Posters ₹3,500 la irunthu start aguthu.',
  'kaira-kvp-social-media-marketing':
    'Social Media Marketing service ₹8,000 la irunthu start aguthu. Facebook, Instagram, Twitter, LinkedIn handle panni custom campaigns run pannuvom; weeks laye engagement theriyum, 2 to 3 months la nalla growth kidaikkum.',
  'kaira-kvp-website-development':
    'Website Development ₹12,000 la irunthu start aguthu. Mobile-friendly business websites, eCommerce, WordPress, Shopify matrum custom web apps build panni tharom; delivery 3 to 8 weeks agum.',
  'kaira-kvp-local-seo':
    'Local SEO service ₹5,000 la irunthu start aguthu. Google Maps matrum Google Business Profile optimize panni nearby customers unga business ah easy ah kandupidikka help pannuvom.',
  'kaira-kvp-google-seo':
    'Google SEO service ₹5,000 la irunthu start aguthu. White-hat SEO, keyword research matrum content optimization moolama Google ranking increase pannuvom; normal ah 2 to 3 months la results theriya aarambikkum.',
  'kaira-kvp-meta-ads':
    'Meta (Facebook & Instagram) Ads ₹20,000 la irunthu start aguthu. Targeted ads matrum creative promo videos moolama udane leads matrum sales kidaikkum.',
  'kaira-kvp-reels-brand-videos':
    'Reels Making & Brand Videos ₹3,500 la irunthu start aguthu. Trending Instagram reels, corporate brand videos, AI promo videos ellam script la irunthu editing varaikkum panni tharom.',
  'kaira-kvp-creative-posters':
    'Creative Poster Designs ₹3,500 la irunthu start aguthu. YouTube thumbnails, advertising posters, event, movie, fashion matrum business branding posters design panni tharom.',
  'kaira-kvp-results-industries':
    'Kaira Technologies 350+ projects, 225+ clients, 25+ team members matrum 22 awards win pannirukom. Tourism, Real Estate, Health Care matrum E-Commerce industries-ku services kodukkirom.',
  'kaira-kvp-free-audit-assessment':
    'Aama! Naanga 15-minute Free Assessment matrum Free Website SEO Audit (Local & Technical SEO) kodukkirom. Book panna +91 6379430293 ku call pannalam.',
  'kaira-kvp-careers':
    'Kaira Technologies la Web Developer, Video Editor, Graphic Designer, Camera Operator, Social Media Marketing, Telecaller, Field Marketing matrum CRM Executive roles open ah irukku. kairatechnologies.in/career.html la apply pannalam.',
  'kaira-kvp-languages-support':
    'Kaira Technologies Kovilpatti AI assistant English, Tanglish, Tamil, Hindi, Telugu, Malayalam, Kannada matrum 20+ regional & international languages la pesum.'
};

export function toTanglishFallback(englishText: string, sourceEntryId?: string): string {
  if (sourceEntryId && TANGLISH_KB_BY_ID[sourceEntryId]) {
    return TANGLISH_KB_BY_ID[sourceEntryId];
  }
  const clean = (englishText || '').trim();
  if (!clean) {
    return 'Vanakkam! Kaira Technologies Kovilpatti pathi enna details venum nu sollunga, naan udane help panren.';
  }
  return `Idho details: ${clean} Innum details venumna +91 6379430293 ku call pannalam illana kelunga, help panren.`;
}
