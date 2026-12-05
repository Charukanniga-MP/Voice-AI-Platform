import { prisma } from '../db.js';
import { knowledgeService } from '../services/knowledge.js';

interface KairaKbEntry {
  id: string;
  title: string;
  category: string;
  section: string;
  question: string;
  answer: string;
  content: string;
  keywords: string;
}

const KAIRA_DOC_ID = 'kaira-technologies-kovilpatti-kb';

const KAIRA_FULL_DOC_TEXT = `KAIRA Technologies (Kaira Tech) - Kovilpatti Official Knowledge Base
Website: https://www.kairatechnologies.in
Address: 52b, Pudu Road, Kovilpatti, Thoothukudi, Tamilnadu, 628501
Phone: +91 6379430293 (6379430293)
Email: kairateamkvp@gmail.com

About Kaira Technologies:
Kaira Technologies is a leading Digital Marketing Agency and IT Services company in Kovilpatti, Thoothukudi district, Tamil Nadu, helping businesses grow online with result-driven strategies. Services cover Social Media Marketing, Website Development, Local SEO, Search Engine Optimization (Google SEO), Meta (Facebook & Instagram) Ads, Reels Making & Brand Videos, Creative Poster Designs, web application development, and IT consulting.
Proven results: 350+ Projects completed, 225+ Clients (including 150+ Happy Clients), 25+ Team members, and 22 Awards.

Services & Starting Prices:
1. Social Media Marketing: Starting from Rs. 8,000 (₹8,000/-). Facebook, Instagram, Twitter, and LinkedIn campaigns, content creation, hashtags, analytics, and ROI optimization. Engagement starts within weeks; strong brand growth in 2-3 months.
2. Website Development: Starting from Rs. 12,000 (₹12,000/-). Responsive, mobile-friendly, SEO-optimized corporate sites, eCommerce stores, landing pages, portfolios, blogs, WordPress, Shopify, and custom full-stack web apps with analytics, chat support, and payment gateway integration, plus ongoing support. Typical timeline: 3-8 weeks.
3. Local SEO: Starting from Rs. 5,000 (₹5,000/-). Google Business Profile & Google Maps optimization, local keyword targeting, citations, "near me" searches, and review/reputation management.
4. Search Engine Optimization (Google SEO): Starting from Rs. 5,000 (₹5,000/-). Ethical white-hat SEO including keyword research, content optimization, site speed/structure, link building, and analytics. Visible growth typically in 2-3 months (3-6 months depending on competition). Free SEO Audit (Local & Technical SEO) available.
5. Meta (Facebook & Instagram) Ads: Starting from Rs. 20,000 (₹20,000/-). Targeted Instagram and Facebook ad campaigns, visual storytelling, branded content, and corporate promo videos for instant paid campaign results and leads.
6. Reels Making & Brand Videos: Starting from Rs. 3,500 (₹3,500/-). Trending Instagram/Facebook reels, corporate/promotional videos, viral video editing, AI-generated promo videos, product demos, script-to-publish production.
7. Creative Poster Designs: Starting from Rs. 3,500 (₹3,500/-). Custom digital, YouTube thumbnails, advertising posters, event posters, political posters, campaign posters, movie posters, formative posters, infomercial posters, and fashion posters.

Industries Served:
Tourism (Tour portals & campaigns), Real Estate (Listing sites & branding), Health Care (Hospital websites), and E-Commerce (Online store apps).

Free Assessment & Audit:
We offer a 15-minute Free Assessment and a Free SEO Audit (Local SEO / Technical SEO) to help businesses grow brand awareness, leads, and revenue.

Careers at Kaira Technologies:
Open roles include Web Developer, Video Editor, Graphic Designer, Camera Operator, Social Media Marketing, Telecaller, Field Marketing, and CRM Executive (Fresher, 1-2 Years, 2-5 Years, and 5+ Years experience levels).
`;

