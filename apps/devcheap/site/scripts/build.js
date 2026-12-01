import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';
import { sanitizeDealValue } from '../js/sanitize-deal-value.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.join(__dirname, '..');
const DEALS_PATH = path.join(ROOT_DIR, 'data', 'deals.jsonl');
const FAQ_PATH = path.join(ROOT_DIR, 'data', 'deal-faqs.json');
const INDEX_PATH = path.join(ROOT_DIR, 'index.html');
const TEMPLATE_PATH = path.join(ROOT_DIR, 'templates', 'deal-detail.html');
const DEALS_DIR = path.join(ROOT_DIR, 'deals');

const AFFILIATE_DISCLOSURE_URL = '/disclosure/';

function renderAffiliateDisclosure() {
  return `<p class="footer-disclosure">Some links on this page are affiliate links. DevCheap may earn a commission if you sign up through them, at no extra cost to you. <a href="${AFFILIATE_DISCLOSURE_URL}">Read our full disclosure</a>.</p>`;
}

let dealFaqCache = null;
async function loadDealFaqs() {
  if (dealFaqCache) return dealFaqCache;
  try {
    const raw = await fs.readFile(FAQ_PATH, 'utf-8');
    dealFaqCache = JSON.parse(raw);
    return dealFaqCache;
  } catch {
    dealFaqCache = {};
    return dealFaqCache;
  }
}

function getDealOfferPrice(deal) {
  const dealStr = deal.deal || '';
  if (deal.pricing === 'free' || deal.pricing === 'trial') {
    return { price: '0', priceCurrency: 'USD' };
  }
  const usdMatch = dealStr.match(/\$(\d+(?:\.\d{1,2})?)/);
  if (usdMatch) return { price: usdMatch[1], priceCurrency: 'USD' };
  const eurMatch = dealStr.match(/[€€](\d+(?:\.\d{1,2})?)/);
  if (eurMatch) return { price: eurMatch[1], priceCurrency: 'EUR' };
  return { price: '0', priceCurrency: 'USD' };
}

function isNoCodeRequired(deal) {
  return (deal.code || '').toLowerCase().includes('no code');
}

function generateFallbackFaqs(deal) {
  const faqs = [];
  const pricing = (deal.pricing || '').toLowerCase();
  const dealDesc = (deal.deal || '');
  const isFree = pricing === 'free';
  const isLifetime = pricing === 'lifetime';
  const isTrial = pricing === 'trial';
  const hasExpiry = !!deal.expires;
  const noCodeRequired = isNoCodeRequired(deal);
  const needsCoupon = deal.code && !noCodeRequired && !deal.code.toLowerCase().includes('automatic') && !deal.code.toLowerCase().includes('link');
  const needsStartup = deal.tags && deal.tags.toLowerCase().includes('startup-only');
  const needsCC = deal.tags && deal.tags.toLowerCase().includes('cc-required');

  if (isFree) {
    faqs.push({
      q: `Is ${deal.name} really free?`,
      a: `Yes, ${deal.name} offers a free tier. ${dealDesc}${deal.desc ? ' ' + deal.desc : ''}${hasExpiry ? ` This offer is valid until ${deal.expires}.` : ''} Check the official website for the most current terms and availability in your region.`
    });
  } else if (isLifetime) {
    faqs.push({
      q: `Is the ${deal.name} lifetime deal a one-time payment?`,
      a: `Yes, this is a one-time payment of ${dealDesc.replace(/^.*?(\$[\d.]+).*$/, '$1')}. There are no recurring subscription fees. ${deal.why || ''}${hasExpiry ? ` This lifetime offer expires ${deal.expires}.` : ''}`
    });
  } else if (isTrial) {
    faqs.push({
      q: `What does the ${deal.name} free trial include?`,
      a: `${dealDesc}${deal.desc ? ' ' + deal.desc : ''} After the trial ends, you'll need to upgrade to a paid plan to continue using the service.`
    });
  } else {
    faqs.push({
      q: `What is the ${deal.name} deal?`,
      a: `${dealDesc} ${deal.why || ''}${hasExpiry ? ` This offer expires ${deal.expires}.` : ''}`
    });
  }

  if (needsCoupon) {
    faqs.push({
      q: `How do I use the ${deal.name} coupon code?`,
      a: `Visit the ${deal.name} website, create an account (or sign in), and enter the code ${deal.code} at checkout or in the billing/promotions section. Make sure to apply the code before completing your purchase.`
    });
  } else if (needsStartup) {
    faqs.push({
      q: `Does my startup qualify for this ${deal.name} deal?`,
      a: `This deal requires startup status. Apply through ${deal.name}'s startup program page to check eligibility. Many programs accept companies without VC backing — requirements vary by provider. Most require a company website, business email, and proof of being an early-stage company.`
    });
  } else {
    faqs.push({
      q: `How do I get started with ${deal.name}?`,
      a: `Visit the ${deal.name} website and sign up.${deal.code && deal.code.toLowerCase().includes('automatic') ? ' The discount is applied automatically via the link.' : ''}${noCodeRequired ? ' No promo code is required.' : ''}${!needsCC ? ' No credit card is required to start.' : ''}`
    });
  }

  if (needsCC) {
    faqs.push({
      q: `Does ${deal.name} require a credit card?`,
      a: `Yes, ${deal.name} requires a credit card to sign up. You won't be charged as long as you stay within the free tier limits. Set up budget alerts or spending limits to avoid surprise charges.`
    });
  }

  if (isLifetime && !needsCC) {
    faqs.push({
      q: `Is the ${deal.name} lifetime deal worth it?`,
      a: `A one-time payment of ${dealDesc.replace(/^.*?(\$[\d.]+).*$/, '$1')} breaks even against typical monthly subscriptions ($10-30/month) in just a few months. If you need the tool for more than 3-6 months, the lifetime deal provides significant long-term savings.`
    });
  }

  if (isFree && hasExpiry) {
    faqs.push({
      q: `What happens after the ${deal.name} offer expires?`,
      a: `After the offer expires on ${deal.expires}, the standard pricing applies. Check the ${deal.name} website for current pricing tiers and consider upgrading before the expiration date to ensure uninterrupted service.`
    });
  }

  return faqs.slice(0, 4);
}

function generateDealFaqHtml(deal, dealFaqData) {
  const faqs = dealFaqData[deal.id] || generateFallbackFaqs(deal);
  const faqHtml = faqs.map((faq, i) => `
    <div class="faq-item">
      <button class="faq-question" aria-expanded="${i === 0 ? 'true' : 'false'}">${escapeHtml(faq.q)}</button>
      <div class="faq-answer" aria-hidden="${i === 0 ? 'false' : 'true'}">${escapeHtml(faq.a)}</div>
    </div>`).join('\n');
  return faqHtml;
}

function generateDealFaqJsonld(deal, dealFaqData) {
  const faqs = dealFaqData[deal.id] || generateFallbackFaqs(deal);
  if (!faqs || faqs.length === 0) return '';
  const faqJson = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    "mainEntity": faqs.map(f => ({
      "@type": "Question",
      "name": f.q,
      "acceptedAnswer": { "@type": "Answer", "text": f.a }
    }))
  };
  return `<script type="application/ld+json">\n${JSON.stringify(faqJson, null, 2)}\n</script>`;
}

// 🚀 OPTIMIZATION 1: Fetch global file modification date ONCE
function getFileLastMod(filePath) {
  try {
    const raw = execSync(
      `git log -1 --format="%ad" --date=short -- "${filePath}"`,
      { encoding: 'utf-8', cwd: ROOT_DIR, stdio: ['pipe', 'pipe', 'pipe'] }
    );
    if (raw.trim()) return raw.trim();
  } catch {
    // fall through
  }
  return new Date().toISOString().split('T')[0];
}

