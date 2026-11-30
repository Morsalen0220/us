import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { db, getAllSettings, safeJsonParse } from '../db/database.js';
import { SITE_URL, UPLOAD_DIR } from '../config.js';

const DEVTO_API_BASE = 'https://dev.to/api';

const CATEGORY_DEVTO_TAG_MAP = {
  ai: 'ai',
  'tech-news': 'tech',
  gadgets: 'hardware',
  'software-apps': 'software',
  cybersecurity: 'security',
  gaming: 'gaming',
  'reviews-comparisons': 'productivity',
  'how-to': 'tutorial',
  'future-tech': 'science',
  'cloud-dev': 'webdev'
};

const KEYWORD_TAG_SYNONYMS = {
  artificialintelligence: 'ai',
  chatgpt: 'ai',
  gemini: 'ai',
  claude: 'ai',
  windows11: 'windows',
  windows10: 'windows',
  macos: 'mac',
  cybersecurity: 'security',
  infosec: 'security',
  howto: 'tutorial',
  guide: 'tutorial',
  troubleshooting: 'tutorial',
  webdevelopment: 'webdev',
  cloudcomputing: 'cloud'
};

const OFF_TOPIC_RE = /\b(today show|baylor football|college football|nfl draft|nba Finals|coach hire|horoscope|celebrity gossip|royal family)\b/i;
const TECH_SIGNAL_RE = /\b(ai|artificial intelligence|software|app|windows|mac|linux|iphone|ios|android|wifi|wi-fi|router|laptop|pc|gpu|nvidia|amd|intel|cloud|api|code|coding|security|passkey|password|hack|breach|data|browser|chrome|gaming|gta|xbox|playstation|steam|stream|streaming|vpn|server|ram|cpu|ssd|tech)\b/i;

export function getDevtoConfig(overrideSettings = null) {
  const settings = overrideSettings || getAllSettings();
  const apiKey = String(settings.devto_api_key || process.env.DEVTO_API_KEY || '').trim();
  const autoPublish = settings.devto_auto_publish !== '0';
  const baseUrl = String(settings.site_url || SITE_URL || 'https://techhavenus.com').trim().replace(/\/+$/, '');
  return {
    apiKey,
    autoPublish,
    baseUrl,
    configured: Boolean(apiKey)
  };
}

export async function testDevtoConnection(apiKey) {
  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey) {
    return { ok: false, error: 'Dev.to API Key is empty.' };
  }
  try {
    const res = await fetch(`${DEVTO_API_BASE}/users/me`, {
      method: 'GET',
      headers: {
        'api-key': cleanKey,
        Accept: 'application/vnd.forem.api-v1+json',
        'User-Agent': 'TechHavenUS-CMS/2.0'
      },
      signal: AbortSignal.timeout(10_000)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: data?.error || `Dev.to HTTP ${res.status}` };
    }
    return {
      ok: true,
      username: data.username || '',
      name: data.name || ''
    };
  } catch (err) {
    return { ok: false, error: err.message || 'Could not reach Dev.to API' };
  }
}

export function buildDevtoTags(post, categorySlug = '') {
  const out = [];
  const addTag = (raw) => {
    if (!raw || out.length >= 4) return;
    let cleaned = String(raw).toLowerCase().replace(/[^a-z0-9]/g, '');
    if (KEYWORD_TAG_SYNONYMS[cleaned]) {
      cleaned = KEYWORD_TAG_SYNONYMS[cleaned];
    }
    cleaned = cleaned.slice(0, 24);
    if (cleaned.length >= 2 && !out.includes(cleaned)) {
      out.push(cleaned);
    }
  };

  if (categorySlug && CATEGORY_DEVTO_TAG_MAP[categorySlug]) {
    addTag(CATEGORY_DEVTO_TAG_MAP[categorySlug]);
  }

  const rawMetaTags = String(post.meta_tags || '').split(',');
  for (const t of rawMetaTags) {
    const trimmed = t.trim();
    if (!trimmed) continue;
    // Prefer concise 1-2 word tags for Dev.to readability
    const words = trimmed.split(/\s+/).filter(Boolean);
    if (words.length <= 2) {
      addTag(trimmed);
    } else {
      addTag(words[0]);
    }
  }

  if (out.length === 0) {
    addTag('tech');
    addTag('tutorial');
  }
  return out.slice(0, 4);
}

