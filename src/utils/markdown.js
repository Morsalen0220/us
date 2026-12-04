import { marked } from 'marked';
import sanitizeHtml from 'sanitize-html';
import { renderIcon } from './icons.js';
import { parseYouTubeUrl } from './video.js';

export const MAX_BODY_IMAGES = 3;

const IMAGE_MARKER_RE = /\{\{\s*image\s*[:_-]?\s*([1-9])(?:\s*[|:-]\s*([^}]*))?\s*\}\}/gi;

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function normalizeUrlPathKey(rawUrl) {
  const clean = String(rawUrl || '').trim();
  if (!clean) return '';
  if (clean.startsWith('/')) return clean.split(/[?#]/)[0];
  try {
    const parsed = new URL(clean);
    return parsed.pathname;
  } catch {
    return clean.split(/[?#]/)[0];
  }
}

export function normalizeBodyImages(raw) {
  let list = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      list = JSON.parse(trimmed);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];

  const bySlot = new Map();
  let fallbackSlot = 1;

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    let slot = Number.parseInt(item.slot ?? item.index ?? fallbackSlot, 10);
    if (!Number.isFinite(slot) || slot < 1 || slot > MAX_BODY_IMAGES) {
      while (bySlot.has(fallbackSlot) && fallbackSlot <= MAX_BODY_IMAGES) fallbackSlot += 1;
      slot = fallbackSlot;
    }
    if (slot < 1 || slot > MAX_BODY_IMAGES || bySlot.has(slot)) continue;
    fallbackSlot = Math.min(MAX_BODY_IMAGES + 1, slot + 1);

    const rawUrl = String(item.url || '').trim();
    const safeUrl = (rawUrl.startsWith('/uploads/') || /^https?:\/\//i.test(rawUrl)) ? rawUrl : '';
    const rawThumb = String(item.thumb_url || item.thumbUrl || '').trim();
    const safeThumb = (rawThumb.startsWith('/uploads/') || /^https?:\/\//i.test(rawThumb)) ? rawThumb : '';

    const entry = {
      slot,
      label: String(item.label || item.section || item.name || '').trim().slice(0, 160),
      url: safeUrl,
      thumb_url: safeThumb,
      width: Math.max(100, Number.parseInt(item.width, 10) || 1200),
      height: Math.max(100, Number.parseInt(item.height, 10) || 675),
      title: String(item.title || item.meta_title || item.image_title || '').trim().slice(0, 200),
      alt: String(item.alt || item.alt_text || item.image_alt || '').trim().slice(0, 260),
      caption: String(item.caption || item.image_caption || '').trim().slice(0, 400),
      description: String(item.description || item.image_description || '').trim().slice(0, 600)
    };

    if (entry.url || entry.title || entry.alt || entry.caption || entry.description || entry.label) {
      bySlot.set(slot, entry);
    }
  }

  return Array.from(bySlot.values()).sort((a, b) => a.slot - b.slot).slice(0, MAX_BODY_IMAGES);
}

export function stripImageMarkers(markdownText = '') {
  return String(markdownText || '')
    .replace(IMAGE_MARKER_RE, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function slugifyHeading(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/<[^>]*>/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'section';
}

function stripTags(html) {
  return String(html || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

export function renderArticleContent(markdownText = '', bodyImagesInput = [], options = {}) {
  const bodyImages = normalizeBodyImages(bodyImagesInput);
  const bySlot = new Map();
  const byUrl = new Map();

  for (const img of bodyImages) {
    bySlot.set(img.slot, img);
    if (img.url) {
      byUrl.set(img.url, img);
      const pathKey = normalizeUrlPathKey(img.url);
      if (pathKey) byUrl.set(pathKey, img);
    }
  }

  const withResolvedMarkers = String(markdownText || '').replace(IMAGE_MARKER_RE, (_, rawSlot, rawHint) => {
    const slotNum = Number.parseInt(rawSlot, 10);
    const slotMeta = slotNum >= 1 && slotNum <= MAX_BODY_IMAGES ? bySlot.get(slotNum) : null;
    if (slotMeta && slotMeta.url) {
      const safeAlt = String(slotMeta.alt || slotMeta.title || rawHint || `Article illustration ${slotNum}`)
        .replace(/[\r\n\[\]]+/g, ' ')
        .trim();
      const safeTitle = String(slotMeta.title || slotMeta.caption || '')
        .replace(/[\r\n"]+/g, ' ')
        .trim();
      return safeTitle
        ? `\n\n![${safeAlt}](${slotMeta.url} "${safeTitle}")\n\n`
        : `\n\n![${safeAlt}](${slotMeta.url})\n\n`;
    }
    if (options && options.isPreview && slotNum >= 1 && slotNum <= MAX_BODY_IMAGES) {
      const hintLabel = String(rawHint || slotMeta?.label || slotMeta?.title || `Slot #${slotNum}`).trim();
      return `\n\n<div class="preview-img-placeholder"><strong>{{image:${slotNum}}}</strong> — ${escapeHtml(hintLabel)} <span>(Upload WebP in Body Image #${slotNum})</span></div>\n\n`;
    }
    return '\n\n';
  });

  const withYouTubeEmbeds = withResolvedMarkers.replace(/\{\{youtube:([^\}\s]+)\}\}/gi, (m, url) => {
    const info = parseYouTubeUrl(url);
    if (!info) return m;
    const cls = info.isShort ? 'yt-lite yt-lite-short' : 'yt-lite';
    return `\n<div class="${cls}" data-yt-id="${info.videoId}" data-yt-short="${info.isShort ? '1' : '0'}" data-yt-title="Embedded YouTube Video"><img src="${info.thumbnailUrl}" alt="YouTube Video Thumbnail" loading="lazy"><button type="button" class="yt-play-btn" aria-label="Play Video"></button></div>\n`;
  });

  const rawHtml = marked.parse(withYouTubeEmbeds, {
    gfm: true,
    breaks: false
  });

  const cleanHtml = sanitizeHtml(rawHtml, {
    allowedTags: [
      'h2', 'h3', 'h4', 'h5', 'h6',
      'p', 'ul', 'ol', 'li', 'blockquote',
      'pre', 'code', 'table', 'thead', 'tbody', 'tr', 'th', 'td',
      'figure', 'figcaption', 'img', 'a', 'button',
      'strong', 'b', 'em', 'i', 'mark', 'hr', 'br', 'div', 'span',
      'details', 'summary', 'kbd', 'sup', 'sub'
    ],
    allowedAttributes: {
      '*': ['id', 'class'],
      a: ['href', 'title', 'target', 'rel'],
      button: ['type', 'aria-label'],
      div: ['id', 'class', 'data-yt-id', 'data-yt-short', 'data-yt-title'],
      img: ['src', 'srcset', 'sizes', 'alt', 'title', 'aria-description', 'data-description', 'width', 'height', 'loading', 'decoding'],
      th: ['align'],
      td: ['align']
    },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowedSchemesByTag: {
      img: ['http', 'https', 'data']
    },
    transformTags: {
      a: (tagName, attribs) => {
        const href = attribs.href || '#';
        const isExternal = /^https?:\/\//i.test(href) && !href.includes('techhavenus.com');
        return {
          tagName,
          attribs: {
            ...attribs,
            ...(isExternal ? { target: '_blank', rel: 'noopener noreferrer nofollow' } : {})
          }
        };
      },
      img: (tagName, attribs) => {
        const src = attribs.src || '';
        const meta = byUrl.get(src) || byUrl.get(normalizeUrlPathKey(src));
        const nextAttribs = {
          ...attribs,
          loading: attribs.loading || 'lazy',
          decoding: attribs.decoding || 'async'
        };
        if (meta) {
          if (meta.alt) nextAttribs.alt = meta.alt;
          if (meta.title) nextAttribs.title = meta.title;
          if (meta.description) {
            nextAttribs['aria-description'] = meta.description;
            nextAttribs['data-description'] = meta.description;
          }
          if (meta.width) nextAttribs.width = String(meta.width);
          if (meta.height) nextAttribs.height = String(meta.height);
          if (meta.thumb_url && meta.url) {
            nextAttribs.srcset = `${meta.thumb_url} 640w, ${meta.url} 1400w`;
            nextAttribs.sizes = '(max-width: 768px) 100vw, 760px';
          }
        }
        return {
          tagName,
          attribs: nextAttribs
        };
      }
    }
  });

  const toc = [];
  const usedIds = new Map();

  const htmlWithIds = cleanHtml.replace(/<(h[23])([^>]*)>([\s\S]*?)<\/\1>/gi, (match, tag, attrs, inner) => {
    const plainText = stripTags(inner);
    let id = slugifyHeading(plainText);
    const seen = usedIds.get(id) || 0;
    usedIds.set(id, seen + 1);
    if (seen > 0) id = `${id}-${seen + 1}`;

    toc.push({
      id,
      text: plainText,
      level: Number(tag.slice(1))
    });

    const cleanedAttrs = attrs.replace(/\sid="[^"]*"/i, '');
    return `<${tag}${cleanedAttrs} id="${id}">${inner}</${tag}>`;
  });

  const htmlWithPlayIcons = htmlWithIds.replaceAll(
    '<button type="button" class="yt-play-btn" aria-label="Play Video"></button>',
    `<button type="button" class="yt-play-btn" aria-label="Play Video">${renderIcon('play', 22)}</button>`
  );

  const htmlWithFigures = htmlWithPlayIcons.replace(
    /<p>\s*(<img\b[^>]*>)\s*<\/p>/gi,
    (_, imgTag) => {
      const srcMatch = imgTag.match(/\bsrc="([^"]*)"/i);
      const titleMatch = imgTag.match(/\btitle="([^"]*)"/i);
      const rawSrc = srcMatch ? decodeHtmlEntities(srcMatch[1]) : '';
      const meta = byUrl.get(rawSrc) || byUrl.get(normalizeUrlPathKey(rawSrc));
      const captionText = (meta && meta.caption)
        ? meta.caption
        : (titleMatch ? decodeHtmlEntities(titleMatch[1]).trim() : '');

      if (captionText) {
        return `<figure class="article-inline-figure">${imgTag}<figcaption>${escapeHtml(captionText)}</figcaption></figure>`;
      }
      return `<figure class="article-inline-figure">${imgTag}</figure>`;
    }
  );

  const plainBody = stripTags(htmlWithFigures);
  const words = plainBody ? plainBody.split(/\s+/).filter(Boolean) : [];
  const wordCount = words.length;
  const readingTime = Math.max(1, Math.ceil(wordCount / 220));

  return {
    html: htmlWithFigures,
    toc,
    wordCount,
    readingTime
  };
}

export function injectMidArticleAd(html, adHtml, afterParagraph = 3) {
  if (!html || !adHtml || !adHtml.trim()) return html;
  const pCount = (html.match(/<\/p>/gi) || []).length;
  const targetIndex = Math.max(1, Number.parseInt(afterParagraph, 10) || 3);
  if (pCount < targetIndex + 1) return html;

  let current = 0;
  let injected = false;
  return html.replace(/<\/p>/gi, (match) => {
    current += 1;
    if (!injected && current === targetIndex) {
      injected = true;
      return `${match}\n<div class="ad-slot ad-slot-mid" aria-label="Advertisement">${adHtml}</div>`;
    }
    return match;
  });
}