function escapeHtml(str) {
  if (!str) return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function buildTrackedUrl(deal) {
  const UTM_SOURCE = 'devcheap.click';
  const UTM_MEDIUM = 'website';
  const UTM_CAMPAIGN = 'deal_click';
  let targetUrl = deal.url;
  if (deal.has_affiliate && deal.affiliate_url) {
    targetUrl = deal.affiliate_url;
  }
  try {
    const url = new URL(targetUrl);
    url.searchParams.set('utm_source', UTM_SOURCE);
    url.searchParams.set('utm_medium', UTM_MEDIUM);
    url.searchParams.set('utm_campaign', UTM_CAMPAIGN);
    url.searchParams.set('utm_content', deal.tracking_id || deal.id);
    return url.toString();
  } catch (e) {
    return targetUrl;
  }
}

function renderDealCard(deal, isNested = false) {
  const prefix = isNested ? '../../' : '';
  const folderPrefix = isNested ? '../' : 'deals/';
  const trackedUrl = buildTrackedUrl(deal);
  const isPromoAutomatic = deal.code.toLowerCase().includes('automatic') || deal.code.toLowerCase().includes('link') || isNoCodeRequired(deal);

  let tagsHTML = '';
  if (deal.tags) {
    tagsHTML = deal.tags.split(',').map(tag =>
      `<span class="deal-card-tag">${escapeHtml(tag.trim())}</span>`
    ).join('');
  }

  const couponBtn = isPromoAutomatic
    ? `<button class="deal-card-btn deal-card-btn-code" style="opacity:0.5;cursor:default" disabled><svg class="icon icon-chat" width="14" height="14"><use href="/images/icons.svg#icon-chat"/></svg> ${escapeHtml(deal.code)}</button>`
    : `<button class="deal-card-btn deal-card-btn-code" data-deal-id="${deal.id}"><svg class="icon icon-copy" width="14" height="14"><use href="/images/icons.svg#icon-copy"/></svg> Copy Code</button>`;

  const expiresHTML = deal.expires ? `<span class="deal-card-expires">Expires ${escapeHtml(deal.expires)}</span>` : '';
  const whyHTML = deal.why ? `<p class="deal-card-why">${escapeHtml(deal.why)}</p>` : '';
  
  const isRecommended = deal.tags && deal.tags.toLowerCase().includes('recommended');
  const recommendedBadge = isRecommended ? `<span class="deal-card-badge-recommended"><svg class="icon icon-star" width="12" height="12"><use href="/images/icons.svg#icon-star"/></svg> Recommended</span>` : '';
  
  const isSpotlight = deal.tags && deal.tags.toLowerCase().includes('spotlight');
  const spotlightBadge = isSpotlight ? `<span class="deal-card-badge-spotlight"><svg class="icon icon-spotlight" width="12" height="12"><use href="/images/icons.svg#icon-spotlight"/></svg> Spotlight</span>` : '';

  const programLabel = deal.requiresProgram === 'startup' ? 'Requires startup status' : deal.requiresProgram === 'student' ? 'Requires student status' : deal.requiresProgram === 'accelerator' ? 'Requires accelerator status' : '';
  const programHTML = programLabel ? `<span class="deal-card-tag-program deal-card-tag-program-${escapeHtml(String(deal.requiresProgram))}">${programLabel}</span>` : '';

  return `
      <div class="deal-card">
        <div class="deal-card-header">
          <h3 class="deal-card-title"><a href="${folderPrefix}${deal.id}/" style="color:inherit; text-decoration:none; hover:text-decoration:underline;">${escapeHtml(deal.name)}</a></h3>
          <span class="deal-card-cat">${escapeHtml(deal.category)}</span>
        </div>
        <div class="deal-card-deal">${escapeHtml(sanitizeDealValue(deal.deal))}</div>
        ${recommendedBadge}${spotlightBadge}
        ${whyHTML}
        <p class="deal-card-desc">${escapeHtml(deal.desc)}</p>
        <div class="deal-card-tags">${programHTML}${tagsHTML}${expiresHTML}</div>
        <div class="deal-card-footer">
          <a href="${trackedUrl}" target="_blank" rel="noopener noreferrer" class="deal-card-btn deal-card-btn-primary" data-deal-id="${deal.id}">Claim Deal</a>
          ${couponBtn}
        </div>
      </div>`;
}

function renderTopPickCard(deal) {
  const trackedUrl = buildTrackedUrl(deal);
  const isPromoAutomatic = deal.code.toLowerCase().includes('automatic') || deal.code.toLowerCase().includes('link') || isNoCodeRequired(deal);
  const affiliateClass = deal.has_affiliate ? ' top-picks-card--affiliate' : '';
  const couponBtn = isPromoAutomatic
    ? `<button class="deal-card-btn deal-card-btn-code" style="opacity:0.5;cursor:default" disabled>${escapeHtml(deal.code)}</button>`
    : `<button class="deal-card-btn deal-card-btn-code" data-deal-id="${deal.id}">Copy Code</button>`;
  const expiresHTML = deal.expires ? `<span class="top-picks-card-expires">Ends ${escapeHtml(deal.expires)}</span>` : '';
  return `
      <article class="top-picks-card${affiliateClass}">
        <div class="top-picks-card-rank">
          <svg class="icon icon-star" width="14" height="14" aria-hidden="true"><use href="/images/icons.svg#icon-star"/></svg>
          <span>Editor's Pick</span>
        </div>
        <div class="top-picks-card-body">
          <span class="top-picks-card-cat">${escapeHtml(deal.category)}</span>
          <h3 class="top-picks-card-title"><a href="deals/${deal.id}/">${escapeHtml(deal.name)}</a></h3>
          <div class="top-picks-card-deal">${escapeHtml(sanitizeDealValue(deal.deal))}</div>
          ${deal.why ? `<p class="top-picks-card-why">${escapeHtml(deal.why)}</p>` : ''}
        </div>
        <div class="top-picks-card-footer">
          <a href="${trackedUrl}" target="_blank" rel="noopener noreferrer" class="deal-card-btn deal-card-btn-primary" data-deal-id="${deal.id}">Claim Deal</a>
          ${couponBtn}
          ${expiresHTML}
        </div>
      </article>`;
}

// Deals with rating below this threshold are demoted from the homepage grid.
// Must stay in sync with FEATURED_RATING_MIN in js/search.js.
const FEATURED_RATING_MIN = 8.0;

function categorySlug(category) {
  return category.toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function toolSlug(name, id) {
  const base = String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return base || String(id);
}

// Deterministic, collision-free slug map for /alternatives/<slug>/ pages.
function computeAlternativeSlugs(deals) {
  const map = new Map();
  const used = new Set();
  for (const d of deals) {
    let s = toolSlug(d.name, d.id);
    if (used.has(s)) s = `${s}-${d.id}`;
    used.add(s);
    map.set(d.id, s);
  }
  return map;
}

const categorySEO = {
  'hosting & cloud': { title: 'Best Hosting & Cloud Deals 2026 — Free Credits & Discounts for Developers', h1: 'Hosting & Cloud Deals for Developers', intro: 'Discover the best cloud hosting deals, free credits, and startup packages from AWS, Google Cloud, Cloudflare, DigitalOcean, and more. Save thousands on infrastructure with verified offers.', faqs: [{ q: 'Which cloud platform gives the most free credits for startups?', a: 'Cloudflare for Startups offers up to $250,000 in enterprise credits. Google Cloud for Startups provides up to $350,000 for AI-native companies. AWS Activate gives $1,000-$100,000 depending on VC backing.' }, { q: 'Can I get free cloud credits without VC funding?', a: "Yes! AWS Activate Founders tier ($1,000-$5,000) is automatic for any startup. Google Cloud Start ($1,000) and Microsoft Founders Hub ($5,000) also don't require VC backing." }, { q: 'How long are cloud startup credits valid?', a: 'Most cloud credits are valid for 1-2 years. AWS credits last 12 months, Google Cloud credits are valid for 2 years, and DigitalOcean credits last 12 months.' }] },
  'database': { title: 'Best Database Deals 2026 — Free Tiers & Startup Credits', h1: 'Database Deals for Developers', intro: 'Find the best free database tiers and startup credits for PostgreSQL, MySQL, MongoDB, and more. From serverless Postgres to managed SQL — get enterprise-grade databases for free.', faqs: [{ q: 'What is the best free PostgreSQL database?', a: 'Neon offers a generous free tier with serverless Postgres, branching, and scale-to-zero compute. For startups, they also provide up to $100,000 in credits.' }, { q: 'Which database has the best startup program?', a: 'Neon ($100K credits), CockroachDB (50M RUs free + 10GB storage), and Appwrite (75K MAU free BaaS) all offer exceptional startup programs.' }] },
  'ai & llm': { title: 'Best AI & LLM Deals 2026 — Free API Credits & Discounts', h1: 'AI & LLM Deals for Developers', intro: 'Get free API credits for GPT-4, Claude, Gemini, and open-source LLMs. Access $50K+ in AI credits from OpenAI, Anthropic, and Cloudflare — all verified and updated.', faqs: [{ q: 'How can I get free GPT-4/Claude API credits?', a: 'Anthropic offers up to $25,000 in Claude API credits for startups. OpenAI provides $5,000-$50,000+ for qualifying startups. GitHub Models gives free rate-limited access to 40+ models including GPT-4o.' }, { q: 'Are there free AI APIs that don\'t require a startup?', a: 'Yes! Cloudflare Workers AI gives 10,000 free neurons/day. GitHub Models offers free access to GPT-4o, DeepSeek-R1, and Llama 3.3. Cerebras provides 1M free tokens/day at 2,100 tok/s.' }] },
  'developer tools': { title: 'Best Developer Tools Deals 2026 — Free Tiers & Lifetime Licenses', h1: 'Developer Tools Deals for Developers', intro: 'Find the best free and discounted developer tools — from AI coding assistants and API clients to CI/CD and monitoring. Save hundreds on your dev stack with verified deals.', faqs: [{ q: 'What is the best free AI coding assistant?', a: 'GitHub Copilot Free gives 2,000 completions + 50 chat messages/month. Codeium offers unlimited free AI autocomplete. Cursor Pro provides 1 year free for startups through SaaSOffers.' }, { q: 'Are lifetime developer tools worth it?', a: 'Yes — tools like Bruno (free Postman alternative), Coolify (free Heroku alternative), and lifetime deals on AppSumo can save you $100+/year compared to subscription models.' }] },
  'apis & email': { title: 'Best API & Email Deals 2026 — Free Tiers & Transactional Email', h1: 'APIs & Email Deals for Developers', intro: 'Compare the best free email API tiers and transactional email services. SendGrid, Resend, Mailgun, and more — get reliable email delivery without breaking the bank.', faqs: [{ q: 'What is the best free transactional email service?', a: 'Resend offers a generous free tier with good deliverability. Twilio SendGrid has a free tier of 100 emails/day. Postmark has a free trial with 100 emails.' }, { q: 'How many free emails can I send per month?', a: 'Most email APIs offer 100-300 free emails per day on their free tiers. Brevo (formerly Sendinblue) offers 300 emails/day free with their marketing platform.' }] },
  'security': { title: 'Best Security Deals 2026 — Free VPN, Privacy & Security Tools', h1: 'Security Deals for Developers', intro: 'Protect your projects with free security tools — VPNs, password managers, GDPR compliance, and ad-blockers. Lifetime deals save you hundreds vs. monthly subscriptions.', faqs: [{ q: 'What is the best free VPN for developers?', a: 'Tailscale offers a generous free tier for personal use with unlimited devices. FastestVPN has a lifetime deal option. For privacy, AdGuard has a lifetime ad-blocking subscription.' }] },
  'monitoring': { title: 'Best Monitoring Deals 2026 — Free Uptime, APM & Error Tracking', h1: 'Monitoring Deals for Developers', intro: 'Keep your apps running with free monitoring tools — uptime checks, APM, error tracking, and log management. Get enterprise monitoring for free with verified startup deals.', faqs: [{ q: 'What is the best free uptime monitoring tool?', a: 'Better Stack offers free uptime monitoring with 100GB of log storage. Checkly provides Playwright-based browser monitoring. Both have generous free tiers.' }, { q: 'Which APM tool is free for startups?', a: 'New Relic offers startup credits through their startup program. Sentry provides $100/month free for startups with their error monitoring platform.' }] },
  'productivity': { title: 'Best Productivity Deals 2026 — Free Project Management & Scheduling', h1: 'Productivity Deals for Developers', intro: 'Boost your workflow with free productivity tools — project management, scheduling, and documentation platforms. Lifetime deals save you money on tools you use every day.', faqs: [{ q: 'What is the best free project management tool?', a: 'Asana is free for up to 15 teammates with unlimited tasks and projects. ClickUp offers a generous free tier. Airtable provides $2,000 in credits through partnerships.' }] },
  'design & collaboration': { title: 'Best Design & Collaboration Deals 2026 — Free UI/UX & Whiteboard Tools', h1: 'Design & Collaboration Deals for Developers', intro: 'Find free design tools, whiteboards, and collaboration platforms. Figma, Excalidraw, Miro — get premium design tools without the premium price tag.', faqs: [{ q: 'Is Figma really free?', a: 'Yes! Figma\'s Starter plan is forever-free with unlimited drafts, UI kits, 150 AI credits/day, and unlimited viewers. The free tier is very generous for individual developers.' }, { q: 'What is the best free whiteboard tool?', a: 'Excalidraw is completely free and open-source with end-to-end encryption. It has a hand-drawn feel and supports real-time collaboration. No account needed for the web version.' }] },
  'web analytics': { title: 'Best Web Analytics Deals 2026 — Free Product Analytics & Session Recording', h1: 'Web Analytics Deals for Developers', intro: 'Understand your users with free analytics tools — product analytics, session recording, A/B testing, and more. PostHog, Amplitude, and other top tools offer generous free tiers.', faqs: [{ q: 'What is the best free product analytics platform?', a: 'PostHog offers 1M events/month free with session recordings, feature flags, surveys, and error tracking — all open-source. Amplitude offers 1 year free Growth plan ($36K value) for startups.' }] },
  'ci/cd': { title: 'Best CI/CD Deals 2026 — Free Build Minutes & Compute Credits', h1: 'CI/CD Deals for Developers', intro: 'Speed up your development with free CI/CD pipelines. CircleCI, Buildkite, and other platforms offer free build minutes and startup credits worth thousands.', faqs: [{ q: 'What is the best free CI/CD platform?', a: 'CircleCI offers 6,000 free credits/week (Linux builds) and $20,000 in startup credits. Buildkite gives 5,000 free job minutes/month for 3 users. Both are excellent choices.' }] },
  'domains & hosting': { title: 'Best Domains & Hosting Deals 2026 — Cheap Domains & Web Hosting', h1: 'Domains & Hosting Deals for Developers', intro: 'Find the cheapest domain registration and web hosting deals. Cloudflare Registrar offers domains at cost, while IONOS and Namecheap provide deep discounts on hosting plans.', faqs: [{ q: 'Where is the cheapest place to buy domains?', a: 'Cloudflare Registrar sells domains at cost — typically $9.15/year for .com with no markup. Namecheap offers up to 50% off domains with free WHOIS privacy.' }] },
  'auth': { title: 'Best Auth Deals 2026 — Free Authentication & User Management', h1: 'Authentication Deals for Developers', intro: 'Add authentication to your apps for free. Auth0, Clerk, and other auth platforms offer generous free tiers with thousands of monthly active users included.', faqs: [{ q: 'What is the best free authentication provider?', a: 'Auth0 is free for 7,000 MAUs and Clerk is free for 10,000 MAUs. Both support social login, MFA, and modern auth flows. They save $25-30/month compared to paid plans.' }] },
  'storage & cloud': { title: 'Best Storage & Cloud Deals 2026 — Free Object Storage', h1: 'Storage & Cloud Deals for Developers', intro: 'Get free cloud storage for your projects. Backblaze B2 and MinIO offer S3-compatible object storage with generous free tiers — perfect for backups and media.', faqs: [{ q: 'What is the best free S3-compatible storage?', a: 'Backblaze B2 offers 10GB free storage with affordable egress pricing (cheaper than AWS). MinIO is open-source and self-hostable for unlimited storage.' }] },
  'media & images': { title: 'Best Media & Image Deals 2026 — Free Image Optimization & CDN', h1: 'Media & Images Deals for Developers', intro: 'Optimize and deliver images and video for free. Cloudinary, ImageKit, and other media tools offer free monthly credits for transformations and CDN delivery.', faqs: [{ q: 'What is the best free image optimization service?', a: 'Cloudinary offers 25 free monthly credits for image and video transformations with CDN delivery. ImageKit has similar capabilities with a free tier.' }] },
  'testing & qa': { title: 'Best Testing & QA Deals 2026 — Free Cross-Browser & E2E Testing', h1: 'Testing & QA Deals for Developers', intro: 'Test your apps across browsers and devices for free. Cypress, BrowserStack, and other QA tools offer free tiers and trials for cross-browser and end-to-end testing.', faqs: [{ q: 'What is the best free end-to-end testing tool?', a: 'Cypress is free and open-source with time-travel debugging, automatic waiting, and real-time reloads. It\'s the industry standard for front-end testing.' }] },
  'apis & payments': { title: 'Best Payments & API Deals 2026 — Free Payment Processing', h1: 'APIs & Payments Deals for Developers', intro: 'Start accepting payments for free with Stripe and other payment APIs. Get free processing credits and startup programs worth thousands.', faqs: [{ q: 'How can I get free Stripe processing?', a: 'Stripe offers $100 in free processing credits for new accounts. Stripe Atlas provides additional benefits for startups looking to incorporate.' }] },
  'api & search': { title: 'Best Search API Deals 2026 — Free Search & Discovery', h1: 'Search API Deals for Developers', intro: 'Add powerful search to your apps with free search APIs. Algolia and other search platforms offer free tiers with thousands of records included.', faqs: [{ q: 'What is the best free search API?', a: 'Algolia offers a free tier with 10,000 records and typo-tolerant search. Their startup program provides $10,000 in API credits for qualifying startups.' }] },
  'customer support': { title: 'Best Customer Support Deals 2026 — Free Helpdesk & Support Tools', h1: 'Customer Support Deals for Developers', intro: 'Provide great customer support without the cost. Intercom, Zendesk, and other support platforms offer free startup programs and generous free tiers.', faqs: [{ q: 'What is the best free customer support platform?', a: 'Intercom offers startup credits through their early-stage program. Zendesk provides free tiers for small teams. Both offer substantial discounts for startups.' }] },
  'sales & marketing': { title: 'Best Sales & Marketing Deals 2026 — Free Marketing Tools', h1: 'Sales & Marketing Deals for Developers', intro: 'Grow your startup with free sales and marketing tools. Get CRM, email marketing, and analytics platforms at no cost through generous free tiers and startup programs.' },
  'services': { title: 'Best Developer Services Deals 2026 — Free Consulting & Support', h1: 'Developer Services Deals', intro: 'Access free consulting, support, and professional services for your startup. Many cloud providers include technical guidance with their credit programs.' },
  'ai': { title: 'Best AI Tools Deals 2026 — Free AI Apps & Lifetime Licenses', h1: 'AI Tools Deals for Developers', intro: 'Discover the best deals on AI-powered tools — from presentations and content creation to multi-model chat interfaces. Lifetime licenses save you from monthly fees.', faqs: [{ q: 'What are the best lifetime AI tool deals?', a: '1minAI offers a lifetime license with GPT-4, Claude, Gemini, and Midjourney access. ChatPlayGround AI provides multi-model chat for a one-time fee. Gamma has a generous free tier for AI presentations.' }] },
  'social media': { title: 'Best Social Media Deals 2026 — Free Social Media Management', h1: 'Social Media Deals for Developers', intro: 'Manage your social media presence for less with discounted and lifetime social media management tools.' },
  'seo': { title: 'Best SEO Deals 2026 — Free SEO Tools & Discounts', h1: 'SEO Deals for Developers', intro: 'Improve your search rankings with discounted SEO tools. Get site audits, keyword research, and optimization tools through exclusive developer deals.' },
};

const defaultSEO = {
  title: 'Best Deals for Developers — Free Credits & Discounts | DevCheap',
  h1: 'Developer Tool Deals',
  intro: 'Curated deals on developer tools, APIs, hosting, and AI services. Free credits, lifetime licenses, and exclusive discounts verified and updated regularly.',
  faqs: [{ q: 'How are deals verified?', a: 'Every deal on DevCheap is manually reviewed, rated 1-10, and categorized. We verify each offer\'s terms, pricing, and expiration date before listing.' }, { q: 'Do deals require a startup?', a: 'Some deals require startup status or VC backing, but many are available to all developers. Use the "startup-only" tag filter to distinguish. Free tiers and lifetime deals typically have no requirements.' }]
};

async function generateAggregatePages(ROOT_DIR, deals) {
  const articlesDir = path.join(ROOT_DIR, 'articles');
  await fs.mkdir(articlesDir, { recursive: true });

  const articles = [
    {
      slug: 'best-free-cloud-credits',
      title: 'Best Free Cloud Credits for Developers 2026',
      metaDesc: 'Compare the best free cloud credits from AWS, Google Cloud, Microsoft Azure, Cloudflare, DigitalOcean, and more. Get up to $350K in startup cloud credits.',
      h1: 'Best Free Cloud Credits for Developers 2026',
      intro: 'Cloud infrastructure is the biggest expense for most startups. Here are the best free cloud credit programs that can save you thousands on AWS, Google Cloud, Azure, and more.',
      sections: [
        { h2: 'Top Cloud Credit Programs for Startups', content: 'AWS Activate offers $1,000-$100,000 in credits for qualifying startups. Google Cloud for Startups provides $2,000-$350,000 depending on tier. Microsoft for Startups gives $1,000-$150,000 in Azure credits. Cloudflare for Startups offers up to $250,000 in enterprise credits. DigitalOcean Startups provides up to $100,000 over 12 months.' },
        { h2: 'Free Cloud Credits Without a Startup', content: 'Not a startup? You can still get free cloud credits. AWS gives $200 free to every new user ($100 on signup + $100 for completing onboarding tasks). Google Cloud has a $300 free trial for 90 days. DigitalOcean offers $200 for 60 days. Oracle Cloud provides 4 ARM cores + 24GB RAM free forever. Vultr gives $100 free credit.' },
        { h2: 'Hosting Platforms for Developers', content: 'Netlify offers 300 free credits/month with unlimited deploy previews and serverless functions. Vercel provides $10/month free hosting for Next.js apps. Cloudflare Pages gives unlimited static sites with 500 monthly builds. Fly.io offers $10/month free credits for Docker-based apps. Render includes $5/month free tier for web services.' }
      ]
    },
    {
      slug: 'best-free-ai-apis',
      title: 'Best Free AI APIs for Developers 2026',
      metaDesc: 'Access GPT-4, Claude, Gemini, and open-source LLMs for free. Compare the best free AI API credits and free tiers from 30+ providers.',
      h1: 'Best Free AI APIs for Developers 2026',
      intro: 'AI APIs are essential for modern development. Here are the best free AI API deals — from frontier models like GPT-4 and Claude to open-source LLMs running on cutting-edge hardware.',
      sections: [
        { h2: 'Free Access to Frontier LLMs', content: 'GitHub Models gives free rate-limited access to 40+ models including GPT-4o and GPT-5 with just a GitHub account. Google AI Studio offers 1.5M free tokens/day on Gemini Flash with no credit card (a Google account is required, and new Google accounts need a phone number). Cloudflare Workers AI provides 10,000 free neurons/day across 50+ models. OpenRouter gives free access to 30+ models at 20 RPM.' },
        { h2: 'Startup Credits for AI APIs', content: 'OpenAI Startup Credits offer $5,000-$50,000 for qualifying startups. Anthropic Claude for Startups provides up to $25,000 in API credits. Both programs require an application but are worth it for AI-native companies. Microsoft for Startups includes OpenAI API credits through Azure.' },
        { h2: 'Free LLM Inference on Specialized Hardware', content: 'Groq offers 14,400 free requests/day at 240 tok/s on custom LPU hardware. Cerebras gives 1M free tokens/day at 2,100 tok/s. SambaNova provides $5 credits + ongoing free tier at ~200K tok/day. Together AI gives $5 free credits covering millions of tokens across 50+ models.' },
        { h2: 'Free Audio, Speech & Multimodal AI', content: 'Deepgram offers $200 free credits for speech-to-text and TTS APIs. AssemblyAI gives $50 free credits for transcription. ElevenLabs provides 10K free characters/month for TTS. Google AI Studio supports multimodal inputs with free tier access (Google account required).' }
      ]
    },
    {
      slug: 'how-to-pick-free-llm-api',
      title: 'How to Pick a Free LLM API (2026) — A Developer Framework',
      metaDesc: 'A practical framework for picking a free LLM API: Ease of signup, rate limits, context window, and gate friction. Real numbers from Groq, OpenRouter, Google AI Studio, and Cerebras.',
      h1: 'How to pick a free LLM API (without wasting a weekend)',
      intro: 'Most "free" LLM APIs make you fight a Cloudflare challenge, hand over a credit card, or pass KYC before you get a key. I walked the path from zero to a working chat call across the major providers. Here is the framework I would actually use — built on three numbers, not marketing.',
      sections: [
        { h2: 'Start with Ease, not the model', content: 'The model barely matters at the free tier. What matters is how fast you get a key. I rank providers by Ease: 100 means email signup, instant key, no card. Groq, OpenRouter, Cerebras, and Hugging Face all score 100 — you are sending requests in two minutes. Google AI Studio is close but needs a Google account (phone-verified for new users), so it sits a tier lower. Lower scores mean a gate (card, phone, KYC, or captcha) sits between you and production. Pick Ease 100 unless you have a reason not to.' },
        { h2: 'Count the rate limits like they are money', content: 'Free tiers are not equal. Groq gives 14,400 requests/day at low latency. Google AI Studio gives 1,500 requests/day on Gemini with a Google account (no card). Cerebras gives about 1M tokens/day. OpenRouter gives 20 RPM and 50 RPD, rising to 1,000 after a $10 top-up. Cloudflare Workers AI gives 10,000 neurons/day. The RPM column is your real ceiling — a free tier that throttles at 1 request/minute is a demo, not a product. Match the limit to your traffic, not your ambition.' },
        { h2: 'Watch the context window and the gate behind it', content: 'A 1M-token context window sounds great until you see the gate. DeepSeek gives 5M tokens/30 days with no phone number. Qwen gives 70M signup tokens but asks for real-name verification. Zhipu GLM, Baidu, and Tencent all offer tokens, but most require KYC, which drops their Ease score. Big context plus a hard gate is a trap for production. If you cannot re-verify the limit on the pricing page in 10 seconds, do not trust it.' },
        { h2: 'Use a gateway until you know what you need', content: 'Do not marry a model on day one. OpenRouter puts 25+ free models behind one OpenAI-compatible endpoint and one key. LiteLLM, Portkey, OrcaRouter, and Pollinations do the same, several with their own free tiers. A gateway lets you swap models without rewiring your code. When one provider rate-limits you, you already have a dozen drop-in alternatives wired. Graduate to a direct provider — Groq for speed, Cerebras for throughput — only once the traffic shows your real shape.' },
        { h2: 'The move I would actually make', content: 'If I were shipping today: open Google AI Studio for a free Gemini key (Google account needed, 1.5K RPD), add Groq for speed (14.4K RPD), and put OpenRouter in front as the fallback. That is three keys and no credit cards, and you cover chat, speed, and failover. Then pick one provider to go deep on once the traffic shows up. See the LLM Providers directory for the full ranked list with live rate limits.' }
      ]
    },
    {
      slug: 'free-developer-tools-2026',
      title: 'Best Free Developer Tools 2026',
      metaDesc: 'Discover 40+ free developer tools for coding, testing, monitoring, and deployment. Save hundreds per month on your dev stack.',
      h1: 'Best Free Developer Tools 2026',
      intro: 'Build better software without breaking the bank. Here are the best free developer tools — from AI coding assistants to monitoring and CI/CD — all with generous free tiers.',
      sections: [
        { h2: 'Free AI Coding Assistants', content: 'GitHub Copilot Free gives 2,000 completions + 50 chat messages/month. Codeium offers unlimited free AI autocomplete across 70+ IDEs. Cursor Pro provides 1 year free for startups through SaaSOffers. CodeRabbit gives 15 free AI code reviews/month.' },
        { h2: 'Free API Development & Testing', content: 'Bruno is a free open-source Postman alternative with Git-native collaboration. Hoppscotch provides free REST, GraphQL, and WebSocket API testing. Cron-Job.org offers free cron job scheduling. LaunchDarkly gives unlimited feature flags for free with 10M logs.' },
        { h2: 'Free Monitoring & Observability', content: 'PostHog provides 1M events/month free with session recordings, feature flags, and surveys. Grafana Cloud Free includes 10K metric series + 50GB logs. Better Stack offers free uptime monitoring with 100GB logs. PagerDuty is free for 5 users.' },
        { h2: 'Free Database & Backend Tools', content: 'Neon Free gives 100 projects of serverless Postgres with 100 compute-hours each. Supabase Free includes 2 projects with auth, storage, and realtime. Appwrite provides 75K MAU free BaaS. PocketBase is a free open-source backend in a single binary.' }
      ]
    },
    {
      slug: 'startup-credit-programs',
      title: 'Startup Credit Programs Worth $1M+ in 2026',
      metaDesc: 'Complete guide to startup credit programs from AWS, Google Cloud, Microsoft, Anthropic, OpenAI, and 40+ partners. Single applications unlock $500K+ in total value.',
      h1: 'Startup Credit Programs Worth $1M+',
      intro: 'Startup credit programs can save your company hundreds of thousands in infrastructure costs. Here is every major program, what it offers, and how to apply.',
      sections: [
        { h2: 'Cloud Provider Startup Programs', content: 'AWS Activate: $1,000-$100,000 (automatic $1K for self-funded). Google Cloud for Startups: $2,000-$350,000 (AI-first startups). Microsoft for Startups: $1,000-$150,000 (Founders Hub). Cloudflare for Startups: up to $250,000. DigitalOcean Startups: up to $100,000. Oracle for Startups: up to $10,000.' },
        { h2: 'AI Company Startup Credits', content: 'OpenAI Startup Credits: $5,000-$50,000+. Anthropic Claude for Startups: up to $25,000. Neon Startup Credits: up to $100,000. CircleCI Startup Credits: up to $20,000. Kong for Startups: $25,000-$100,000. Databricks + Neon: up to $200,000 combined.' },
        { h2: 'Aggregator Platforms (One Application)', content: 'Fin.ai Startup Pack bundles $500K+ in credits across 50+ partners with a single application. SaaSOffers provides 50+ verified startup deals with instant claims for free tiers. F6S aggregates $500K+ in startup deals and credits. YC Deals offers $500K+ worth of exclusive deals for YC companies.' },
        { h2: 'Eligibility Tips & Application Strategy', content: 'Most programs accept companies without VC backing. Key requirements: company website, business email, less than 5-10 years old, building a tech product. Apply to ALL programs simultaneously — approvals are independent. Start with AWS Activate (fastest), Google Cloud (best for AI startups), and Microsoft Founders Hub (instant $1K).' }
      ]
    },
    {
      slug: 'best-lifetime-deals-developers',
      title: 'Best Lifetime Deals for Developers 2026',
      metaDesc: 'Save thousands with one-time payment software deals. Compare the best lifetime licenses for developer tools, productivity apps, VPNs, and more.',
      h1: 'Best Lifetime Deals for Developers 2026',
      intro: 'Lifetime deals are the best way to save money on software. Pay once, use forever. Here are the best lifetime deals currently available for developers.',
      sections: [
        { h2: 'Lifetime AI Tools', content: '1minAI ($39 lifetime) gives access to GPT-4, Claude, Gemini, Midjourney, Stable Diffusion, and DALL-E. ChatPlayGround AI ($39) provides multi-model chat with GPT-4, Claude, and Gemini. WordHero ($89) offers 80+ AI writing tools. Writecream ($59) includes 40+ AI content templates.' },
        { h2: 'Lifetime Developer Tools', content: 'Bruno (free open-source Postman alternative). Polypane ($69) is a specialized browser for responsive design. N8Nitiator ($149) provides managed n8n workflow automation. Screpy ($59) offers AI-powered SEO analysis. Sturppy ($19) provides financial planning for startups.' },
        { h2: 'Lifetime Security & VPN', content: 'FastestVPN ($29.99 lifetime) covers 10 devices. Sticky Password Premium ($29.99 lifetime) includes password management for unlimited devices. AdGuard ($11 lifetime) offers ad-blocking and privacy protection. Axeptio ($59) provides GDPR cookie consent management. GetTerms ($79) includes cookie consent and privacy policy generation.' },
        { h2: 'Lifetime Email & Productivity', content: 'SendFox ($49) gives unlimited emails to 5,000 subscribers. Emailit ($49) is a transactional email API. CopyMail ($59) provides drag-and-drop email templates. SenderStack ($69) offers email warm-up and deliverability. TidyCal ($29) is a Calendly alternative. Headway ($59) provides book summaries.' }
      ]
    },
    {
      slug: 'saas-zero-budget',
      title: 'Launch a SaaS on a $0 Infrastructure Budget (2026)',
      metaDesc: 'Build and ship a SaaS without spending on infra. Stack free cloud credits, serverless databases, auth, and monitoring from AWS, Google Cloud, Neon, Supabase, PostHog, and more.',
      h1: 'Launch a SaaS on a $0 Infrastructure Budget',
      intro: "You don't need a credit card to look like you have a real stack. The free tiers and startup programs below get you from idea to production-shaped app at $0, and the bill only arrives when you're actually making money.",
      sections: [
        { h2: 'Start with free cloud credits, not your card', content: "Apply to AWS Activate first — the Founders tier hands you $1,000 automatically, no VC required. Google Cloud for Startups runs $1,000 to $350,000 depending on tier, and Microsoft for Startups puts $5,000 in your Founders Hub the moment you sign up. Cloudflare for Startups adds up to $250,000 in enterprise credits, and DigitalOcean Startups goes up to $100,000 over 12 months. Stack two or three and your compute is paid for a year." },
        { h2: 'Your database is free until you are not', content: "Neon gives you serverless Postgres with branching and a free tier, plus up to $100,000 in startup credits if you qualify. Supabase's free tier ships 2 projects with auth and storage baked in. Need MySQL? PlanetScale's free tier is 10GB. CockroachDB Cloud hands you 50M request units and 10GB a month. Turso puts SQLite at the edge with a 3GB free tier. Pick one, branch it, and stop worrying about the schema bill." },
        { h2: "Auth and monitoring you don't pay for yet", content: "Auth0 is free for 7,000 monthly active users; Clerk is free for 10,000 — both cover a newborn SaaS comfortably. For product analytics, PostHog's free tier is 1 million events a month with session recordings and feature flags. Sentry gives startups $100 a month free for error tracking. That's your whole observability stack at $0." },
        { h2: 'Ship the frontend for nothing', content: "Netlify's free tier is 300 build credits a month with unlimited deploy previews and SSL. Vercel's Hobby plan is free for three months out of the gate. Cloudflare sits in front of both for free CDN and DNS. You can deploy ten times a day and still pay zero." }
      ]
    },
    {
      slug: 'auth-database-setup',
      title: 'Set Up Auth and a Database for a New App in One Afternoon (2026)',
      metaDesc: 'Wire up authentication and persistent storage fast. Compare Neon, Supabase, PlanetScale, Upstash, Auth0, and Clerk — all with free tiers that cover a new app.',
      h1: 'Set Up Auth and a Database for a New App in One Afternoon',
      intro: "The first afternoon of any new app is the same: where does the data live, and who's allowed in? You can answer both with free tiers that don't expire the week you launch.",
      sections: [
        { h2: 'Pick your database shape first', content: "Neon is serverless Postgres with branching, so you get a copy-on-write database per feature. Supabase wraps Postgres with auth, instant APIs, and storage — often all you need. PlanetScale is serverless MySQL with branching of its own. Upstash gives you serverless Redis for queues and caches, and Redis Cloud has a 30MB free tier to start. CockroachDB Cloud brings distributed SQL with 50M request units free, and Turso puts SQLite at the edge with 3GB free." },
        { h2: 'Add auth without writing it yourself', content: "Auth0 is free for 7,000 monthly active users with social login and MFA. Clerk is free for 10,000 MAUs and is built for Next.js and React apps. Both drop in with a few lines and a redirect. If you'd rather not run two services, Supabase bundles auth and database together on its free tier." },
        { h2: 'Two paths that just work', content: "Path one: Supabase free tier, two projects, auth and Postgres in one place. Path two: Neon for the database plus Clerk for auth, which keeps your user model clean if you grow past one app. Appwrite (75K MAU free) and the open-source PocketBase are solid if you want a backend-in-a-box instead." }
      ]
    },
    {
      slug: 'ai-feature-cheap',
      title: 'Add an AI Feature Without Burning Cash (2026)',
      metaDesc: 'Prototype and ship AI features on free tiers. Use GitHub Models, Groq, Cerebras, Together AI, Anthropic, and OpenAI startup credits to keep inference costs near zero.',
      h1: 'Add an AI Feature Without Burning Cash',
      intro: "Every founder wants an AI feature until they see the invoice. The trick is to prototype free, pay for speed only when latency hurts, and reach for startup credits only when real users show up.",
      sections: [
        { h2: 'Prototype on GitHub Models', content: "GitHub Models gives rate-limited access to 40+ frontier models — GPT-4o, GPT-5, DeepSeek-R1, Llama 3.3 — with nothing but a GitHub account. OpenRouter exposes 30+ models at 20 requests a minute free. Both are perfect for clicking through an idea before you commit to a provider." },
        { h2: 'Pay for speed, not for tokens', content: "Groq's free tier is 14,400 requests a day at low latency — great for chat and classification. Cerebras throws in 1 million tokens a day at 2,100 tokens a second on Wafer-Scale hardware. Together AI gives $5 in free credits on signup, enough for several million tokens across 50+ open models. Cloudflare Workers AI runs 50+ models at the edge with 10,000 free neurons a day, no card needed." },
        { h2: "When you're shipping to real users", content: "Anthropic's Claude for Startups offers up to $25,000 in API credits, and OpenAI Startup Credits run $5,000 to $50,000+. Both are free to apply for and remove the ceiling once you have traffic. For voice, Deepgram's $200 free credits cover speech-to-text, and ElevenLabs gives 10,000 characters a month of text-to-speech free." }
      ]
    }
  ];

  const articlePromises = articles.map(async (article) => {
    const articleDir = path.join(articlesDir, article.slug);
    await fs.mkdir(articleDir, { recursive: true });

    const sectionsHtml = article.sections.map(s => `
      <section class="article-section">
        <h2>${escapeHtml(s.h2)}</h2>
        <p>${escapeHtml(s.content)}</p>
      </section>`).join('\n');

    // Collect relevant deal links for this article
    const articleDealSlugs = {
      'best-free-cloud-credits': ['aws-activate','google-cloud-startups','microsoft-for-startups','cloudflare-for-startups','digitalocean-startups','netlify','vercel','flyio','cloudflare'],
      'best-free-ai-apis': ['github-models','google-ai-studio','cloudflare-workers-ai','openrouter','groq','cerebras','sambanova-cloud','together-ai','deepgram','assemblyai','openai-startup-credits','anthropic-claude-startups'],
      'how-to-pick-free-llm-api': ['google-ai-studio','groq','openrouter','cerebras','huggingface-providers','together-ai'],
      'free-developer-tools-2026': ['github-copilot','codeium','bruno','hoppscotch','posthog','grafana-cloud','better-stack','neon','supabase','appwrite','launchdarkly','retool'],
      'startup-credit-programs': ['aws-activate','google-cloud-startups','microsoft-for-startups','cloudflare-for-startups','digitalocean-startups','openai-startup-credits','anthropic-claude-startups','neon-startup-credits','circleci-startup','credit-for-startups','saasoffers','fin-ai-startup-pack','kong-for-startups'],
      'best-lifetime-deals-developers': ['polypane','n8nitiator','screpy','fastestvpn','stickypassword','adguard','sendfox','emailit','tidycal','rocketscrape','senderstack','teable'],
      'saas-zero-budget': ['aws-activate','google-cloud-startups','microsoft-for-startups','cloudflare-for-startups','digitalocean-startups','neon','neon-startup-credits','supabase','cockroachdb-cloud','planetscale','turso','auth0','clerk','posthog','sentry','netlify','vercel'],
      'auth-database-setup': ['neon','supabase','planetscale','upstash','redis-cloud','cockroachdb-cloud','appwrite','pocketbase','auth0','clerk','turso'],
      'ai-feature-cheap': ['github-models','openrouter','groq','cerebras','together-ai','anthropic-claude-startups','openai-startup-credits','cloudflare-workers-ai','deepgram','elevenlabs']
    };

    const relatedDealIds = articleDealSlugs[article.slug] || [];
    const relatedDeals = deals.filter(d => relatedDealIds.includes(d.id));
    const relatedDealsCards = relatedDeals.map(d => renderDealCard(d)).join('\n')
      .replace(/href="deals\//g, 'href="/deals/');
    const articleHasAffiliate = relatedDeals.some(d => d.has_affiliate);
    const articleDisclosure = articleHasAffiliate ? renderAffiliateDisclosure() : '';

    const pageHtml = `<!DOCTYPE html>
<html lang="en-US">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <link rel="canonical" href="https://devcheap.click/articles/${article.slug}/">
  <link rel="icon" type="image/svg+xml" href="/favicon.svg">
  <title>${escapeHtml(article.title)} | DevCheap</title>
  <meta name="description" content="${escapeHtml(article.metaDesc)}">
  <meta property="og:title" content="${escapeHtml(article.title)} | DevCheap">
  <meta property="og:description" content="${escapeHtml(article.metaDesc)}">
  <meta property="og:type" content="article">
  <meta property="og:url" content="https://devcheap.click/articles/${article.slug}/">
  <meta property="og:site_name" content="DevCheap">
  <meta property="og:image" content="https://devcheap.click/images/og-image.svg">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHtml(article.title)} | DevCheap">
  <meta name="twitter:description" content="${escapeHtml(article.metaDesc)}">
  <meta name="twitter:image" content="https://devcheap.click/images/og-image.svg">
  <link rel="stylesheet" href="/css/style.css">
  <script async src="https://www.googletagmanager.com/gtag/js?id=G-9QV2CZSZP4"></script>
  <script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','G-9QV2CZSZP4');</script>
  <style>
    .article-page { padding-top: var(--nav-height); min-height: 100vh; display: flex; flex-direction: column; }
    .article-page main { flex: 1; }
    .article-hero { padding: 48px 0 24px; }
    .article-hero h1 { font-size: 36px; font-weight: 800; letter-spacing: -1px; line-height: 1.15; margin-bottom: 12px; color: var(--text); }
    .article-hero p { font-size: 16px; color: var(--text-secondary); line-height: 1.6; max-width: 720px; }
    .article-section { margin-top: 32px; padding: 24px; background: var(--bg-surface); border: 1px solid var(--border); border-radius: var(--radius-lg); }
    .article-section h2 { font-size: 20px; font-weight: 700; margin-bottom: 12px; color: var(--text); letter-spacing: -0.3px; }
    .article-section p { font-size: 15px; color: var(--text-secondary); line-height: 1.7; }
    .article-deals { margin-top: 48px; padding-top: 32px; border-top: 1px solid var(--border); }
    .article-deals h2 { font-size: 24px; font-weight: 700; margin-bottom: 24px; color: var(--text); letter-spacing: -0.4px; }
    .breadcrumb { font-size: 13px; font-weight: 500; color: var(--text-tertiary); margin-bottom: 24px; }
    .breadcrumb a { color: var(--text-secondary); text-decoration: none; }
    .breadcrumb a:hover { color: var(--accent); }
    .breadcrumb .sep { margin: 0 8px; color: var(--text-tertiary); }
  </style>
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@type": "Article",
    "headline": "${escapeHtml(article.title)}",
    "description": "${escapeHtml(article.metaDesc)}",
    "url": "https://devcheap.click/articles/${article.slug}/",
    "publisher": { "@type": "Organization", "name": "DevCheap" }
  }
  </script>
</head>
<body>
  <div class="article-page">
    <nav class="nav" aria-label="Main navigation">
      <div class="nav-inner">
        <a href="/" class="nav-logo"><span class="nav-logo-badge">devcheap</span></a>
        <div class="nav-links">
          <a href="/#deals" class="nav-link">All Deals</a>
          <a href="/#newsletter" class="nav-link">Newsletter</a>
        </div>
      </div>
    </nav>
    <main class="container">
      <div class="breadcrumb">
        <a href="/">Home</a><span class="sep">/</span><span>${escapeHtml(article.h1)}</span>
      </div>
      <div class="article-hero">
        <h1>${escapeHtml(article.h1)}</h1>
        <p>${escapeHtml(article.intro)}</p>
      </div>
      ${sectionsHtml}
      ${['best-free-ai-apis', 'how-to-pick-free-llm-api'].includes(article.slug) ? `<p style="margin-top:28px;font-size:14.5px;color:var(--text-secondary)">Want the same providers ranked by how fast you actually get a key — no credit card, no KYC paths flagged? See our <a href="/llm-providers/">LLM Providers directory</a>, which ranks 168 providers by signup friction.</p>` : ''}
      <section class="article-deals">
        <h2>Relevant Deals</h2>
        <div class="deals-grid">${relatedDealsCards}</div>
      </section>
    </main>
    <footer class="footer" role="contentinfo" aria-label="Site footer">
      <div class="container footer-inner">
        <div class="footer-brand">
          <span class="nav-logo-badge">devcheap</span>
          <p class="footer-text">Verified developer deals, curated weekly.</p>
        </div>
        <div class="footer-links">
          <a href="https://github.com/hasitpbhatt/devcheap" target="_blank" rel="noopener noreferrer" class="footer-link">GitHub</a>
          <a href="/#newsletter" class="nav-link">Newsletter</a>
        </div>
      </div>
      ${articleDisclosure}
    </footer>
  </div>
</body>
</html>`;
    await fs.writeFile(path.join(articleDir, 'index.html'), pageHtml, 'utf-8');
  });

  await Promise.all(articlePromises);
  console.log(`✅ Generated ${articles.length} aggregate article pages under /articles/[slug]/`);
}

async function generateCategoryPages(ROOT_DIR, deals) {
  const templatePath = path.join(ROOT_DIR, 'templates', 'category.html');
  const template = await fs.readFile(templatePath, 'utf-8');
  const categoryDir = path.join(ROOT_DIR, 'category');
  await fs.mkdir(categoryDir, { recursive: true });

  const cats = [...new Set(deals.map(d => d.category))].sort();

  const promises = cats.map(async (cat) => {
    const slug = categorySlug(cat);
    const seo = categorySEO[cat.toLowerCase()] || defaultSEO;
    const catDeals = deals.filter(d => d.category === cat)
      .sort((a, b) => (b.rating || 0) - (a.rating || 0));

    const freeCount = catDeals.filter(d => d.pricing === 'free').length;
    const lifetimeCount = catDeals.filter(d => d.pricing === 'lifetime').length;
    const paidCount = catDeals.filter(d => d.pricing === 'paid' || d.pricing === 'trial').length;

    // Generate a clean meta description from intro
    const dealLabel = catDeals.length === 1 ? 'verified deal' : 'verified deals';
    const metaDesc = `${seo.intro} ${catDeals.length} ${dealLabel} — free credits, lifetime licenses, and startup packages.`;

    const dealCards = catDeals.map(d => renderDealCard(d)).join('\n');
    const categoryHasAffiliate = catDeals.some(d => d.has_affiliate);
    const categoryDisclosure = categoryHasAffiliate ? renderAffiliateDisclosure() : '';

    const faqs = (seo.faqs || defaultSEO.faqs).map((faq, i) => `
    <div class="faq-item">
      <button class="faq-question" aria-expanded="false">${escapeHtml(faq.q)}</button>
      <div class="faq-answer" aria-hidden="true">${escapeHtml(faq.a)}</div>
    </div>`).join('\n');

    // JSON-LD structured data
    const itemListJson = {
      "@context": "https://schema.org",
      "@type": ["CollectionPage", "ItemList"],
      "@id": `https://devcheap.click/category/${slug}/`,
      "name": seo.h1,
      "description": metaDesc,
      "url": `https://devcheap.click/category/${slug}/`,
      "numberOfItems": catDeals.length,
      "itemListElement": catDeals.map((d, i) => ({
        "@type": "ListItem",
        "position": i + 1,
        "url": `https://devcheap.click/deals/${d.id}/`
      })),
      "isPartOf": { "@id": "https://devcheap.click/#website" },
      "breadcrumb": {
        "@type": "BreadcrumbList",
        "itemListElement": [
          { "@type": "ListItem", "position": 1, "name": "Home", "item": "https://devcheap.click/" },
          { "@type": "ListItem", "position": 2, "name": cat, "item": `https://devcheap.click/category/${slug}/` }
        ]
      }
    };

    // FAQ structured data
    if (faqs.length > 0) {
      const faqJson = {
        "@context": "https://schema.org",
        "@type": "FAQPage",
        "mainEntity": (seo.faqs || defaultSEO.faqs).map(f => ({
          "@type": "Question",
          "name": f.q,
          "acceptedAnswer": { "@type": "Answer", "text": f.a }
        }))
      };
      itemListJson.mainEntity = faqJson.mainEntity;
    }

    const hubLinkHtml = cat.toLowerCase() === 'ai & llm' || cat.toLowerCase() === 'ai'
      ? `<p style="margin-top:14px;font-size:14px;color:var(--text-secondary)">Prefer to compare providers by signup friction instead of category? See our <a href="/llm-providers/">LLM Providers directory</a> — 168 providers ranked by how fast you get an API key.</p>`
      : '';

    const jsonLdHtml = `<script type="application/ld+json">\n${JSON.stringify(itemListJson, null, 2)}\n</script>`;

    const pageDir = path.join(categoryDir, slug);
    await fs.mkdir(pageDir, { recursive: true });

    let html = template
      .replace(/{{CATEGORY_SLUG}}/g, slug)
      .replace(/{{CATEGORY_NAME}}/g, escapeHtml(cat))
      .replace(/{{CATEGORY_TITLE}}/g, escapeHtml(seo.title || defaultSEO.title))
      .replace(/{{CATEGORY_H1}}/g, escapeHtml(seo.h1 || defaultSEO.h1))
      .replace(/{{CATEGORY_INTRO}}/g, escapeHtml(seo.intro || defaultSEO.intro))
      .replace(/{{CATEGORY_META_DESC}}/g, escapeHtml(metaDesc))
      .replace(/{{DEAL_COUNT}}/g, catDeals.length)
      .replace(/{{FREE_COUNT}}/g, freeCount)
      .replace(/{{LIFETIME_COUNT}}/g, lifetimeCount)
      .replace(/{{PAID_COUNT}}/g, paidCount)
      .replace('{{CATEGORY_DEAL_CARDS}}', dealCards)
      .replace('{{CATEGORY_FAQ}}', faqs)
      .replace('{{CATEGORY_JSONLD}}', jsonLdHtml)
      .replace('{{CATEGORY_HUB_LINK}}', hubLinkHtml)
      .replace('{{AFFILIATE_DISCLOSURE}}', categoryDisclosure);

    await fs.writeFile(path.join(pageDir, 'index.html'), html, 'utf-8');
  });

  await Promise.all(promises);
  console.log(`✅ Generated ${cats.length} category SEO pages under /category/[slug]/`);
}

async function generateAlternativePages(ROOT_DIR, deals) {
  const templatePath = path.join(ROOT_DIR, 'templates', 'alternative.html');
  const template = await fs.readFile(templatePath, 'utf-8');
  const altDir = path.join(ROOT_DIR, 'alternatives');
  await fs.mkdir(altDir, { recursive: true });

  const altSlugs = computeAlternativeSlugs(deals);

  // Remove orphaned alternative directories (deal removed from deals.jsonl).
  const existingDirs = await fs.readdir(altDir, { withFileTypes: true });
  const removalPromises = existingDirs
    .filter(entry => entry.isDirectory() && !altSlugs.has(entry.name))
    .map(async (entry) => {
      await fs.rm(path.join(altDir, entry.name), { recursive: true, force: true });
      console.log(`🗑️  Removed orphaned alternative directory: alternatives/${entry.name}/`);
    });
  await Promise.all(removalPromises);

  const promises = deals.map(async (deal) => {
    // Alternatives = same-category deals (exclude self), capped at 10.
    // Fall back to other categories if fewer than 3 share the category.
    let alts = deals.filter(d => d.category === deal.category && d.id !== deal.id);
    if (alts.length < 3) {
      const extra = deals.filter(d => d.category !== deal.category && d.id !== deal.id);
      alts = [...alts, ...extra].slice(0, 10);
    } else {
      alts = alts.slice(0, 10);
    }

    const altCards = alts.map(d => renderDealCard(d)).join('\n')
      .replace(/href="deals\//g, 'href="/deals/');
    const slug = altSlugs.get(deal.id);
    const catSlug = categorySlug(deal.category);

    const intro = `Looking for ${escapeHtml(deal.name)} alternatives? We ranked ${alts.length} verified ${escapeHtml(deal.category)} options developers actually ship with — free tiers, startup credits, and pricing that won't surprise you at renewal.`;
    const metaDesc = `Best ${escapeHtml(deal.name)} alternatives in ${escapeHtml(deal.category)} (2026). ${alts.length} verified developer deals with free tiers, credits, and honest pricing.`;
    const title = `${escapeHtml(deal.name)} Alternatives — ${escapeHtml(deal.category)} Deals (2026) | DevCheap`;

    const topThree = alts.slice(0, 3).map(d => d.name).join(', ');
    const faqs = [
      {
        q: `What is the best ${deal.name} alternative?`,
        a: `It depends on your stack. The highest-rated options here are ${topThree}. Each lists verified pricing and free-tier details so you can compare without leaving the page.`
      },
      {
        q: `Is ${deal.name} free?`,
        a: deal.pricing === 'free'
          ? `${deal.name} has a free tier. If you need more, the alternatives below include similar free plans and startup credits.`
          : `${deal.name} is ${deal.pricing}. The alternatives on this page show exactly what is free, trial, or paid so you can pick a cheaper fit.`
      },
      {
        q: `How do I compare ${deal.name} with these alternatives?`,
        a: `Start with the free tiers listed above, then export your data and import into the tool that matches your usage. Most list a migration guide on their deal page.`
      }
    ];

    const faqHtml = faqs.map(f => `<div class="faq-item"><button class="faq-question" aria-expanded="false">${escapeHtml(f.q)}</button><div class="faq-answer" aria-hidden="true">${escapeHtml(f.a)}</div></div>`).join('\n');

    const faqJson = {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      "mainEntity": faqs.map(f => ({ "@type": "Question", "name": f.q, "acceptedAnswer": { "@type": "Answer", "text": f.a } }))
    };
    const faqJsonHtml = `<script type="application/ld+json">\n${JSON.stringify(faqJson, null, 2)}\n</script>`;

    const breadcrumbJson = {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      "itemListElement": [
        { "@type": "ListItem", "position": 1, "name": "Home", "item": "https://devcheap.click/" },
        { "@type": "ListItem", "position": 2, "name": deal.category, "item": `https://devcheap.click/category/${catSlug}/` },
        { "@type": "ListItem", "position": 3, "name": `${deal.name} Alternatives`, "item": `https://devcheap.click/alternatives/${slug}/` }
      ]
    };
    const breadcrumbJsonHtml = `<script type="application/ld+json">\n${JSON.stringify(breadcrumbJson, null, 2)}\n</script>`;

    const hasAffiliate = deal.has_affiliate || alts.some(d => d.has_affiliate);
    const disclosure = hasAffiliate ? renderAffiliateDisclosure() : '';

    let html = template
      .replace(/{{TOOL_SLUG}}/g, slug)
      .replace(/{{TOOL_TITLE}}/g, title)
      .replace(/{{TOOL_META_DESC}}/g, metaDesc)
      .replace(/{{TOOL_NAME}}/g, escapeHtml(deal.name))
      .replace(/{{TOOL_CATEGORY}}/g, escapeHtml(deal.category))
      .replace(/{{TOOL_CATEGORY_SLUG}}/g, catSlug)
      .replace(/{{INTRO}}/g, intro)
      .replace(/{{ALT_COUNT}}/g, alts.length)
      .replace('{{ALTERNATIVE_CARDS}}', altCards)
      .replace('{{BREADCRUMB_JSONLD}}', breadcrumbJsonHtml)
      .replace('{{FAQ_HTML}}', faqHtml)
      .replace('{{FAQ_JSONLD}}', faqJsonHtml)
      .replace('{{AFFILIATE_DISCLOSURE}}', disclosure);

    const pageDir = path.join(altDir, slug);
    await fs.mkdir(pageDir, { recursive: true });
    await fs.writeFile(path.join(pageDir, 'index.html'), html, 'utf-8');
  });

  await Promise.all(promises);
  console.log(`✅ Generated ${deals.length} alternative pages under /alternatives/[slug]/`);
}

async function generateArchive(ROOT_DIR, deals, getFileLastMod) {
  const archivePath = path.join(ROOT_DIR, 'archive.html');
  const lastMod = getFileLastMod('data/deals.jsonl');

const archived = deals
  .filter(d => {
    if (d.has_affiliate) return false;
    if (d.expires && new Date(d.expires).getTime() < Date.now()) return false;
    const r = typeof d.rating === 'number' ? d.rating : 0;
    return r < FEATURED_RATING_MIN;
  })
    .sort((a, b) => (b.rating || 0) - (a.rating || 0));

  const cards = archived.map(d => renderDealCard(d)).join('\n');

  const html = `<!DOCTYPE html>
<html lang="en-US">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <link rel="canonical" href="https://devcheap.click/archive.html">
  <link rel="icon" type="image/svg+xml" href="/favicon.svg">
  <title>Deal Archive — DevCheap</title>
  <meta name="description" content="All DevCheap developer deals, including community and lower-rated picks. Every deal stays directly linkable.">
  <meta name="robots" content="index, follow">
  <meta property="og:title" content="Deal Archive — DevCheap">
  <meta property="og:description" content="Every DevCheap deal, including lower-rated picks kept directly linkable.">
  <meta property="og:type" content="website">
  <meta property="og:url" content="https://devcheap.click/archive.html">
  <meta property="og:site_name" content="DevCheap">
  <meta property="og:image" content="https://devcheap.click/images/og-image.svg">
  <link rel="stylesheet" href="/css/style.css">
<!-- Google tag (gtag.js) -->
<script async src="https://www.googletagmanager.com/gtag/js?id=G-9QV2CZSZP4"></script>
<script>
  window.dataLayer = window.dataLayer || [];
  function gtag(){dataLayer.push(arguments);}
  gtag('js', new Date());
  gtag('config', 'G-9QV2CZSZP4');
</script>
</head>
<body>
  <nav class="nav" aria-label="Main navigation">
    <div class="nav-inner">
      <a href="/" class="nav-logo"><span class="nav-logo-badge">devcheap</span></a>
      <div class="nav-links">
        <a href="/#deals" class="nav-link">Deals</a>
        <a href="/#newsletter" class="nav-link">Newsletter</a>
      </div>
    </div>
  </nav>
  <main class="container" style="padding-top:calc(var(--nav-height) + 32px); padding-bottom:64px;">
    <a href="/" class="breadcrumb" style="display:inline-block;margin-bottom:24px;color:var(--text-secondary);text-decoration:none;">&larr; Back to DevCheap</a>
    <h1 class="section-title">Deal Archive</h1>
    <p class="results-info" style="margin-bottom:24px;">
      ${archived.length} additional deal${archived.length === 1 ? '' : 's'} not shown on the homepage.
      These are still verified and directly linkable — share any <code>/deals/&lt;id&gt;/</code> page.
    </p>
    <div class="deals-grid">
${cards}
    </div>
  </main>
  <footer class="footer" role="contentinfo" aria-label="Site footer">
    <div class="container footer-inner">
      <div class="footer-brand">
        <span class="nav-logo-badge">devcheap</span>
        <p class="footer-text">Verified developer deals, curated weekly.</p>
      </div>
      <div class="footer-links">
        <a href="https://github.com/hasitpbhatt/devcheap" target="_blank" rel="noopener noreferrer" class="footer-link">GitHub</a>
        <a href="/#newsletter" class="footer-link">Newsletter</a>
      </div>
    </div>
  </footer>
</body>
</html>
`;
  await fs.writeFile(archivePath, html, 'utf-8');
  console.log(`✅ Generated archive.html with ${archived.length} archived deals (rating < ${FEATURED_RATING_MIN}).`);
}

async function generateRedirectPages(ROOT_DIR, deals) {
  const redirectsDir = path.join(ROOT_DIR, 'r');
  await fs.mkdir(redirectsDir, { recursive: true });

  const promises = deals.map(async (deal) => {
    if (!deal.url) return;
    const trackedUrl = buildTrackedUrl(deal);
    const pageHtml = `<!DOCTYPE html>
<html lang="en-US">
<head>
  <meta charset="utf-8">
  <meta http-equiv="refresh" content="0; url=${escapeHtml(trackedUrl)}">
  <link rel="canonical" href="https://devcheap.click/deals/${escapeHtml(deal.id)}/">
  <title>Redirecting to ${escapeHtml(deal.name)} — DevCheap</title>
  <meta name="robots" content="noindex, follow">
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background: #0f172a; color: #e2e8f0; }
    .box { text-align: center; padding: 32px; }
    a { color: #38bdf8; }
  </style>
  <script>
    window.location.replace(${JSON.stringify(trackedUrl)});
  </script>
</head>
<body>
  <div class="box">
    <p>Redirecting to <strong>${escapeHtml(deal.name)}</strong>…</p>
    <p><a href="${escapeHtml(trackedUrl)}">Click here if you are not redirected automatically.</a></p>
  </div>
</body>
</html>`;
    const dealDir = path.join(redirectsDir, deal.id);
    await fs.mkdir(dealDir, { recursive: true });
    await fs.writeFile(path.join(dealDir, 'index.html'), pageHtml, 'utf-8');
  });

  await Promise.all(promises);
  console.log(`✅ Generated ${deals.length} redirect pages under /r/[id]/`);
}

async function generateLlmProviderPages(ROOT_DIR) {
  const templatePath = path.join(ROOT_DIR, 'templates', 'llm-provider-hub.html');
  let template;
  try {
    template = await fs.readFile(templatePath, 'utf-8');
  } catch {
    console.log('⚠️ LLM provider hub template not found, skipping.');
    return;
  }
  const dataPath = path.join(ROOT_DIR, 'data', 'llm-providers.json');
  let providers = [];
  try {
    providers = JSON.parse(await fs.readFile(dataPath, 'utf-8'));
  } catch {
    console.log('⚠️ data/llm-providers.json not found, skipping LLM hub.');
    return;
  }

  const hubDir = path.join(ROOT_DIR, 'llm-providers');
  await fs.mkdir(hubDir, { recursive: true });

  const easeClass = (e) => e >= 90 ? 'ease-90' : e >= 80 ? 'ease-80' : e >= 70 ? 'ease-70' : e >= 60 ? 'ease-60' : 'ease-low';
  const statusClass = (s) => ({ active: 'st-active', gated: 'st-gated', trial: 'st-trial', beta: 'st-beta', retired: 'st-retired', warning: 'st-warning' }[s] || 'st-active');
  const gateChips = (gates) => (gates.length === 1 && gates[0] === 'none')
    ? '<span class="gate-chip gate-none">No gate</span>'
    : gates.map((g) => `<span class="gate-chip">${escapeHtml(g)}</span>`).join('');

  const rows = providers.map((d, i) => {
    const nameCell = d.dealId
      ? `<a class="hub-prov" href="/deals/${escapeHtml(d.dealId)}/">${escapeHtml(d.name)}</a>`
      : `<a class="hub-prov" href="${escapeHtml(d.signupUrl)}" target="_blank" rel="noopener noreferrer" data-llm="${escapeHtml(d.id)}">${escapeHtml(d.name)}<span class="ext">↗</span></a>`;
    return `          <tr data-name="${escapeHtml(d.name.toLowerCase())}" data-type="${escapeHtml(d.type)}" data-ease="${d.ease}" data-isllm="${d.isLLM ? 1 : 0}" data-gates="${escapeHtml(d.gates.join(','))}">
            <td>${i + 1}</td>
            <td>${nameCell}</td>
            <td class="hub-type">${escapeHtml(d.type)}</td>
            <td><span class="ease-badge ${easeClass(d.ease)}">${d.ease}</span></td>
            <td>${gateChips(d.gates)}</td>
            <td>${escapeHtml(d.freeTier || '—')}</td>
            <td>${escapeHtml(d.rpm || '—')}</td>
            <td>${escapeHtml(d.context || '—')}</td>
            <td><span class="status-pill ${statusClass(d.status)}">${escapeHtml(d.status)}</span></td>
          </tr>`;
  }).join('\n');

  const buildJsonLd = (list, url, name, desc) => {
    const itemList = {
      '@context': 'https://schema.org',
      '@type': ['CollectionPage', 'ItemList'],
      '@id': url,
      'name': name,
      'description': desc,
      'url': url,
      'numberOfItems': list.length,
      'itemListElement': list.map((d, i) => ({
        '@type': 'ListItem',
        'position': i + 1,
        'url': d.dealId ? `https://devcheap.click/deals/${d.dealId}/` : d.signupUrl,
        'name': d.name
      })),
      'isPartOf': { '@id': 'https://devcheap.click/#website' },
      'breadcrumb': {
        '@type': 'BreadcrumbList',
        'itemListElement': [
          { '@type': 'ListItem', 'position': 1, 'name': 'Home', 'item': 'https://devcheap.click/' },
          { '@type': 'ListItem', 'position': 2, 'name': 'LLM Providers', 'item': 'https://devcheap.click/llm-providers/' }
        ]
      }
    };
    return `<script type="application/ld+json">\n${JSON.stringify(itemList, null, 2)}\n</script>`;
  };

  const renderRows = (list) => list.map((d, i) => {
    const nameCell = d.dealId
      ? `<a class="hub-prov" href="/deals/${escapeHtml(d.dealId)}/">${escapeHtml(d.name)}</a>`
      : `<a class="hub-prov" href="${escapeHtml(d.signupUrl)}" target="_blank" rel="noopener noreferrer" data-llm="${escapeHtml(d.id)}">${escapeHtml(d.name)}<span class="ext">↗</span></a>`;
    return `          <tr data-name="${escapeHtml(d.name.toLowerCase())}" data-type="${escapeHtml(d.type)}" data-ease="${d.ease}" data-isllm="${d.isLLM ? 1 : 0}" data-gates="${escapeHtml(d.gates.join(','))}">
            <td>${i + 1}</td>
            <td>${nameCell}</td>
            <td class="hub-type">${escapeHtml(d.type)}</td>
            <td><span class="ease-badge ${easeClass(d.ease)}">${d.ease}</span></td>
            <td>${gateChips(d.gates)}</td>
            <td>${escapeHtml(d.freeTier || '—')}</td>
            <td>${escapeHtml(d.rpm || '—')}</td>
            <td>${escapeHtml(d.context || '—')}</td>
            <td><span class="status-pill ${statusClass(d.status)}">${escapeHtml(d.status)}</span></td>
          </tr>`;
  }).join('\n');

  const lastVerified = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });

  const buildTop5 = (list) => {
    const top = [...list].sort((a, b) => b.ease - a.ease).slice(0, 5);
    return `<div class="hub-top5">${top.map((d, i) => {
      const href = d.dealId ? `/deals/${escapeHtml(d.dealId)}/` : escapeHtml(d.signupUrl);
      const target = d.dealId ? '' : ' target="_blank" rel="noopener noreferrer"';
      return `<a class="hub-top5-card" href="${href}"${target} data-llm="${escapeHtml(d.id)}">
        <div class="rank">#${i + 1}</div>
        <div class="name">${escapeHtml(d.name)}</div>
        <div class="ease"><span class="ease-badge ${easeClass(d.ease)}">${d.ease}</span></div>
        <div class="ft">${escapeHtml(d.freeTier || '—')}</div>
      </a>`;
    }).join('')}</div>`;
  };

  const buildHtml = (list, meta) => template
    .replaceAll('{{HUB_TITLE}}', escapeHtml(meta.title))
    .replaceAll('{{HUB_META_DESC}}', escapeHtml(meta.metaDesc))
    .replaceAll('{{HUB_H1}}', escapeHtml(meta.h1))
    .replaceAll('{{HUB_INTRO}}', escapeHtml(meta.intro))
    .replaceAll('{{HUB_COUNT}}', String(list.length))
    .replace('{{HUB_TABLE_ROWS}}', renderRows(list))
    .replace('{{HUB_DATA_JSON}}', JSON.stringify(list))
    .replace('{{HUB_JSONLD}}', buildJsonLd(list, meta.canonical, meta.jsonName, meta.jsonDesc))
    .replace('{{HUB_CANONICAL}}', meta.canonical)
    .replace('{{HUB_OG_URL}}', meta.canonical)
    .replaceAll('{{HUB_OG_IMAGE}}', 'https://devcheap.click/images/og-llm-providers.svg')
    .replace('{{HUB_TOP5}}', buildTop5(list))
    .replace('{{HUB_LAST_VERIFIED}}', lastVerified)
    .replace('{{HUB_BREADCRUMB_TAIL}}', meta.breadcrumbTail || '')
    .replace('{{HUB_TABLE_HEADING}}', meta.tableHeading)
    .replace('{{HUB_CLICK_CATEGORY}}', meta.clickCategory || 'LLM Providers')
    .replace('{{HUB_SKIP_GATE_CTA}}', meta.skipGate ? `<a class="btn-ghost" href="${escapeHtml(meta.skipGate.href)}">${escapeHtml(meta.skipGate.label)}</a>` : '');

  const hubMeta = {
    title: 'LLM Providers Compared — Free Tiers, Rate Limits & Ease of Signup (2026) | DevCheap',
    metaDesc: `${providers.length} LLM, image, speech & embedding API providers ranked by ease of signup — no credit card and no KYC paths flagged. Free-tier value, RPM rate limits, context windows, OpenRouter alternatives, and signup gates (card, phone, KYC, captcha) for each.`,
    h1: 'LLM Providers, ranked by how fast you get a key',
    intro: `Most "free" LLM APIs make you fight a Cloudflare challenge, hand over a credit card, or pass KYC before you get a key. We ranked ${providers.length} providers by an Ease score — how fast you actually reach your first API call with just an email. Filter by gate, type, or free-tier rate limits and skip the ones that waste your afternoon.`,
    canonical: 'https://devcheap.click/llm-providers/',
    jsonName: 'LLM Providers — Ranked by How Easy They Are to Use (Free Tiers, Rate Limits, Gates)',
    jsonDesc: 'A directory of LLM, image, speech, and embedding API providers ranked by an Ease score (how fast you get an API key with just email), with free-tier value, rate limits, and signup gates.',
    breadcrumbTail: '',
    tableHeading: '<h2 class="hub-section-title" id="all-providers">All providers, ranked by Ease score</h2>',
    clickCategory: 'LLM Providers',
    skipGate: { href: '/llm-providers/no-credit-card/', label: 'Skip the gate: no-card APIs →' }
  };
  await fs.writeFile(path.join(hubDir, 'index.html'), buildHtml(providers, hubMeta), 'utf-8');
  console.log(`✅ Generated LLM Providers hub with ${providers.length} providers at /llm-providers/`);

  const subPages = [
    {
      slug: 'no-credit-card',
      name: 'No Credit Card',
      filter: (p) => !p.gates.includes('card'),
      title: 'LLM & AI APIs With No Credit Card — Free Tiers, No Billing (2026) | DevCheap',
      metaDesc: 'Free LLM, image, speech, and embedding APIs that need no credit card — just an email. Ranked by Ease score with free-tier value and rate limits for each.',
      h1: 'Free LLM & AI APIs with no credit card',
      intro: 'Every provider below issues a key with just an email — no billing, no $0 pre-auth hold. We filtered the full directory down to the zero-card set so you can start building today.',
      jsonName: 'No-Credit-Card LLM & AI APIs — Ranked by Ease',
      jsonDesc: 'Free LLM, image, speech, and embedding API providers that require no credit card, ranked by Ease score.',
      tableHeading: '<h2 class="hub-section-title" id="no-card">No-credit-card providers, ranked by Ease score</h2>',
      clickCategory: 'LLM Providers / No Credit Card',
      skipGate: { href: '/llm-providers/', label: 'Browse all providers →' }
    },
    {
      slug: 'media-apis',
      name: 'Image, Speech & Embedding APIs',
      filter: (p) => ['Image', 'Speech', 'Embeddings'].includes(p.type),
      title: 'Free Image, Speech & Embedding APIs (No-Card Options) 2026 | DevCheap',
      metaDesc: 'Free image generation, speech-to-text, text-to-speech, and embedding APIs ranked by Ease score. No credit card options flagged for each provider.',
      h1: 'Free image, speech & embedding APIs',
      intro: 'Not every AI call is a chat completion. This slice ranks the image, speech, and embedding providers from the directory by how fast you get a key — with no-card options flagged.',
      jsonName: 'Free Image, Speech & Embedding APIs — Ranked by Ease',
      jsonDesc: 'Free image, speech, and embedding API providers ranked by Ease score, with no-credit-card options flagged.',
      tableHeading: '<h2 class="hub-section-title" id="media">Image, speech & embedding APIs, ranked by Ease score</h2>',
      clickCategory: 'LLM Providers / Media APIs',
      skipGate: { href: '/llm-providers/no-credit-card/', label: 'Skip the gate: no-card APIs →' }
    },
    {
      slug: 'openrouter-alternatives',
      name: 'OpenRouter Alternatives',
      filter: (p) => p.type === 'LLM-Gateway',
      title: 'OpenRouter Alternatives — 40+ LLM Gateways With Free Tiers (2026) | DevCheap',
      metaDesc: 'OpenRouter is not the only LLM gateway. Compare 40+ alternatives — one API key, many models, each with a free tier. Ranked by Ease score and free-tier value.',
      h1: 'OpenRouter alternatives: one key, many models',
      intro: 'OpenRouter puts 25+ free models behind one key. These gateways do the same — and several add their own free tiers. Ranked by how fast you get a working key.',
      jsonName: 'OpenRouter Alternatives — LLM Gateways Ranked by Ease',
      jsonDesc: 'LLM gateway providers (OpenRouter alternatives) ranked by Ease score, each with a free tier.',
      tableHeading: '<h2 class="hub-section-title" id="gateways">LLM gateways (OpenRouter alternatives), ranked by Ease score</h2>',
      clickCategory: 'LLM Providers / OpenRouter Alternatives',
      skipGate: { href: '/llm-providers/no-credit-card/', label: 'Skip the gate: no-card APIs →' }
    }
  ];

  for (const sub of subPages) {
    const list = providers.filter(sub.filter);
    const meta = { ...sub, canonical: `https://devcheap.click/llm-providers/${sub.slug}/`, breadcrumbTail: ` <span class="sep">/</span><span>${sub.name}</span>` };
    const dir = path.join(hubDir, sub.slug);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'index.html'), buildHtml(list, meta), 'utf-8');
    console.log(`✅ Generated LLM sub-page /llm-providers/${sub.slug}/ with ${list.length} providers`);
  }
}