const KAIRA_KB_ENTRIES: KairaKbEntry[] = [
  {
    id: 'kaira-kvp-company-overview',
    title: 'About Kaira Technologies Kovilpatti',
    category: 'company',
    section: 'Overview',
    question: 'What is Kaira Technologies and what does your company do?',
    answer: 'Kaira Technologies (Kaira Tech) is a leading digital marketing agency and top IT services company in Kovilpatti, Thoothukudi district, Tamil Nadu. We help startups and enterprises grow online through Social Media Marketing, Website Development, Local SEO, Google SEO, Meta Ads, Reels Making & Brand Videos, Creative Poster Designs, web application development, and IT consulting.',
    content: 'Kaira Technologies (Kaira Tech) is a leading Digital Marketing Agency and IT Services company based in Kovilpatti, Thoothukudi district, Tamil Nadu. Whether for a startup or an enterprise, Kaira Tech builds tailored digital marketing campaigns, responsive websites, SEO strategies, creative videos, and IT consulting solutions that drive leads, brand awareness, and revenue.',
    keywords: 'kaira technologies, kaira tech, kovilpatti, thoothukudi, digital marketing agency, it services, about company, who are you'
  },
  {
    id: 'kaira-kvp-location-contact',
    title: 'Kaira Technologies Kovilpatti Location, Phone & Email',
    category: 'company',
    section: 'Contact & Address',
    question: 'Where is Kaira Technologies located and how can I contact you?',
    answer: 'Kaira Technologies is located at 52b, Pudu Road, Kovilpatti, Thoothukudi, Tamil Nadu 628501. You can call us on +91 6379430293, email kairateamkvp@gmail.com, or visit https://www.kairatechnologies.in.',
    content: 'Office Address: 52b, Pudu Road, Kovilpatti, Thoothukudi, Tamilnadu, 628501. Phone Number: +91 6379430293 (6379430293). Email: kairateamkvp@gmail.com. Website: https://www.kairatechnologies.in. Reach out for business inquiries, collaborations, free SEO audits, or a 15-minute free assessment.',
    keywords: 'address, location, kovilpatti, pudu road, thoothukudi, 628501, phone, number, contact, email, kairateamkvp, website, reach, enga, mugavari, thodarbu, irukku'
  },
  {
    id: 'kaira-kvp-services-pricing-overview',
    title: 'Digital Marketing & IT Services and Starting Pricing',
    category: 'pricing',
    section: 'Services & Packages',
    question: 'What services does Kaira Technologies offer and what are the starting prices?',
    answer: 'Kaira Technologies offers 7 core digital services: Social Media Marketing (from ₹8,000), Website Development (from ₹12,000), Local SEO (from ₹5,000), Search Engine Optimization / Google SEO (from ₹5,000), Meta Facebook & Instagram Ads (from ₹20,000), Reels Making & Brand Videos (from ₹3,500), and Creative Poster Designs (from ₹3,500).',
    content: 'Smart Digital Solutions & Starting Prices at Kaira Technologies Kovilpatti: Social Media Marketing starting from ₹8,000/-; Website Development starting from ₹12,000/-; Local SEO starting from ₹5,000/-; Search Engine Optimization (SEO) starting from ₹5,000/-; Meta (Facebook & Instagram) Ads starting from ₹20,000/-; Reels Making & Brand Videos starting from ₹3,500/-; Creative Poster Designs starting from ₹3,500/-.',
    keywords: 'services, price, pricing, cost, rate, package, plans, charge, charges, starting from, how much, fees, quote, evlo, kattanam, selavu, vilai, enna'
  },
  {
    id: 'kaira-kvp-social-media-marketing',
    title: 'Social Media Marketing Services (SMM)',
    category: 'services',
    section: 'Social Media Marketing',
    question: 'Tell me about your Social Media Marketing service and platforms managed.',
    answer: 'Our Social Media Marketing service starts from ₹8,000 and covers Facebook, Instagram, Twitter, and LinkedIn. We handle content creation, trending hashtags, custom campaigns, and analytics tracking. Most campaigns show engagement within weeks and stronger brand growth over 2 to 3 months.',
    content: 'Social Media Marketing (Starting from ₹8,000/-): We manage Facebook, Instagram, Twitter, and LinkedIn with our 4-step process — Research, Strategy, Promotion, and Analysis. We design custom campaigns tailored to your audience and track reach, engagement, conversions, and ROI with transparent reporting.',
    keywords: 'social media marketing, smm, instagram, facebook, linkedin, twitter, followers, engagement, 8000'
  },
  {
    id: 'kaira-kvp-website-development',
    title: 'Website Development Services',
    category: 'services',
    section: 'Website Development',
    question: 'Do you build websites or web applications? What is the cost and timeline?',
    answer: 'Yes! Website Development at Kaira Technologies starts from ₹12,000. We build mobile-friendly, responsive, SEO-optimized corporate websites, landing pages, eCommerce stores, portfolios, blogs, WordPress/Shopify sites, and full-stack custom web apps with analytics and payment gateways. Typical delivery takes 3 to 8 weeks with ongoing maintenance support.',
    content: 'Website Development (Starting from ₹12,000/-): Custom UI/UX design, mobile-responsive layout, fast load times, SEO-friendly code, WordPress, Shopify, or full-stack custom development with analytics, chat, and payment gateway integration. Process: Planning, Development, Testing, and Launch (3-8 weeks depending on complexity) plus ongoing technical support.',
    keywords: 'website development, web design, web app, ecommerce website, wordpress, shopify, mobile friendly, 12000, how long, pannuvigala, evlo, eppo, naal'
  },
  {
    id: 'kaira-kvp-local-seo',
    title: 'Local SEO & Google Maps Optimization',
    category: 'services',
    section: 'Local SEO',
    question: 'How does your Local SEO service work and how much does it cost?',
    answer: 'Our Local SEO service starts from ₹5,000. We optimize your Google Business Profile, Google Maps ranking, local keywords, citations, "near me" mobile searches, and review/reputation management so nearby customers easily find and choose your business.',
    content: 'Local SEO (Starting from ₹5,000/-): Process covers Google Maps Optimization, Local Keyword Targeting, Review & Reputation management, and Tracking & Reporting. Ideal for attracting local storefront and nearby "near me" Google searches.',
    keywords: 'local seo, google maps, google business profile, near me, reviews, local ranking, 5000'
  },
  {
    id: 'kaira-kvp-google-seo',
    title: 'Search Engine Optimization (Google SEO)',
    category: 'services',
    section: 'Google SEO',
    question: 'Do you provide Google SEO services and how long does SEO take to show results?',
    answer: 'Yes! Google SEO starts from ₹5,000 and uses ethical white-hat SEO practices: keyword research, content optimization, site speed and structure improvements, link building, and analytics reporting. SEO usually shows visible growth in 2 to 3 months, or 3 to 6 months depending on competition.',
    content: 'Search Engine Optimization / Google SEO (Starting from ₹5,000/-): Process — Keyword Research, Content Optimization, Link Building, Analytics & Reporting. White-hat SEO compliant with Google guidelines. Visible growth typically in 2 to 3 months (3-6 months in competitive industries).',
    keywords: 'seo, search engine optimization, google seo, organic traffic, rankings, backlinks, white hat, keywords, 5000'
  },
  {
    id: 'kaira-kvp-meta-ads',
    title: 'Meta Ads (Facebook & Instagram Paid Campaigns)',
    category: 'services',
    section: 'Meta Ads',
    question: 'What is included in Meta Ads and how fast do paid campaigns work?',
    answer: 'Our Meta (Facebook & Instagram) Ads service starts from ₹20,000. We create high-converting visual storytelling ads, branded content, and trending campaign creatives that generate instant traffic, leads, and conversions compared to long-term SEO.',
    content: 'Meta (Facebook & Instagram) Ads (Starting from ₹20,000/-): Targeted Facebook and Instagram ad campaigns combining visual storytelling, product showcases, corporate promos, and performance optimization for immediate leads and sales.',
    keywords: 'meta ads, facebook ads, instagram ads, paid ads, paid campaigns, leads, 20000'
  },
  {
    id: 'kaira-kvp-reels-brand-videos',
    title: 'Reels Making, Brand Videos & Viral Video Editing',
    category: 'services',
    section: 'Video Production',
    question: 'Do you make Instagram Reels, promo videos, or corporate brand videos?',
    answer: 'Yes! Reels Making & Brand Videos start from ₹3,500. We create trending Instagram and Facebook reels, corporate intros, product demos, AI-generated promo videos, drone/4K brand edits, and viral video storytelling from concept planning and shooting through editing and publishing.',
    content: 'Reels Making & Brand Videos (Starting from ₹3,500/-): Concept Planning, Shooting, Editing, and Publishing. Includes trending Reels, corporate videos across Tamil Nadu, behind-the-scenes, product showcases, and AI-generated promotional videos with motion graphics and voiceover sync.',
    keywords: 'reels, reels making, brand video, corporate video, video editing, promo video, ai video, 3500'
  },
  {
    id: 'kaira-kvp-creative-posters',
    title: 'Creative Poster Design & YouTube Thumbnails',
    category: 'services',
    section: 'Graphic Design',
    question: 'What types of poster designs do you offer and what is the price?',
    answer: 'Our Creative Poster Design service starts from ₹3,500. We design YouTube thumbnails, advertising posters, event posters, political posters, campaign posters, movie posters, formative and infomercial posters, and fashion posters.',
    content: 'Creative Poster Designs (Starting from ₹3,500/-): Custom graphic design covering YouTube Thumbnails, Advertising Posters, Event Posters, Political Posters, Campaign Posters, Movie Posters, Formative Posters, Infomercial Posters, Fashion Posters, branding creatives, healthcare posters, and food brand creatives.',
    keywords: 'poster, posters, poster design, graphic design, thumbnail, youtube thumbnail, banner, branding, 3500'
  },
  {
    id: 'kaira-kvp-results-industries',
    title: 'Proven Results, Awards & Industries Served',
    category: 'general',
    section: 'Track Record & Industries',
    question: 'What industries do you serve and what are Kaira Technologies results?',
    answer: 'Kaira Technologies has delivered 350+ projects for 225+ clients with a team of 25+ specialists and 22 awards. We work with businesses of all sizes—from local startups to large enterprises—especially across Tourism, Real Estate, Health Care, and E-Commerce.',
    content: 'Proven Results & Achievements: 350+ Projects, 225+ Clients (150+ Happy Clients), 25+ Team members, and 22 Awards. Recognized as a top digital marketing agency in Kovilpatti and IT services provider in Thoothukudi district. Industries served: Tourism (tour portals & campaigns), Real Estate (listing sites & branding), Health Care (hospital websites), and E-Commerce (online store apps). We serve startups to enterprises.',
    keywords: 'projects, clients, awards, team, industries, tourism, real estate, health care, ecommerce, startup, enterprise, experience'
  },
  {
    id: 'kaira-kvp-free-audit-assessment',
    title: 'Free 15-Min Business Assessment & Free SEO Audit',
    category: 'faq',
    section: 'Consultation & Audit',
    question: 'Do you offer a free consultation or free SEO audit?',
    answer: 'Yes! Kaira Technologies offers a 15-minute Free Assessment to show how social media and digital marketing can increase your brand awareness and leads, plus a Free SEO Audit for Local SEO or Technical SEO on our website.',
    content: 'Free Assessment & Audit: In just 15 minutes, our team shows how digital marketing and social media strategies align marketing and sales to generate repeatable leads. We also offer a Free Website SEO Audit (Local SEO and Technical SEO) via kairatechnologies.in or by calling +91 6379430293.',
    keywords: 'free audit, seo audit, free assessment, consultation, 15 mins, demo, trial, enquiry, inquiry'
  },
  {
    id: 'kaira-kvp-careers',
    title: 'Careers & Job Openings at Kaira Technologies',
    category: 'general',
    section: 'Careers',
    question: 'Are there any job openings or careers at Kaira Technologies?',
    answer: 'Yes, Kaira Technologies hires for roles including Web Developer, Video Editor, Graphic Designer, Camera Operator, Social Media Marketing, Telecaller, Field Marketing, and CRM Executive across Fresher, 1-2 Years, 2-5 Years, and 5+ Years experience levels.',
    content: 'Careers at Kaira Technologies Kovilpatti: Current openings include Web Developer, Video Editor, Graphic Designer, Camera Operator, Social Media Marketing, Telecaller, Field Marketing, and CRM Executive. Experience levels accepted: Fresher, 1-2 Years, 2-5 Years, 5+ Years. Applicants can submit resumes on the Careers page at kairatechnologies.in/career.html.',
    keywords: 'career, careers, job, jobs, hiring, vacancy, openings, developer, designer, video editor, telecaller, resume, fresher, vela, velai'
  },
  {
    id: 'kaira-kvp-languages-support',
    title: 'Multilingual & Tanglish Voice Support',
    category: 'support',
    section: 'Languages Supported',
    question: 'Which languages or regional languages are supported by Kaira Technologies AI assistant?',
    answer: 'Kaira Technologies AI assistant supports English, Tanglish (Tamil + English), Tamil, Hindi, Telugu, Malayalam, Kannada, and 20+ regional and international languages for real-time voice conversations.',
    content: 'Our AI voice support system at Kaira Technologies Kovilpatti supports English, Tanglish, Tamil, Hindi, Telugu, Malayalam, Kannada, and other regional languages so local and global customers can communicate naturally.',
    keywords: 'language, languages, regional languages, supported, tamil, tanglish, hindi, telugu, malayalam, kannada, english, mozhi, tamil pesuma'
  }
];