export function absolutizeMarkdownForDevto(md, baseUrl) {
  const base = String(baseUrl || 'https://techhavenus.com').replace(/\/+$/, '');
  let text = String(md || '').trim();
  if (!text) return '';

  // Convert {{youtube:URL}} shortcode to Dev.to Liquid embed
  text = text.replace(/\{\{youtube:([^}\s]+)\}\}/gi, (_, url) => `\n{% embed ${url.trim()} %}\n`);

  // Convert relative image and link paths (/uploads/..., /article/..., /category/...) to absolute URLs
  text = text.replace(/(!?\[[^\]]*\]\()\/(?!\/)([^)\s]+)/g, (_, prefix, relPath) => `${prefix}${base}/${relPath}`);

  return text.trim();
}

export function extractSmartDevtoHook(post) {
  const rawMd = String(post.content_md || '').replace(/\r\n/g, '\n').trim();
  const takeaways = safeJsonParse(post.key_takeaways_json, []);

  // Split markdown by H2 headings (## ...)
  const lines = rawMd.split('\n');
  const introLines = [];
  const h2Sections = [];
  let currentH2 = null;

  for (const line of lines) {
    const h2Match = line.match(/^##\s+(.+)$/);
    if (h2Match) {
      if (currentH2) h2Sections.push(currentH2);
      currentH2 = { heading: h2Match[1].trim(), bodyLines: [] };
    } else if (currentH2) {
      currentH2.bodyLines.push(line);
    } else {
      introLines.push(line);
    }
  }
  if (currentH2) h2Sections.push(currentH2);

  const hookParts = [];
  const introText = introLines.join('\n').trim();
  if (introText) {
    hookParts.push(introText);
  } else if (post.subtitle || post.excerpt) {
    hookParts.push(post.subtitle || post.excerpt);
  }

  if (Array.isArray(takeaways) && takeaways.length > 0) {
    hookParts.push(
      '### Key Highlights\n' +
        takeaways
          .slice(0, 4)
          .map((t) => `- ${String(t).trim()}`)
          .join('\n')
    );
  }

  // Include the entire first H2 section to establish high technical value and hook the reader
  if (h2Sections.length > 0) {
    const first = h2Sections[0];
    const firstBody = first.bodyLines.join('\n').trim();
    if (firstBody) {
      hookParts.push(`## ${first.heading}\n\n${firstBody}`);
    }
  }

  // Build curiosity cliffhanger from remaining H2 sections
  const remainingHeadings = h2Sections
    .slice(1)
    .map((s) => s.heading.replace(/\?*$/, '').trim())
    .filter((h) => h && !/^(conclusion|final thoughts|summary|frequently asked questions|faq)$/i.test(h))
    .slice(0, 4);

  let autoCtaHook = '';
  if (remainingHeadings.length > 0) {
    autoCtaHook = `In the full guide on TechHaven US, we cover: ${remainingHeadings.join(' • ')} — plus verified troubleshooting steps and FAQs.`;
  } else {
    autoCtaHook = `Read the complete step-by-step breakdown, comparison details, and verified FAQs in the full guide on TechHaven US.`;
  }

  return {
    hookMd: hookParts.join('\n\n').trim(),
    ctaHook: autoCtaHook
  };
}

function escapeSvgText(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

async function loadPostImageBuffer(featuredImage, baseUrl) {
  const raw = String(featuredImage || '').trim();
  if (!raw) return null;

  if (raw.startsWith('/uploads/')) {
    const filename = path.basename(raw.split('?')[0]);
    const localPath = path.join(UPLOAD_DIR, filename);
    if (fs.existsSync(localPath)) {
      return fs.readFileSync(localPath);
    }
  }

  const fullUrl = raw.startsWith('http') ? raw : `${String(baseUrl || SITE_URL).replace(/\/+$/, '')}${raw.startsWith('/') ? '' : '/'}${raw}`;
  try {
    const res = await fetch(fullUrl, { signal: AbortSignal.timeout(8_000) });
    if (!res.ok) return null;
    const arr = await res.arrayBuffer();
    return Buffer.from(arr);
  } catch {
    return null;
  }
}

export async function generateDevtoCoverPng(post, category = null, settings = {}) {
  const W = 1000;
  const H = 420;
  const cardW = 668;
  const cardH = 376;
  const cardX = Math.round((W - cardW) / 2); // 166
  const cardY = Math.round((H - cardH) / 2); // 22
  const accent = /^#[0-9a-fA-F]{6}$/.test(category?.accent_color || '') ? category.accent_color : '#2563EB';
  const catShort = String(category?.name || 'TECH GUIDE')
    .split('&')[0]
    .trim()
    .toUpperCase()
    .slice(0, 14);

  const cfg = getDevtoConfig(settings);
  const srcBuffer = await loadPostImageBuffer(post.featured_image, cfg.baseUrl);

  if (!srcBuffer) {
    // Fallback pure SVG 1000x420 dark framed card when an article has no featured image
    const safeTitle = escapeSvgText(String(post.meta_title || post.title || 'TechHaven US Guide').slice(0, 68));
    const fallbackSvg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#060B16"/>
      <stop offset="100%" stop-color="#0F172A"/>
    </linearGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#bg)"/>
  <rect x="44" y="28" width="912" height="364" rx="18" fill="#0B1324" stroke="${accent}" stroke-width="2"/>
  <text x="84" y="102" font-family="Inter, Segoe UI, Arial, sans-serif" font-size="16" font-weight="800" fill="#38BDF8" letter-spacing="1.5">TECHHAVEN US • ${escapeSvgText(catShort)}</text>
  <text x="84" y="218" font-family="Inter, Segoe UI, Arial, sans-serif" font-size="38" font-weight="800" fill="#F8FAFC">${safeTitle}</text>
  <text x="84" y="340" font-family="Inter, Segoe UI, Arial, sans-serif" font-size="18" font-weight="700" fill="#93C5FD">Read the complete guide at techhavenus.com</text>
</svg>`;
    return sharp(Buffer.from(fallbackSvg, 'utf8')).png({ compressionLevel: 8 }).toBuffer();
  }

  // 1. Blurred dark ambient background derived from the artwork itself
  const blurredBgBuf = await sharp(srcBuffer)
    .resize(W, H, { fit: 'cover', position: 'centre' })
    .modulate({ brightness: 0.28, saturation: 1.45 })
    .blur(26)
    .png()
    .toBuffer();

  // 2. Backdrop vignette, subtle tech grid, glow aura & card drop-shadow
  const backdropSvg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <radialGradient id="edgeVig" cx="50%" cy="50%" r="72%">
      <stop offset="45%" stop-color="#040812" stop-opacity="0.05"/>
      <stop offset="100%" stop-color="#030712" stop-opacity="0.72"/>
    </radialGradient>
    <radialGradient id="auraL" cx="16%" cy="50%" r="38%">
      <stop offset="0%" stop-color="${accent}" stop-opacity="0.32"/>
      <stop offset="100%" stop-color="${accent}" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="auraR" cx="84%" cy="50%" r="38%">
      <stop offset="0%" stop-color="#38BDF8" stop-opacity="0.28"/>
      <stop offset="100%" stop-color="#38BDF8" stop-opacity="0"/>
    </radialGradient>
    <pattern id="dots" width="18" height="18" patternUnits="userSpaceOnUse">
      <circle cx="2" cy="2" r="1" fill="#94A3B8" fill-opacity="0.14"/>
    </pattern>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#edgeVig)"/>
  <rect width="${W}" height="${H}" fill="url(#dots)"/>
  <rect width="${W}" height="${H}" fill="url(#auraL)"/>
  <rect width="${W}" height="${H}" fill="url(#auraR)"/>
  <rect x="${cardX - 5}" y="${cardY + 6}" width="${cardW + 10}" height="${cardH + 8}" rx="20" fill="#000000" fill-opacity="0.62"/>
</svg>`;

  // 3. Uncropped 16:9 center card with clean rounded corners
  const roundedMaskSvg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${cardW}" height="${cardH}"><rect x="0" y="0" width="${cardW}" height="${cardH}" rx="15" ry="15" fill="#ffffff"/></svg>`,
    'utf8'
  );
  const centerCardBuf = await sharp(srcBuffer)
    .resize(cardW, cardH, { fit: 'contain', background: { r: 8, g: 13, b: 26, alpha: 1 } })
    .composite([{ input: roundedMaskSvg, blend: 'dest-in' }])
    .png()
    .toBuffer();

  // 4. Foreground luminous neon frame + corner HUD brackets + sleek brand & hook pills
  const frameOverlaySvg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="rimGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#38BDF8" stop-opacity="0.95"/>
      <stop offset="50%" stop-color="${accent}" stop-opacity="0.75"/>
      <stop offset="100%" stop-color="#60A5FA" stop-opacity="0.95"/>
    </linearGradient>
    <linearGradient id="ctaGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#2563EB"/>
      <stop offset="100%" stop-color="#0284C7"/>
    </linearGradient>
  </defs>

  <!-- Outer soft glow + crisp inner rim around uncropped image -->
  <rect x="${cardX - 1}" y="${cardY - 1}" width="${cardW + 2}" height="${cardH + 2}" rx="16" fill="none" stroke="url(#rimGrad)" stroke-width="2.2"/>
  <rect x="${cardX + 3}" y="${cardY + 3}" width="${cardW - 6}" height="${cardH - 6}" rx="13" fill="none" stroke="#FFFFFF" stroke-opacity="0.14" stroke-width="1"/>

  <!-- Futuristic corner accents -->
  <path d="M ${cardX - 6} ${cardY + 22} L ${cardX - 6} ${cardY - 6} L ${cardX + 22} ${cardY - 6}" fill="none" stroke="#38BDF8" stroke-width="2.2" stroke-linecap="round"/>
  <path d="M ${cardX + cardW - 22} ${cardY - 6} L ${cardX + cardW + 6} ${cardY - 6} L ${cardX + cardW + 6} ${cardY + 22}" fill="none" stroke="#38BDF8" stroke-width="2.2" stroke-linecap="round"/>
  <path d="M ${cardX - 6} ${cardY + cardH - 22} L ${cardX - 6} ${cardY + cardH + 6} L ${cardX + 22} ${cardY + cardH + 6}" fill="none" stroke="#38BDF8" stroke-width="2.2" stroke-linecap="round"/>
  <path d="M ${cardX + cardW - 22} ${cardY + cardH + 6} L ${cardX + cardW + 6} ${cardY + cardH + 6} L ${cardX + cardW + 6} ${cardY + cardH - 22}" fill="none" stroke="#38BDF8" stroke-width="2.2" stroke-linecap="round"/>

  <!-- Left wing top brand pill -->
  <rect x="16" y="24" width="134" height="30" rx="15" fill="#0B1324" fill-opacity="0.86" stroke="#38BDF8" stroke-opacity="0.45" stroke-width="1.2"/>
  <circle cx="31" cy="39" r="4" fill="#38BDF8"/>
  <text x="42" y="43" font-family="Inter, Segoe UI, DejaVu Sans, Arial, sans-serif" font-size="11" font-weight="800" fill="#F8FAFC" letter-spacing="0.8">TECHHAVEN US</text>

  <!-- Left wing bottom category pill -->
  <rect x="16" y="366" width="134" height="28" rx="14" fill="#0B1324" fill-opacity="0.82" stroke="#475569" stroke-opacity="0.55" stroke-width="1"/>
  <text x="83" y="384" text-anchor="middle" font-family="Inter, Segoe UI, DejaVu Sans, Arial, sans-serif" font-size="10" font-weight="700" fill="#CBD5E1" letter-spacing="0.9">${escapeSvgText(catShort)}</text>

  <!-- Right wing attractive hook CTA card -->
  <rect x="850" y="162" width="134" height="96" rx="14" fill="#0B1324" fill-opacity="0.88" stroke="#38BDF8" stroke-opacity="0.5" stroke-width="1.3"/>
  <text x="917" y="187" text-anchor="middle" font-family="Inter, Segoe UI, DejaVu Sans, Arial, sans-serif" font-size="9.5" font-weight="800" fill="#7DD3FC" letter-spacing="1.1">DEEP-DIVE</text>
  <text x="917" y="203" text-anchor="middle" font-family="Inter, Segoe UI, DejaVu Sans, Arial, sans-serif" font-size="9.5" font-weight="700" fill="#CBD5E1" letter-spacing="0.6">STEP-BY-STEP</text>
  <rect x="862" y="216" width="110" height="30" rx="15" fill="url(#ctaGrad)"/>
  <text x="909" y="235" text-anchor="middle" font-family="Inter, Segoe UI, DejaVu Sans, Arial, sans-serif" font-size="10.5" font-weight="800" fill="#FFFFFF" letter-spacing="0.6">FULL GUIDE</text>
  <path d="M 951 235 L 959 227 M 953 227 L 959 227 L 959 233" fill="none" stroke="#FFFFFF" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

  return sharp(blurredBgBuf)
    .composite([
      { input: Buffer.from(backdropSvg, 'utf8'), left: 0, top: 0 },
      { input: centerCardBuf, left: cardX, top: cardY },
      { input: Buffer.from(frameOverlaySvg, 'utf8'), left: 0, top: 0 }
    ])
    .png({ compressionLevel: 8 })
    .toBuffer();
}

export function buildDevtoArticlePayload(post, categorySlug = '', settings = {}) {
  const cfg = getDevtoConfig(settings);
  const base = cfg.baseUrl;
  const canonicalUrl = `${base}/article/${post.slug}`;
  const trackedUrl = `${canonicalUrl}?utm_source=devto&utm_medium=syndication`;

  const autoExtracted = extractSmartDevtoHook(post);
  const rawHookMd = String(post.devto_hook_md || '').trim() || autoExtracted.hookMd;
  const rawCtaHook = String(post.devto_cta_hook || '').trim() || autoExtracted.ctaHook;

  const cleanHookMd = absolutizeMarkdownForDevto(rawHookMd, base);
  const headline = String(post.meta_title || post.title || '').trim();
  const description = String(post.meta_description || post.excerpt || post.subtitle || '').trim().slice(0, 155);
  const verStamp = String(post.updated_at || post.published_at || '1').replace(/\D/g, '').slice(0, 14) || '1';
  const mainImage = `${base}/devto-cover/${post.slug}.png?v=${verStamp}`;

  const bodyMarkdown = [
    cleanHookMd,
    '',
    '---',
    '',
    '## Continue Reading the Complete Guide',
    '',
    `> **What awaits in the full breakdown:** ${rawCtaHook}`,
    '',
    `👉 **[Read the Complete Article on TechHaven US: ${post.title} →](${trackedUrl})**`,
    '',
    `*Originally published at [TechHaven US](${canonicalUrl}).*`
  ].join('\n');

  return {
    article: {
      title: headline,
      published: true,
      main_image: mainImage,
      canonical_url: canonicalUrl,
      description,
      tags: buildDevtoTags(post, categorySlug),
      body_markdown: bodyMarkdown
    }
  };
}

export async function syncPostToDevtoById(postId, { force = false } = {}) {
  try {
    const cfg = getDevtoConfig();
    if (!cfg.configured) {
      return { ok: false, skipped: true, reason: 'Dev.to API Key is not configured in /admin/settings.' };
    }

    const post = db.prepare(`
      SELECT p.*, c.slug AS category_slug, c.name AS category_name
      FROM posts p
      LEFT JOIN categories c ON c.id = p.category_id
      WHERE p.id = ?
      LIMIT 1
    `).get(postId);

    if (!post || post.status !== 'published') {
      return { ok: false, skipped: true, reason: 'Article is not published yet.' };
    }

    if (!force) {
      if (!cfg.autoPublish) {
        return { ok: false, skipped: true, reason: 'Dev.to auto-publish is disabled in settings.' };
      }
      if (Number(post.devto_sync) === 0) {
        return { ok: false, skipped: true, reason: 'Dev.to sync is unchecked for this article.' };
      }
      // Protect Dev.to account from accidental off-topic celebrity/sports posts when no custom Dev.to hook was written
      const combinedCheck = `${post.title} ${post.subtitle} ${post.meta_tags}`;
      if (!String(post.devto_hook_md || '').trim() && OFF_TOPIC_RE.test(combinedCheck) && !TECH_SIGNAL_RE.test(combinedCheck)) {
        return { ok: false, skipped: true, reason: 'Skipped non-tech topic to keep Dev.to account safe.' };
      }
    }

    const payload = buildDevtoArticlePayload(post, post.category_slug || '');
    const headers = {
      'api-key': cfg.apiKey,
      'Content-Type': 'application/json',
      Accept: 'application/vnd.forem.api-v1+json',
      'User-Agent': 'TechHavenUS-CMS/2.0'
    };

    let existingDevtoId = Number(post.devto_article_id) || 0;
    let res = null;
    let data = null;

    if (existingDevtoId > 0) {
      res = await fetch(`${DEVTO_API_BASE}/articles/${existingDevtoId}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15_000)
      });
      if (res.status === 404) {
        existingDevtoId = 0;
      } else {
        data = await res.json().catch(() => ({}));
      }
    }

    if (existingDevtoId === 0) {
      res = await fetch(`${DEVTO_API_BASE}/articles`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15_000)
      });
      data = await res.json().catch(() => ({}));
    }

    if (!res.ok) {
      const errMsg = data?.error || `Dev.to HTTP ${res.status}`;
      console.warn('[Dev.to Sync Warning]', errMsg);
      return { ok: false, error: errMsg };
    }

    const devtoId = Number(data.id) || existingDevtoId;
    const devtoUrl = String(data.url || post.devto_url || '').trim();
    if (devtoId > 0) {
      db.prepare('UPDATE posts SET devto_article_id = ?, devto_url = ? WHERE id = ?').run(devtoId, devtoUrl, post.id);
    }

    return {
      ok: true,
      devtoId,
      devtoUrl,
      updated: Boolean(post.devto_article_id && Number(post.devto_article_id) === devtoId)
    };
  } catch (err) {
    console.warn('[Dev.to Sync Error]', err?.message || err);
    return { ok: false, error: err?.message || 'Dev.to request failed' };
  }
}