async function generateStartupProgramsPage(ROOT_DIR, deals) {
  const buckets = {
    startup: deals.filter(d => d.requiresProgram === 'startup'),
    student: deals.filter(d => d.requiresProgram === 'student'),
    accelerator: deals.filter(d => d.requiresProgram === 'accelerator'),
  };
  const total = buckets.startup.length + buckets.student.length + buckets.accelerator.length;
  const today = new Date().toISOString().slice(0, 10);
  const url = 'https://devcheap.click/startup-programs/';
  const title = 'Startup Programs & Credits for Developers — Verified $1K–$350K+ in Cloud, AI & Infra';
  const desc = `${total} verified startup, student, and accelerator programs for developers: AWS Activate, Google Cloud for Startups, Microsoft for Startups, Anthropic, OpenAI, and more. Each card is honest about who qualifies.`;

  const sectionHTML = (key, heading, blurb, emptyMsg) => {
    const list = buckets[key];
    const body = list.length
      ? `<div class="sp-grid">${list.map(d => renderDealCard(d, true)).join('\n')}</div>`
      : `<p class="sp-empty">${emptyMsg}</p>`;
    return `<section class="sp-section" id="${key}">
      <h2 class="section-title">${heading}</h2>
      <p class="sp-blurb">${blurb}</p>
      ${body}
    </section>`;
  };

  const startupSection = sectionHTML(
    'startup',
    'Startup programs',
    'Credits and free tiers for qualifying early-stage startups. Most require being a registered, funded, or formally-incorporated company (YC, VC, or accelerator affiliation opens the bigger tiers).',
    ''
  );
  const studentSection = sectionHTML(
    'student',
    'Student programs',
    'Deals that require verified student status (typically a .edu email or GitHub Student Developer Pack).',
    'No student-only deals in the directory right now. For general student perks, see the GitHub Student Developer Pack.'
  );
  const acceleratorSection = sectionHTML(
    'accelerator',
    'Accelerator-exclusive',
    'Deals gated to current members or alumni of a named accelerator (e.g. Y Combinator).',
    ''
  );

  const itemList = [
    ...buckets.startup,
    ...buckets.student,
    ...buckets.accelerator,
  ].map((d, i) => ({
    '@type': 'ListItem',
    position: i + 1,
    name: d.name,
    url: `https://devcheap.click/deals/${d.id}/`
  }));

  const jsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': ['CollectionPage', 'ItemList'],
    name: title,
    description: desc,
    url: url,
    numberOfItems: total,
    itemListElement: itemList,
    isPartOf: { '@id': 'https://devcheap.click/#website' },
    breadcrumb: {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://devcheap.click/' },
        { '@type': 'ListItem', position: 2, name: 'Startup programs', item: url }
      ]
    }
  });

  const html = `<!DOCTYPE html>
<html lang="en-US">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(desc)}">
  <link rel="canonical" href="${url}">
  <link rel="icon" type="image/svg+xml" href="/favicon.svg">
  <meta property="og:title" content="${escapeHtml(title)}">
  <meta property="og:description" content="${escapeHtml(desc)}">
  <meta property="og:type" content="website">
  <meta property="og:url" content="${url}">
  <meta property="og:site_name" content="DevCheap">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="stylesheet" href="/css/style.css">
  <script type="application/ld+json">${jsonLd}</script>
  <style>
    .sp-hero { padding: 56px 24px 24px; max-width: 1100px; margin: 0 auto; }
    .sp-hero h1 { font-size: 30px; line-height: 1.2; margin: 0 0 12px; color: var(--text); letter-spacing: -0.6px; }
    .sp-hero p { font-size: 15px; color: var(--text-secondary); margin: 0 0 8px; max-width: 720px; line-height: 1.6; }
    .sp-meta { font-size: 12px; color: var(--text-tertiary); font-family: var(--font-mono); margin-top: 12px; }
    .sp-section { padding: 32px 24px; max-width: 1100px; margin: 0 auto; border-top: 1px solid var(--border); }
    .sp-section .section-title { font-size: 22px; margin: 0 0 8px; }
    .sp-blurb { font-size: 14px; color: var(--text-secondary); margin: 0 0 20px; max-width: 760px; line-height: 1.6; }
    .sp-grid { display: grid; grid-template-columns: 1fr; gap: 16px; }
    @media (min-width: 700px) { .sp-grid { grid-template-columns: 1fr 1fr; } }
    @media (min-width: 1000px) { .sp-grid { grid-template-columns: 1fr 1fr 1fr; } }
    .sp-empty { font-size: 14px; color: var(--text-tertiary); padding: 16px 0; }
    .sp-back { padding: 24px; max-width: 1100px; margin: 0 auto; font-size: 14px; }
  </style>
</head>
<body>
  <header class="sp-hero">
    <p style="font-size:12px;letter-spacing:0.6px;color:var(--text-tertiary);text-transform:uppercase;margin:0 0 8px;">DevCheap</p>
    <h1>Startup programs &amp; credits for developers</h1>
    <p>${total} verified programs from AWS, Google Cloud, Microsoft, Anthropic, OpenAI, Cloudflare, and 35+ more. Each deal card is honest about who qualifies &mdash; we do not pretend a startup-gated credit is open to everyone.</p>
    <p>Comparing LLM API providers for your stack? See the <a href="/llm-providers/">LLM Providers directory</a> (168 providers ranked by how fast you get a key).</p>
    <p class="sp-meta">Last verified ${today}</p>
  </header>
  <main>
    ${startupSection}
    ${studentSection}
    ${acceleratorSection}
  </main>
  <p class="sp-back"><a href="/">&larr; Back to all deals</a></p>
</body>
</html>`;

  const outDir = path.join(ROOT_DIR, 'startup-programs');
  await fs.mkdir(outDir, { recursive: true });
  await fs.writeFile(path.join(outDir, 'index.html'), html, 'utf-8');
  console.log(`✅ Generated /startup-programs/ with ${total} program-only deals (${buckets.startup.length} startup, ${buckets.student.length} student, ${buckets.accelerator.length} accelerator)`);
}