async function run() {
  console.log('--- Inspecting existing Knowledge Base ---');
  const existingDocs = await prisma.knowledgeDocument.findMany({
    select: { id: true, title: true, fileName: true, entryCount: true }
  });
  const existingEntries = await prisma.knowledgeEntry.findMany({
    select: { id: true, title: true, documentId: true, category: true }
  });
  console.log(`Existing docs (${existingDocs.length}):`, existingDocs.map(d => `${d.id} [${d.title}]`));
  console.log(`Existing entries (${existingEntries.length}):`, existingEntries.map(e => `${e.id} [${e.title}]`));

  const deletedEntries = await prisma.knowledgeEntry.deleteMany({});
  console.log(`Cleared all old/dental KnowledgeEntry rows: ${deletedEntries.count}`);

  const deletedDocs = await prisma.knowledgeDocument.deleteMany({});
  console.log(`Cleared all old/dental KnowledgeDocument rows: ${deletedDocs.count}`);

  // Also clear any dental-specific Appointment / Doctor rows if present
  try {
    const pAny = prisma as any;
    if (pAny.appointment?.deleteMany) {
      const delAppt = await pAny.appointment.deleteMany({});
      console.log(`Cleared dental appointment rows: ${delAppt.count}`);
    }
    if (pAny.dentalService?.deleteMany) {
      await pAny.dentalService.deleteMany({});
    }
    if (pAny.dentist?.deleteMany) {
      await pAny.dentist.deleteMany({});
    }
  } catch { }

  // 3. Upsert KAIRA Technologies Kovilpatti Document
  await prisma.knowledgeDocument.upsert({
    where: { id: KAIRA_DOC_ID },
    update: {
      title: 'KAIRA Technologies Kovilpatti - Official Website Knowledge Base',
      fileName: 'kaira_technologies_kovilpatti.txt',
      fileType: 'txt',
      fileSize: Buffer.byteLength(KAIRA_FULL_DOC_TEXT, 'utf8'),
      status: 'indexed',
      extractedText: KAIRA_FULL_DOC_TEXT,
      entryCount: KAIRA_KB_ENTRIES.length,
      errorMessage: null
    },
    create: {
      id: KAIRA_DOC_ID,
      title: 'KAIRA Technologies Kovilpatti - Official Website Knowledge Base',
      fileName: 'kaira_technologies_kovilpatti.txt',
      fileType: 'txt',
      fileSize: Buffer.byteLength(KAIRA_FULL_DOC_TEXT, 'utf8'),
      status: 'indexed',
      extractedText: KAIRA_FULL_DOC_TEXT,
      entryCount: KAIRA_KB_ENTRIES.length
    }
  });

  // 4. Upsert all KAIRA Technologies Kovilpatti structured entries
  for (const item of KAIRA_KB_ENTRIES) {
    await prisma.knowledgeEntry.upsert({
      where: { id: item.id },
      update: {
        documentId: KAIRA_DOC_ID,
        title: item.title,
        category: item.category,
        section: item.section,
        question: item.question,
        answer: item.answer,
        content: item.content,
        keywords: item.keywords
      },
      create: {
        id: item.id,
        documentId: KAIRA_DOC_ID,
        title: item.title,
        category: item.category,
        section: item.section,
        question: item.question,
        answer: item.answer,
        content: item.content,
        keywords: item.keywords
      }
    });
  }

  // Force refresh in-memory RAG cache
  knowledgeService.invalidateCache();

  const finalDocs = await prisma.knowledgeDocument.findMany({ select: { id: true, title: true, entryCount: true } });
  const finalEntries = await prisma.knowledgeEntry.findMany({ select: { id: true, title: true, category: true } });
  console.log(`Final KB docs (${finalDocs.length}):`, finalDocs);
  console.log(`Final KB entries (${finalEntries.length}):`, finalEntries.map(e => `${e.id}: ${e.title}`));

  await prisma.$disconnect();
}

run().catch(async (err) => {
  console.error('Error updating KB:', err);
  await prisma.$disconnect();
  process.exit(1);
});
