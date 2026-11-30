import { db, getAllSettings, safeJsonParse } from '../db/database.js';
import { SITE_URL } from '../config.js';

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
  const mainImage = post.featured_image
    ? (post.featured_image.startsWith('http') ? post.featured_image : `${base}${post.featured_image}`)
    : `${base}/og/${post.slug}.png`;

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