async function main() {
  console.log('🏁 Starting build process...');

  // 1. Load Deals Data
  const rawData = await fs.readFile(DEALS_PATH, 'utf-8').then(s => s.replace(/^\uFEFF/, ''));
  const deals = rawData
    .split('\n')
    .filter(line => line.trim())
    .map(line => JSON.parse(line));
  
  deals.sort((a, b) => a.name.localeCompare(b.name));

const totalDeals = deals.length;
const categories = [...new Set(deals.map(d => d.category))].sort();
const totalCategories = categories.length;

const dealLastMod = getFileLastMod(DEALS_PATH);

  console.log(`📊 Loaded ${totalDeals} deals across ${totalCategories} categories. <~deals>`);

  // Load LLM Providers hub deal ids for reciprocal internal links (Dharmesh: tighten the web)
  let llmHubDealIds = new Set();
  try {
    const llmRaw = await fs.readFile(path.join(ROOT_DIR, 'data', 'llm-providers.json'), 'utf-8');
    llmHubDealIds = new Set(JSON.parse(llmRaw).map((p) => p.dealId).filter(Boolean));
  } catch {}

  // 2. Pre-render Main index.html
  let indexHtml = await fs.readFile(INDEX_PATH, 'utf-8');

  indexHtml = indexHtml.replace(
    /<span class="hero-stat-num" id="stat-deals" data-prefix="">.*?<\/span>/,
    `<span class="hero-stat-num" id="stat-deals" data-prefix="">${totalDeals}</span>`
  );
  indexHtml = indexHtml.replace(
    /<span class="hero-stat-num" id="stat-categories" data-prefix="">.*?<\/span>/,
    `<span class="hero-stat-num" id="stat-categories" data-prefix="">${totalCategories}</span>`
  );
  indexHtml = indexHtml.replace(
    /<span class="hero-stat-num" id="stat-partners" data-prefix="">.*?<\/span>/,
    `<span class="hero-stat-num" id="stat-partners" data-prefix="">${totalDeals}</span>`
  );
  indexHtml = indexHtml.replace(
    /<p id="deals-count"[^>]*>.*?<\/p>/,
    `<p id="deals-count" class="results-info" aria-live="polite">${totalDeals} active deals</p>`
  );

const categoryDisplayMap = {
  'hosting & cloud': 'Hosting & Cloud',
  'database': 'Database',
  'apis & email': 'APIs & Email',
  'apis & payments': 'APIs & Payments',
  'apis & search': 'APIs & Search',
  'ai & llm': 'AI & LLM',
  'auth': 'Auth',
  'developer tools': 'Developer Tools',
  'monitoring': 'Monitoring',
  'domains & hosting': 'Domains & Hosting',
  'storage & cloud': 'Storage & Cloud',
  'security': 'Security',
  'productivity': 'Productivity',
  'seo': 'SEO',
  'ai': 'AI',
  'social media': 'Social Media',
  'customer support': 'Customer Support',
  'sales & marketing': 'Sales & Marketing',
  'services': 'Services',
  'design & collaboration': 'Design & Collaboration',
  'web analytics': 'Web Analytics',
  'media & images': 'Media & Images',
  'ci/cd': 'CI/CD',
  'testing & qa': 'Testing & QA',
};

const allBtn = '<button type="button" class="cat-btn active" data-cat="all" role="tab" aria-selected="true">All</button>';

const added = new Set();
const categoryButtons = [
  allBtn,
  ...Object.entries(categoryDisplayMap)
    .filter(([slug, _]) => categories.some(c => c.toLowerCase() === slug))
    .map(([slug, label]) => {
      added.add(slug);
      return `<button type="button" class="cat-btn" data-cat="${escapeHtml(slug)}" role="tab" aria-selected="false">${escapeHtml(label)}</button>`;
    }),
  ...categories
    .filter(cat => !added.has(cat.toLowerCase()))
    .sort()
    .map(cat => `<button type="button" class="cat-btn" data-cat="${escapeHtml(cat.toLowerCase())}" role="tab" aria-selected="false">${escapeHtml(cat)}</button>`)
];

 indexHtml = indexHtml.replace(
   new RegExp('<div class="categories" id="categories-container" role="tablist">[\\s\\S]*?<\\/div>', 's'),
   `<div class="categories" id="categories-container" role="tablist">\n ${categoryButtons.join('\n ')}\n </div>`
 );

  // Render featured deal cards for SEO (rating >= 8.0 or has_affiliate)
  // Program-only deals (startup/student/accelerator) are excluded from the
  // default homepage featured set; they live on /startup-programs/.
  const featuredDeals = deals.filter(deal => {
    if (deal.requiresProgram) return false;
    if (deal.has_affiliate) return true;
    if (deal.expires && new Date(deal.expires).getTime() < Date.now()) return false;
    const r = typeof deal.rating === 'number' ? deal.rating : 0;
    return r >= FEATURED_RATING_MIN;
  });
  const featuredCards = featuredDeals.map(d => renderDealCard(d)).join('\n');
  indexHtml = indexHtml.replace('{{DEAL_CARDS}}', featuredCards);

  // Top Picks: 6 hand-curated deals for the homepage hero strip.
  // Selection rules:
  //   1. Pin the "minimax-week" deal while it is still active (campaign ends 2026-09-06).
  //   2. Fill remaining slots with active, high-rated affiliate deals.
  //   3. If fewer than 6 affiliate deals qualify, top up with highest-rated non-affiliate.
  //   4. Cap at 6.
  const TOP_PICKS_LIMIT = 6;
  const isActive = (deal) => !deal.expires || new Date(deal.expires).getTime() >= Date.now();
  const topPicksPicks = [];
  const topPicksUsed = new Set();
  const pinned = featuredDeals.find(d => d.id === 'minimax-week' && isActive(d));
  if (pinned) {
    topPicksPicks.push(pinned);
    topPicksUsed.add(pinned.id);
  }
  const affiliatePool = featuredDeals
    .filter(d => d.has_affiliate && isActive(d) && !topPicksUsed.has(d.id))
    .sort((a, b) => (b.rating || 0) - (a.rating || 0));
  for (const d of affiliatePool) {
    if (topPicksPicks.length >= TOP_PICKS_LIMIT) break;
    topPicksPicks.push(d);
    topPicksUsed.add(d.id);
  }
  if (topPicksPicks.length < TOP_PICKS_LIMIT) {
    const topupPool = featuredDeals
      .filter(d => isActive(d) && !topPicksUsed.has(d.id))
      .sort((a, b) => (b.rating || 0) - (a.rating || 0));
    for (const d of topupPool) {
      if (topPicksPicks.length >= TOP_PICKS_LIMIT) break;
      topPicksPicks.push(d);
      topPicksUsed.add(d.id);
    }
  }
  const topPicksCards = topPicksPicks.map(d => renderTopPickCard(d)).join('\n');
  indexHtml = indexHtml.replace('{{TOP_PICKS}}', topPicksCards);

  // Update How It Works section counts
  indexHtml = indexHtml.replace(
    /<span id="how-it-works-count">.*?<\/span>/,
    `<span id="how-it-works-count">${totalDeals}</span>`
  );
  indexHtml = indexHtml.replace(
    /<span id="how-it-works-cats">.*?<\/span>/,
    `<span id="how-it-works-cats">${totalCategories}</span>`
  );
  await fs.writeFile(INDEX_PATH, indexHtml, 'utf-8');
console.log('✅ Main index.html updated.');

// 3. Generate Deal Detail Pages
  const detailTemplate = await fs.readFile(TEMPLATE_PATH, 'utf-8');
  await fs.mkdir(DEALS_DIR, { recursive: true });

  // Load FAQ data for injection
  const dealFaqData = await loadDealFaqs();

  // Remove orphaned per-deal directories (deal removed from deals.jsonl but page left on disk)
  const validIds = new Set(deals.map(d => d.id));
  const existingDirs = await fs.readdir(DEALS_DIR, { withFileTypes: true });
  const removalPromises = existingDirs
    .filter(entry => entry.isDirectory() && !validIds.has(entry.name))
    .map(async (entry) => {
      await fs.rm(path.join(DEALS_DIR, entry.name), { recursive: true, force: true });
      console.log(`🗑️  Removed orphaned deal directory: deals/${entry.name}/`);
    });
  await Promise.all(removalPromises);

  // 🚀 OPTIMIZATION 2: Parallelize page generation with Promise.all
  const generatePagePromises = deals.map(async (deal) => {
    const dealDir = path.join(DEALS_DIR, deal.id);
    await fs.mkdir(dealDir, { recursive: true });

    const tagsHTML = deal.tags ? deal.tags.split(',').map(tag =>
      `<span class="detail-tag">${escapeHtml(tag.trim())}</span>`
    ).join('') : '';

    const isRecommended = deal.tags && deal.tags.toLowerCase().includes('recommended');
    const recommendedBadge = isRecommended ? `<span class="deal-card-badge-recommended" style="margin-bottom:0;margin-right:12px"><svg class="icon icon-star" width="12" height="12"><use href="/images/icons.svg#icon-star"/></svg> Recommended</span>` : '';
    
    const isSpotlight = deal.tags && deal.tags.toLowerCase().includes('spotlight');
    const spotlightBadge = isSpotlight ? `<span class="deal-card-badge-spotlight" style="margin-bottom:0"><svg class="icon icon-spotlight" width="12" height="12"><use href="/images/icons.svg#icon-spotlight"/></svg> Spotlight</span>` : '';
    
    const badgesRow = `${recommendedBadge}${spotlightBadge}`;

    const trackedUrl = buildTrackedUrl(deal);
    const claimButton = `<a href="${trackedUrl}" target="_blank" rel="noopener noreferrer" class="sidebar-btn sidebar-btn-primary" aria-label="Claim ${escapeHtml(deal.name)} deal - opens in new tab">Claim Deal</a>`;

    const noCodeRequired = isNoCodeRequired(deal);
    const isPromoAutomatic = deal.code.toLowerCase().includes('automatic') || deal.code.toLowerCase().includes('link') || noCodeRequired;
    const couponButton = isPromoAutomatic
      ? `<button class="sidebar-btn sidebar-btn-secondary" style="opacity:0.5;cursor:default" disabled aria-label="${escapeHtml(deal.name)} ${noCodeRequired ? 'requires no promo code' : 'discount is automatic, no code needed'}"><svg class="icon icon-chat" width="14" height="14"><use href="/images/icons.svg#icon-chat"/></svg> ${noCodeRequired ? 'No Promo Code Required' : 'Automatic Discount'}</button>`
      : `<button id="copy-coupon-btn" class="sidebar-btn sidebar-btn-secondary" data-code="${escapeHtml(deal.code)}" aria-label="Copy coupon code ${escapeHtml(deal.code)} for ${escapeHtml(deal.name)}"><svg class="icon icon-copy" width="14" height="14"><use href="/images/icons.svg#icon-copy"/></svg> Copy Coupon (${escapeHtml(deal.code)})</button>`;

    let related = deals.filter(d => d.category === deal.category && d.id !== deal.id);
    if (related.length < 3) {
      const extra = deals.filter(d => d.category !== deal.category && d.id !== deal.id);
      related = [...related, ...extra].slice(0, 3);
    } else {
      related = related.slice(0, 3);
    }
    const relatedHtml = related.map(r => renderDealCard(r, true)).join('\n');

    const breadcrumbJson = {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      "itemListElement": [
        { "@type": "ListItem", "position": 1, "name": "Home", "item": "https://devcheap.click/" },
        { "@type": "ListItem", "position": 2, "name": deal.category, "item": `https://devcheap.click/?category=${encodeURIComponent(deal.category.toLowerCase())}` },
        { "@type": "ListItem", "position": 3, "name": deal.name, "item": `https://devcheap.click/deals/${deal.id}/` }
      ]
    };
    const breadcrumbJsonHtml = `<script type="application/ld+json">\n${JSON.stringify(breadcrumbJson, null, 2)}\n</script>`;

const { price, priceCurrency } = getDealOfferPrice(deal);
const productJson = {
  "@context": "https://schema.org",
  "@type": "Product",
  "name": deal.name,
  "description": deal.desc,
  "image": "https://devcheap.click/images/og-image.svg",
  "dateModified": dealLastMod,
  "offers": {
    "@type": "Offer",
    "price": price,
    "priceCurrency": priceCurrency,
    "availability": deal.expires ? "https://schema.org/LimitedAvailability" : "https://schema.org/InStock",
    "description": deal.deal,
    "url": `https://devcheap.click/deals/${deal.id}/`
  }
};
    const productJsonHtml = `<script type="application/ld+json">\n${JSON.stringify(productJson, null, 2)}\n</script>`;

    // Generate per-deal FAQ content
    const dealFaqHtml = generateDealFaqHtml(deal, dealFaqData);
    const dealFaqJsonld = generateDealFaqJsonld(deal, dealFaqData);

    const dealNameEncoded = encodeURIComponent(deal.name);
    const dealDescEncoded = encodeURIComponent(deal.desc.substring(0, 120));

    const llmHubLinkHtml = llmHubDealIds.has(deal.id)
      ? `<p style="margin-top:18px;font-size:13.5px;color:var(--text-secondary)">This provider is also in our <a href="/llm-providers/">LLM Providers directory</a> — 168 APIs ranked by how fast you get a key, with free-tier rate limits and gate analysis.</p>`
      : '';

    let populated = detailTemplate
      .replace(/{{DEAL_ID}}/g, escapeHtml(deal.id))
      .replace(/{{DEAL_NAME}}/g, escapeHtml(deal.name))
      .replace(/{{DEAL_NAME_ENCODED}}/g, dealNameEncoded)
      .replace(/{{DEAL_OFFER}}/g, escapeHtml(sanitizeDealValue(deal.deal)))
      .replace(/{{DEAL_DESC}}/g, escapeHtml(deal.desc))
      .replace(/{{DEAL_DESC_ENCODED}}/g, dealDescEncoded)
      .replace(/{{DEAL_WHY}}/g, escapeHtml(deal.why || ''))
      .replace(/{{DEAL_CATEGORY}}/g, escapeHtml(deal.category))
      .replace(/{{DEAL_CATEGORY_SLUG}}/g, escapeHtml(deal.category.toLowerCase()))
      .replace(/{{DEAL_CATEGORY_ENCODED}}/g, encodeURIComponent(deal.category.toLowerCase()))
      .replace(/{{DEAL_BADGES}}/g, badgesRow)
      .replace(/{{DEAL_EXPIRES}}/g, escapeHtml(deal.expires || 'No Expiry'))
      .replace(/{{DEAL_TAGS}}/g, tagsHTML)
      .replace(/{{DEAL_CLAIM_BUTTON}}/g, claimButton)
      .replace(/{{DEAL_COUPON_BUTTON}}/g, couponButton)
      .replace(/{{RELATED_DEALS}}/g, relatedHtml)
      .replace(/{{BREADCRUMB_JSONLD}}/g, breadcrumbJsonHtml)
      .replace(/{{PRODUCT_JSONLD}}/g, productJsonHtml)
      .replace(/{{DEAL_FAQ_HTML}}/g, dealFaqHtml)
      .replace(/{{DEAL_FAQ_JSONLD}}/g, dealFaqJsonld)
      .replace('{{LLM_HUB_LINK}}', llmHubLinkHtml)
      .replace('{{AFFILIATE_DISCLOSURE}}', deal.has_affiliate ? renderAffiliateDisclosure() : '');

    // This await happens inside the mapped function context concurrently
    await fs.writeFile(path.join(dealDir, 'index.html'), populated, 'utf-8');
  });

  // Execute all page generation promises simultaneously
  await Promise.all(generatePagePromises);
  
  console.log(`✅ Generated ${totalDeals} deal detail pages under /deals/[id]/index.html`);

  // 4. Generate Redirect Pages
  await generateRedirectPages(ROOT_DIR, deals);

  // 5. Generate Category SEO Pages
  await generateCategoryPages(ROOT_DIR, deals);

  // 5b. Generate Alternatives Pages
  await generateAlternativePages(ROOT_DIR, deals);

  // 6. Generate sitemap.xml
  const sitemapPath = path.join(ROOT_DIR, 'sitemap.xml');
  const today = new Date().toISOString().split('T')[0];
  
  // Fetch file date ONCE (Optimization 1 executed)
  const globalLastMod = getFileLastMod('data/deals.jsonl');

  let sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n`;
  sitemapXml += `<url>\n  <loc>https://devcheap.click/</loc>\n  <lastmod>${today}</lastmod>\n  <changefreq>weekly</changefreq>\n  <priority>1.0</priority>\n</url>\n`;

  for (const deal of deals) {
    if (!deal.url) continue;
    sitemapXml += `<url>\n  <loc>https://devcheap.click/deals/${deal.id}/</loc>\n  <lastmod>${globalLastMod}</lastmod>\n  <changefreq>weekly</changefreq>\n  <priority>0.8</priority>\n</url>\n`;
    sitemapXml += `<url>\n  <loc>https://devcheap.click/r/${deal.id}/</loc>\n  <lastmod>${globalLastMod}</lastmod>\n  <changefreq>weekly</changefreq>\n  <priority>0.5</priority>\n</url>\n`;
  }

  // Add category SEO pages to sitemap
  const cats = [...new Set(deals.map(d => d.category))].sort();
  for (const cat of cats) {
    const slug = categorySlug(cat);
    sitemapXml += `<url>\n  <loc>https://devcheap.click/category/${slug}/</loc>\n  <lastmod>${globalLastMod}</lastmod>\n  <changefreq>weekly</changefreq>\n  <priority>0.7</priority>\n</url>\n`;
  }

  // Add alternatives pages to sitemap
  const altSlugs = computeAlternativeSlugs(deals);
  for (const deal of deals) {
    const slug = altSlugs.get(deal.id);
    sitemapXml += `<url>\n  <loc>https://devcheap.click/alternatives/${slug}/</loc>\n  <lastmod>${globalLastMod}</lastmod>\n  <changefreq>weekly</changefreq>\n  <priority>0.6</priority>\n</url>\n`;
  }

  // Add aggregate article pages to sitemap
  const articleSlugs = ['best-free-cloud-credits', 'best-free-ai-apis', 'how-to-pick-free-llm-api', 'free-developer-tools-2026', 'startup-credit-programs', 'best-lifetime-deals-developers', 'saas-zero-budget', 'auth-database-setup', 'ai-feature-cheap'];
  for (const slug of articleSlugs) {
    sitemapXml += `<url>\n  <loc>https://devcheap.click/articles/${slug}/</loc>\n  <lastmod>${today}</lastmod>\n  <changefreq>monthly</changefreq>\n  <priority>0.6</priority>\n</url>\n`;
  }

  // Add legal/affiliate disclosure page
  sitemapXml += `<url>\n  <loc>https://devcheap.click/disclosure/</loc>\n  <lastmod>${today}</lastmod>\n  <changefreq>monthly</changefreq>\n  <priority>0.3</priority>\n</url>\n`;

  // Add LLM Providers directory hub
  sitemapXml += `<url>\n  <loc>https://devcheap.click/llm-providers/</loc>\n  <lastmod>${today}</lastmod>\n  <changefreq>weekly</changefreq>\n  <priority>0.7</priority>\n</url>\n`;
  // Add LLM Providers sub-pages (filtered slices)
  for (const slug of ['no-credit-card', 'media-apis', 'openrouter-alternatives']) {
    sitemapXml += `<url>\n  <loc>https://devcheap.click/llm-providers/${slug}/</loc>\n  <lastmod>${today}</lastmod>\n  <changefreq>weekly</changefreq>\n  <priority>0.6</priority>\n</url>\n`;
  }

  sitemapXml += `<url>\n  <loc>https://devcheap.click/startup-programs/</loc>\n  <lastmod>${today}</lastmod>\n  <changefreq>weekly</changefreq>\n  <priority>0.7</priority>\n</url>\n`;
  sitemapXml += `</urlset>\n`;
  await fs.writeFile(sitemapPath, sitemapXml, 'utf-8');

  // 6. Generate sitemap_index.xml
  const sitemapIndexPath = path.join(ROOT_DIR, 'sitemap_index.xml');
  const sitemapIndexXml = `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n<sitemap>\n  <loc>https://devcheap.click/sitemap.xml</loc>\n  <lastmod>${today}</lastmod>\n</sitemap>\n</sitemapindex>\n`;
  await fs.writeFile(sitemapIndexPath, sitemapIndexXml, 'utf-8');
  
  console.log('✅ Generated sitemap.xml with all deal detail and redirect pages.');
  console.log('✅ Generated sitemap_index.xml.');

  // 7. Generate archive.html — low-value deals kept linkable but off the homepage
  await generateArchive(ROOT_DIR, deals, getFileLastMod);

  // 8. Generate aggregate "best of" article pages
  await generateAggregatePages(ROOT_DIR, deals);

  // 8b. Generate LLM Providers directory hub
  await generateLlmProviderPages(ROOT_DIR);

  // 8c. Generate startup programs landing page
  await generateStartupProgramsPage(ROOT_DIR, deals);

  console.log('✨ Build complete! Time to deploy.');
}

main().catch(err => {
  console.error('❌ Build failed:', err);
  process.exit(1);
});
