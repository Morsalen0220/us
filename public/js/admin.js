(function () {
  const csrfMeta = document.querySelector('meta[name="csrf-token"]');
  const csrfToken = csrfMeta ? csrfMeta.getAttribute('content') : '';

  const MAX_BODY_SLOTS = 3;

  function slugify(str) {
    return String(str || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 96);
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function escapeRegExp(str) {
    return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  }

  async function uploadImageToWebp(file, meta = {}) {
    const fd = new FormData();
    fd.append('image', file);
    if (meta.title) fd.append('title', meta.title);
    if (meta.alt_text) fd.append('alt_text', meta.alt_text);
    if (meta.caption) fd.append('caption', meta.caption);
    if (meta.description) fd.append('description', meta.description);

    const res = await fetch('/admin/api/media/upload', {
      method: 'POST',
      headers: { 'x-csrf-token': csrfToken },
      body: fd
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'WebP upload failed');
    }
    return data;
  }

  // Post Editor Logic
  const postForm = document.getElementById('postEditorForm');
  if (postForm) {
    const titleEl = document.getElementById('postTitle');
    const subtitleEl = document.getElementById('postSubtitle');
    const slugEl = document.getElementById('postSlug');
    const excerptEl = document.getElementById('postExcerpt');
    const contentEl = document.getElementById('postContent');
    const categoryEl = document.getElementById('postCategory');
    const metaTitleEl = document.getElementById('metaTitle');
    const metaSubtitleEl = document.getElementById('metaSubtitle');
    const metaDescEl = document.getElementById('metaDesc');
    const metaTagsEl = document.getElementById('metaTags');
    const focusKwEl = document.getElementById('focusKeyword');
    const featImgEl = document.getElementById('featuredImage');
    const featThumbEl = document.getElementById('featuredImageThumb');
    const featWEl = document.getElementById('featuredImageWidth');
    const featHEl = document.getElementById('featuredImageHeight');
    const featTitleEl = document.getElementById('featuredImageTitle');
    const featAltEl = document.getElementById('featuredImageAlt');
    const featCaptionEl = document.getElementById('featuredImageCaption');
    const featDescEl = document.getElementById('featuredImageDescription');
    const featPreviewWrap = document.getElementById('featuredPreviewWrap');
    const featPreviewImg = document.getElementById('featuredPreviewImg');
    const uploadStatus = document.getElementById('featuredUploadStatus');
    const bodyImagesJsonInput = document.getElementById('bodyImagesJsonInput');

    let dirty = false;
    let lastContentCursor = contentEl ? (contentEl.value || '').length : 0;

    function recordContentCursor() {
      if (!contentEl) return;
      if (typeof contentEl.selectionStart === 'number') {
        lastContentCursor = contentEl.selectionStart;
      }
    }

    if (contentEl) {
      ['click', 'keyup', 'select', 'blur', 'input'].forEach((ev) => {
        contentEl.addEventListener(ev, recordContentCursor);
      });
    }

    let slugTouched = Boolean(slugEl && slugEl.value.trim());
    if (slugEl) {
      slugEl.addEventListener('input', () => {
        slugTouched = slugEl.value.trim().length > 0;
        updateSeoPreviewAndScore();
      });
    }

    if (titleEl) {
      titleEl.addEventListener('input', () => {
        if (!slugTouched && slugEl) {
          slugEl.value = slugify(titleEl.value);
        }
        updateSeoPreviewAndScore();
      });
    }

    // =========================================================================
    // 1. In-Article Body Images System (Up to 3 Collapsible Slots + 1 Thumbnail)
    // =========================================================================
    const slotStates = {
      1: createEmptySlotState(1),
      2: createEmptySlotState(2),
      3: createEmptySlotState(3)
    };

    function createEmptySlotState(slotNum) {
      return {
        slot: slotNum,
        active: false,
        label: '',
        url: '',
        thumb_url: '',
        width: 1200,
        height: 675,
        title: '',
        alt: '',
        caption: '',
        description: ''
      };
    }

    function buildSlotMarkerRegex(slotNum) {
      return new RegExp(`\\{\\{\\s*image\\s*[:_-]?\\s*${slotNum}(?:\\s*[|:-]\\s*([^}]*))?\\s*\\}\\}`, 'i');
    }

    function buildSlotMarkdownTag(st) {
      const safeAlt = String(st.alt || st.title || st.label || `Article illustration ${st.slot}`)
        .replace(/[\r\n\[\]]+/g, ' ')
        .trim();
      const safeTitle = String(st.title || st.caption || '')
        .replace(/[\r\n"]+/g, ' ')
        .trim();
      return safeTitle ? `![${safeAlt}](${st.url} "${safeTitle}")` : `![${safeAlt}](${st.url})`;
    }

    function buildSlotMarkerString(st) {
      const cleanLabel = String(st.label || st.title || `Body Image #${st.slot}`)
        .replace(/[\r\n{}|]+/g, ' ')
        .trim();
      return cleanLabel ? `{{image:${st.slot} | ${cleanLabel}}}` : `{{image:${st.slot}}}`;
    }

    function insertStandaloneBlockAtCursor(blockText) {
      if (!contentEl) return;
      const val = contentEl.value || '';
      const pos = Math.max(0, Math.min(val.length, lastContentCursor));
      const before = val.slice(0, pos);
      const after = val.slice(pos);
      const prefix = before.length === 0 ? '' : (before.endsWith('\n\n') ? '' : (before.endsWith('\n') ? '\n' : '\n\n'));
      const suffix = after.length === 0 ? '' : (after.startsWith('\n\n') ? '' : (after.startsWith('\n') ? '\n' : '\n\n'));
      const inserted = `${prefix}${blockText}${suffix}`;
      contentEl.value = `${before}${inserted}${after}`.replace(/\n{4,}/g, '\n\n');
      const nextPos = before.length + inserted.length;
      lastContentCursor = nextPos;
      contentEl.focus();
      contentEl.setSelectionRange(nextPos, nextPos);
    }

    function syncBodyImagesHiddenJson() {
      if (!bodyImagesJsonInput) return;
      const serialized = [1, 2, 3]
        .map((n) => slotStates[n])
        .filter((s) => s.active && (s.url || s.title || s.alt || s.caption || s.description || s.label))
        .map((s) => ({
          slot: s.slot,
          label: s.label,
          url: s.url,
          thumb_url: s.thumb_url,
          width: s.width,
          height: s.height,
          title: s.title,
          alt: s.alt,
          caption: s.caption,
          description: s.description
        }));
      bodyImagesJsonInput.value = JSON.stringify(serialized);
    }

    function syncSlotInputsFromState(slotNum) {
      const st = slotStates[slotNum];
      const detailsEl = document.querySelector(`.body-img-slot[data-slot="${slotNum}"]`);
      if (!detailsEl) return;

      const labelInput = detailsEl.querySelector('.js-slot-label');
      const titleInput = detailsEl.querySelector('.js-slot-title');
      const altInput = detailsEl.querySelector('.js-slot-alt');
      const capInput = detailsEl.querySelector('.js-slot-caption');
      const descInput = detailsEl.querySelector('.js-slot-desc');
      const prevWrap = detailsEl.querySelector('.js-slot-preview-wrap');
      const prevImg = detailsEl.querySelector('.js-slot-preview-img');

      if (labelInput && labelInput.value !== st.label) labelInput.value = st.label;
      if (titleInput && titleInput.value !== st.title) titleInput.value = st.title;
      if (altInput && altInput.value !== st.alt) altInput.value = st.alt;
      if (capInput && capInput.value !== st.caption) capInput.value = st.caption;
      if (descInput && descInput.value !== st.description) descInput.value = st.description;

      if (prevWrap && prevImg) {
        if (st.url) {
          prevImg.src = st.url;
          prevWrap.style.display = 'block';
        } else {
          prevImg.src = '';
          prevWrap.style.display = 'none';
        }
      }
    }

    function refreshBodySlotsHeaderAndBadges() {
      const bodyMd = contentEl ? contentEl.value : '';
      let activeCount = 0;

      for (const slotNum of [1, 2, 3]) {
        const st = slotStates[slotNum];
        const detailsEl = document.querySelector(`.body-img-slot[data-slot="${slotNum}"]`);
        if (!detailsEl) continue;

        if (!st.active) {
          detailsEl.style.display = 'none';
          continue;
        }

        activeCount += 1;
        detailsEl.style.display = 'block';

        const headingLabel = detailsEl.querySelector('.js-slot-heading-label');
        const badgeEl = detailsEl.querySelector('.js-slot-status-badge');
        if (headingLabel) {
          headingLabel.textContent = st.label || st.title || `Section Illustration #${slotNum}`;
        }

        const hasUrlInMd = Boolean(st.url && bodyMd.includes(st.url));
        const hasMarkerInMd = buildSlotMarkerRegex(slotNum).test(bodyMd);

        if (badgeEl) {
          if (st.url && hasUrlInMd) {
            badgeEl.className = 'badge badge-pub js-slot-status-badge';
            badgeEl.textContent = '✓ Placed in Body';
          } else if (st.url && !hasUrlInMd) {
            badgeEl.className = 'badge badge-webp js-slot-status-badge';
            badgeEl.textContent = 'Uploaded (Click Place)';
          } else if (hasMarkerInMd) {
            badgeEl.className = 'badge badge-webp js-slot-status-badge';
            badgeEl.textContent = `Marker {{image:${slotNum}}} Ready`;
          } else {
            badgeEl.className = 'badge badge-draft js-slot-status-badge';
            badgeEl.textContent = 'Awaiting Image';
          }
        }
      }

      const emptyHint = document.getElementById('bodyImagesEmptyHint');
      if (emptyHint) emptyHint.style.display = activeCount === 0 ? 'block' : 'none';

      const countBadge = document.getElementById('bodyImagesCountBadge');
      if (countBadge) countBadge.textContent = `${activeCount} / ${MAX_BODY_SLOTS} Body Slots (Max 4 w/ Thumbnail)`;

      const addSlotBtn = document.getElementById('addBodyImageSlotBtn');
      if (addSlotBtn) {
        addSlotBtn.disabled = activeCount >= MAX_BODY_SLOTS;
        addSlotBtn.style.opacity = activeCount >= MAX_BODY_SLOTS ? '0.55' : '1';
      }

      syncBodyImagesHiddenJson();
    }

    function placeOrUpdateSlotInMarkdown(slotNum, prevUrl = '') {
      if (!contentEl) return;
      const st = slotStates[slotNum];
      if (!st.url) return;

      const mdTag = buildSlotMarkdownTag(st);
      const val = contentEl.value || '';
      const markerRe = buildSlotMarkerRegex(slotNum);

      // 1. Replace {{image:N | ...}} marker if present in body
      if (markerRe.test(val)) {
        contentEl.value = val
          .replace(markerRe, `\n\n${mdTag}\n\n`)
          .replace(/\n{3,}/g, '\n\n');
        dirty = true;
        return;
      }

      // 2. Update previous Markdown image for this slot in-place
      const targetUrl = prevUrl || st.url;
      if (targetUrl && val.includes(targetUrl)) {
        const imgLineRe = new RegExp(`!\\[[^\\]]*\\]\\(${escapeRegExp(targetUrl)}(?:\\s+"[^"]*")?\\)`, 'g');
        if (imgLineRe.test(val)) {
          contentEl.value = val.replace(imgLineRe, mdTag);
          dirty = true;
          return;
        }
      }

      // 3. Otherwise insert cleanly at the remembered cursor position
      insertStandaloneBlockAtCursor(mdTag);
      dirty = true;
    }

    function applyMediaItemToSlot(slotNum, item, conversion = null) {
      const st = slotStates[slotNum];
      if (!st) return;
      const prevUrl = st.url;
      st.active = true;
      st.url = item.url || '';
      st.thumb_url = item.thumb_url || item.thumb || item.url || '';
      st.width = Number(item.width) || 1200;
      st.height = Number(item.height) || 675;
      if (!st.title && item.title) st.title = item.title;
      if (!st.alt && (item.alt_text || item.alt)) st.alt = item.alt_text || item.alt;
      if (!st.caption && item.caption) st.caption = item.caption;
      if (!st.description && item.description) st.description = item.description;

      syncSlotInputsFromState(slotNum);
      placeOrUpdateSlotInMarkdown(slotNum, prevUrl);

      const detailsEl = document.querySelector(`.body-img-slot[data-slot="${slotNum}"]`);
      const statusEl = detailsEl?.querySelector('.js-slot-upload-status');
      if (statusEl) {
        if (conversion) {
          statusEl.innerHTML = `<span class="badge badge-webp">Auto-WebP Placed</span> ${st.width}×${st.height} px • Saved ${conversion.savingsPercent}% (${formatBytes(conversion.webpSize)})`;
        } else {
          statusEl.innerHTML = `<span class="badge badge-webp">Placed in Markdown</span> ${st.width}×${st.height} px`;
        }
      }

      refreshBodySlotsHeaderAndBadges();
      updateSeoPreviewAndScore();
    }

    function activateNextBodySlot(insertMarkerAtCursor = true) {
      const nextSlot = [1, 2, 3].find((n) => !slotStates[n].active);
      if (!nextSlot) {
        alert('Maximum 3 in-article body images (4 total including Featured Thumbnail) are already active.');
        return;
      }

      const st = slotStates[nextSlot];
      st.active = true;

      const bodyMd = contentEl ? contentEl.value : '';
      const markerMatch = bodyMd.match(buildSlotMarkerRegex(nextSlot));
      if (markerMatch && markerMatch[1] && !st.label) {
        st.label = markerMatch[1].trim();
      } else if (insertMarkerAtCursor && contentEl && !markerMatch) {
        insertStandaloneBlockAtCursor(buildSlotMarkerString(st));
        dirty = true;
      }

      syncSlotInputsFromState(nextSlot);
      refreshBodySlotsHeaderAndBadges();

      const detailsEl = document.querySelector(`.body-img-slot[data-slot="${nextSlot}"]`);
      if (detailsEl) {
        detailsEl.open = true;
        detailsEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
      updateSeoPreviewAndScore();
    }

    function initBodyImageSlots() {
      // Load saved body_images from hidden JSON input
      if (bodyImagesJsonInput && bodyImagesJsonInput.value) {
        try {
          const parsed = JSON.parse(bodyImagesJsonInput.value);
          if (Array.isArray(parsed)) {
            parsed.slice(0, MAX_BODY_SLOTS).forEach((item, idx) => {
              const sNum = Number.parseInt(item.slot, 10) || (idx + 1);
              if (sNum >= 1 && sNum <= MAX_BODY_SLOTS) {
                slotStates[sNum] = {
                  slot: sNum,
                  active: true,
                  label: String(item.label || '').trim(),
                  url: String(item.url || '').trim(),
                  thumb_url: String(item.thumb_url || '').trim(),
                  width: Number(item.width) || 1200,
                  height: Number(item.height) || 675,
                  title: String(item.title || '').trim(),
                  alt: String(item.alt || '').trim(),
                  caption: String(item.caption || '').trim(),
                  description: String(item.description || '').trim()
                };
              }
            });
          }
        } catch {}
      }

      // Also auto-detect {{image:1..3}} markers already present in content_md
      const mdVal = contentEl ? contentEl.value : '';
      for (const sNum of [1, 2, 3]) {
        const m = mdVal.match(buildSlotMarkerRegex(sNum));
        if (m) {
          slotStates[sNum].active = true;
          if (m[1] && !slotStates[sNum].label) {
            slotStates[sNum].label = m[1].trim();
          }
        }
        syncSlotInputsFromState(sNum);
      }

      // Wire events for each slot card
      for (const sNum of [1, 2, 3]) {
        const detailsEl = document.querySelector(`.body-img-slot[data-slot="${sNum}"]`);
        if (!detailsEl) continue;

        const dropzone = detailsEl.querySelector('.js-slot-dropzone');
        const fileInput = detailsEl.querySelector('.js-slot-file-input');
        const statusEl = detailsEl.querySelector('.js-slot-upload-status');

        const handleSlotFile = async (file) => {
          if (!file) return;
          const st = slotStates[sNum];
          if (statusEl) statusEl.textContent = `Converting ${file.name} to WebP...`;
          try {
            const res = await uploadImageToWebp(file, {
              title: st.title || st.label || titleEl?.value || '',
              alt_text: st.alt || st.title || titleEl?.value || '',
              caption: st.caption || '',
              description: st.description || ''
            });
            applyMediaItemToSlot(sNum, res.item, res.conversion);
          } catch (err) {
            if (statusEl) statusEl.textContent = `Error: ${err.message}`;
          }
        };

        if (dropzone && fileInput) {
          dropzone.addEventListener('click', () => fileInput.click());
          fileInput.addEventListener('change', (e) => {
            handleSlotFile(e.target.files?.[0]);
            fileInput.value = '';
          });
          dropzone.addEventListener('dragover', (e) => {
            e.preventDefault();
            dropzone.classList.add('dragover');
          });
          dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
          dropzone.addEventListener('drop', (e) => {
            e.preventDefault();
            dropzone.classList.remove('dragover');
            if (e.dataTransfer.files?.[0]) handleSlotFile(e.dataTransfer.files[0]);
          });
        }

        const bindField = (selector, prop, syncMd = false) => {
          const input = detailsEl.querySelector(selector);
          if (!input) return;
          input.addEventListener('input', () => {
            const st = slotStates[sNum];
            st[prop] = input.value;
            if (prop === 'label' && contentEl && !st.url) {
              const markerRe = buildSlotMarkerRegex(sNum);
              if (markerRe.test(contentEl.value)) {
                contentEl.value = contentEl.value.replace(markerRe, buildSlotMarkerString(st));
              }
            }
            if (syncMd && st.url && contentEl && contentEl.value.includes(st.url)) {
              placeOrUpdateSlotInMarkdown(sNum, st.url);
            }
            dirty = true;
            refreshBodySlotsHeaderAndBadges();
            updateSeoPreviewAndScore();
          });
        };

        bindField('.js-slot-label', 'label', false);
        bindField('.js-slot-title', 'title', true);
        bindField('.js-slot-alt', 'alt', true);
        bindField('.js-slot-caption', 'caption', false);
        bindField('.js-slot-desc', 'description', false);

        const placeBtn = detailsEl.querySelector('.js-slot-insert-marker');
        if (placeBtn) {
          placeBtn.addEventListener('click', () => {
            const st = slotStates[sNum];
            if (!contentEl) return;
            // Remove existing marker/image first if moving to a new cursor position
            let val = contentEl.value;
            const markerRe = buildSlotMarkerRegex(sNum);
            if (markerRe.test(val)) {
              val = val.replace(markerRe, '').replace(/\n{3,}/g, '\n\n');
              contentEl.value = val;
            }
            if (st.url) {
              if (val.includes(st.url)) {
                const imgRe = new RegExp(`\\n*!\\[[^\\]]*\\]\\(${escapeRegExp(st.url)}(?:\\s+"[^"]*")?\\)\\n*`, 'g');
                contentEl.value = val.replace(imgRe, '\n\n');
              }
              insertStandaloneBlockAtCursor(buildSlotMarkdownTag(st));
            } else {
              insertStandaloneBlockAtCursor(buildSlotMarkerString(st));
            }
            dirty = true;
            refreshBodySlotsHeaderAndBadges();
            updateSeoPreviewAndScore();
          });
        }

        const locateBtn = detailsEl.querySelector('.js-slot-locate');
        if (locateBtn) {
          locateBtn.addEventListener('click', () => {
            if (!contentEl) return;
            const st = slotStates[sNum];
            const val = contentEl.value;
            let idx = -1;
            let len = 0;
            if (st.url && val.includes(st.url)) {
              idx = val.indexOf(st.url);
              const lineStart = val.lastIndexOf('![', idx);
              const lineEnd = val.indexOf(')', idx);
              if (lineStart !== -1 && lineEnd !== -1) {
                idx = lineStart;
                len = lineEnd - lineStart + 1;
              } else {
                len = st.url.length;
              }
            } else {
              const m = markerMatchWithIndex(val, sNum);
              if (m) {
                idx = m.index;
                len = m.length;
              }
            }
            if (idx >= 0) {
              contentEl.focus();
              contentEl.setSelectionRange(idx, idx + len);
            } else {
              alert(`Marker {{image:${sNum}}} is not in the Article Body yet. Place your cursor where you want it and click "Place at Cursor".`);
            }
          });
        }

        const removeBtn = detailsEl.querySelector('.js-slot-remove');
        if (removeBtn) {
          removeBtn.addEventListener('click', () => {
            const st = slotStates[sNum];
            if (contentEl) {
              let val = contentEl.value;
              const markerRe = buildSlotMarkerRegex(sNum);
              if (markerRe.test(val)) {
                val = val.replace(markerRe, '').replace(/\n{3,}/g, '\n\n');
              }
              if (st.url && val.includes(st.url)) {
                const imgRe = new RegExp(`\\n*!\\[[^\\]]*\\]\\(${escapeRegExp(st.url)}(?:\\s+"[^"]*")?\\)\\n*`, 'g');
                val = val.replace(imgRe, '\n\n').replace(/\n{3,}/g, '\n\n');
              }
              contentEl.value = val.trim() ? val : '';
            }
            slotStates[sNum] = createEmptySlotState(sNum);
            syncSlotInputsFromState(sNum);
            if (statusEl) statusEl.textContent = '';
            detailsEl.open = false;
            dirty = true;
            refreshBodySlotsHeaderAndBadges();
            updateSeoPreviewAndScore();
          });
        }
      }

      // Open the first active unuploaded slot by default for convenience
      const firstOpen = [1, 2, 3].find((n) => slotStates[n].active && !slotStates[n].url) || [1, 2, 3].find((n) => slotStates[n].active);
      if (firstOpen) {
        const el = document.querySelector(`.body-img-slot[data-slot="${firstOpen}"]`);
        if (el) el.open = true;
      }

      refreshBodySlotsHeaderAndBadges();
    }

    function markerMatchWithIndex(text, slotNum) {
      const re = buildSlotMarkerRegex(slotNum);
      const m = re.exec(text);
      return m ? { index: m.index, length: m[0].length } : null;
    }

    const addBodySlotBtn = document.getElementById('addBodyImageSlotBtn');
    if (addBodySlotBtn) {
      addBodySlotBtn.addEventListener('click', () => activateNextBodySlot(true));
    }
    const toolbarAddBodyBtn = document.getElementById('toolbarAddBodyImgBtn');
    if (toolbarAddBodyBtn) {
      toolbarAddBodyBtn.addEventListener('click', () => activateNextBodySlot(true));
    }

    if (contentEl) {
      contentEl.addEventListener('input', () => {
        refreshBodySlotsHeaderAndBadges();
        updateInternalLinkCountBadge();
      });
    }

    // =========================================================================
    // 2. Live SEO Score & Counters
    // =========================================================================
    function countInternalLinksInMarkdown(md) {
      const text = String(md || '');
      const matches = text.match(/\]\((?:https?:\/\/(?:www\.)?techhavenus\.com)?\/(?:article|category|ai-tools|timelines|videos|briefing)[^)\s]*/gi);
      return matches ? matches.length : 0;
    }

    function countBodyImagesInMarkdown(md) {
      const text = String(md || '');
      const imgMatches = text.match(/!\[[^\]]*\]\([^)\s]+/g);
      return imgMatches ? imgMatches.length : 0;
    }

    function updateInternalLinkCountBadge() {
      const badge = document.getElementById('internalLinksCountBadge');
      if (!badge || !contentEl) return;
      const cnt = countInternalLinksInMarkdown(contentEl.value);
      badge.textContent = `${cnt} in body`;
      badge.className = cnt >= 2 ? 'badge badge-pub' : 'badge badge-webp';
    }

    function updateCounter(el, counterId, minGood, maxGood) {
      const target = document.getElementById(counterId);
      if (!el || !target) return;
      const len = el.value.trim().length;
      target.textContent = `${len} chars`;
      target.classList.remove('good', 'warn');
      if (len >= minGood && len <= maxGood) target.classList.add('good');
      else if (len > maxGood) target.classList.add('warn');
    }

    function updateSeoPreviewAndScore() {
      updateCounter(metaTitleEl, 'metaTitleCount', 45, 65);
      updateCounter(metaSubtitleEl, 'metaSubtitleCount', 40, 120);
      updateCounter(metaDescEl, 'metaDescCount', 120, 160);
      updateInternalLinkCountBadge();

      const serpTitle = document.getElementById('serpTitle');
      const serpUrl = document.getElementById('serpUrl');
      const serpDesc = document.getElementById('serpDesc');
      const siteUrl = postForm.dataset.siteUrl || 'https://techhavenus.com';

      const mTitle = (metaTitleEl?.value || titleEl?.value || 'Your Headline Preview').trim();
      const mSlug = (slugEl?.value || slugify(titleEl?.value) || 'article-slug').trim();
      const mDesc = (metaDescEl?.value || excerptEl?.value || 'Meta description preview for US & Europe Google search results...').trim();

      if (serpTitle) serpTitle.textContent = mTitle;
      if (serpUrl) serpUrl.textContent = `${siteUrl}/article/${mSlug}`;
      if (serpDesc) serpDesc.textContent = mDesc;

      const bodyText = contentEl?.value || '';
      const words = bodyText.trim() ? bodyText.trim().split(/\s+/).length : 0;
      const kw = (focusKwEl?.value || '').trim().toLowerCase();
      const intLinkCnt = countInternalLinksInMarkdown(bodyText);
      const bodyImgCnt = countBodyImagesInMarkdown(bodyText);

      const checks = [
        { label: `Title & Meta Title set (${mTitle.length} chars, ideal 45–60)`, pass: mTitle.length >= 30 && mTitle.length <= 70 },
        { label: `Meta Description optimized (${mDesc.length} chars, ideal 120–160)`, pass: mDesc.length >= 100 && mDesc.length <= 165 },
        { label: `Meta Subtitle & Tags filled`, pass: Boolean((metaSubtitleEl?.value || subtitleEl?.value || '').trim()) && Boolean((metaTagsEl?.value || '').trim()) },
        { label: `Word count >= 300 words (current: ${words})`, pass: words >= 300 },
        { label: `Has H2 subheadings (## ) for Google featured snippets`, pass: /^##\s+/m.test(bodyText) },
        { label: `WebP Featured Thumbnail with Alt & Caption`, pass: Boolean(featImgEl?.value.trim()) && Boolean(featAltEl?.value.trim()) && Boolean(featCaptionEl?.value.trim()) },
        { label: `In-article Body Images placed (${bodyImgCnt}/3, target 2–3)`, pass: bodyImgCnt >= 2 },
        { label: `Contextual Internal Links (${intLinkCnt} in body, target 2–4)`, pass: intLinkCnt >= 2 },
        { label: kw ? `Focus keyword "${kw}" appears in title/meta/body` : 'Set a Focus Keyword to track keyword optimization', pass: kw ? (mTitle.toLowerCase().includes(kw) || bodyText.toLowerCase().includes(kw)) : false }
      ];

      const passed = checks.filter((c) => c.pass).length;
      const score = Math.round((passed / checks.length) * 100);
      const scoreEl = document.getElementById('seoScoreLabel');
      const fillEl = document.getElementById('seoMeterFill');
      const listEl = document.getElementById('seoChecklist');

      if (scoreEl) scoreEl.textContent = `${score}/100`;
      if (fillEl) {
        fillEl.style.width = `${score}%`;
        fillEl.style.background = score >= 80 ? '#16a34a' : score >= 50 ? '#d97706' : '#dc2626';
      }
      if (listEl) {
        listEl.innerHTML = checks
          .map((c) => `<li class="${c.pass ? 'seo-check-pass' : 'seo-check-fail'}">${c.pass ? '✓' : '○'} ${escapeHtml(c.label)}</li>`)
          .join('');
      }
    }

    initBodyImageSlots();

    [subtitleEl, excerptEl, contentEl, metaTitleEl, metaSubtitleEl, metaDescEl, metaTagsEl, focusKwEl, featImgEl, featAltEl, featCaptionEl]
      .filter(Boolean)
      .forEach((el) => el.addEventListener('input', updateSeoPreviewAndScore));

    updateSeoPreviewAndScore();

    // =========================================================================
    // 3. Featured Image Upload + Media Library Modal (Featured + Body Slots + Insert)
    // =========================================================================
    const featDropzone = document.getElementById('featuredDropzone');
    const featFileInput = document.getElementById('featuredFileInput');

    async function handleFeaturedUpload(file) {
      if (!file) return;
      if (uploadStatus) uploadStatus.textContent = `Converting ${file.name} to WebP...`;
      try {
        const res = await uploadImageToWebp(file, {
          title: featTitleEl?.value || titleEl?.value || '',
          alt_text: featAltEl?.value || titleEl?.value || '',
          caption: featCaptionEl?.value || '',
          description: featDescEl?.value || ''
        });
        const item = res.item;
        if (featImgEl) featImgEl.value = item.url;
        if (featThumbEl) featThumbEl.value = item.thumb_url;
        if (featWEl) featWEl.value = item.width;
        if (featHEl) featHEl.value = item.height;
        if (featTitleEl && !featTitleEl.value) featTitleEl.value = item.title;
        if (featAltEl && !featAltEl.value) featAltEl.value = item.alt_text;
        if (featDescEl && !featDescEl.value && item.description) featDescEl.value = item.description;
        if (featPreviewImg) featPreviewImg.src = item.url;
        if (featPreviewWrap) featPreviewWrap.style.display = 'block';
        if (uploadStatus) {
          const widthWarn = (Number(item.width) > 0 && Number(item.width) < 1200)
            ? ' <div style="margin-top:4px;color:#b45309;font-weight:600;">Note: Width is below 1200px — 1400 × 788 px (min 1200 × 675 px) is recommended for Google Discover.</div>'
            : '';
          uploadStatus.innerHTML = `<span class="badge badge-webp">Auto-WebP Ready</span> ${item.width}×${item.height} px • ${res.conversion.originalFormat.toUpperCase()} (${formatBytes(res.conversion.originalSize)}) → WebP (${formatBytes(res.conversion.webpSize)}, saved ${res.conversion.savingsPercent}%)${widthWarn}`;
        }
        updateSeoPreviewAndScore();
      } catch (err) {
        if (uploadStatus) uploadStatus.textContent = `Error: ${err.message}`;
      }
    }

    if (featDropzone && featFileInput) {
      featDropzone.addEventListener('click', () => featFileInput.click());
      featFileInput.addEventListener('change', (e) => handleFeaturedUpload(e.target.files[0]));
      featDropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        featDropzone.classList.add('dragover');
      });
      featDropzone.addEventListener('dragleave', () => featDropzone.classList.remove('dragover'));
      featDropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        featDropzone.classList.remove('dragover');
        if (e.dataTransfer.files[0]) handleFeaturedUpload(e.dataTransfer.files[0]);
      });
    }

    // Markdown Toolbar
    function wrapSelection(before, after, placeholder) {
      if (!contentEl) return;
      const start = contentEl.selectionStart;
      const end = contentEl.selectionEnd;
      const selected = contentEl.value.slice(start, end) || placeholder;
      const replacement = `${before}${selected}${after}`;
      contentEl.setRangeText(replacement, start, end, 'select');
      contentEl.focus();
      recordContentCursor();
      updateSeoPreviewAndScore();
    }

    document.querySelectorAll('[data-md-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const act = btn.dataset.mdAction;
        if (act === 'h2') wrapSelection('\n## ', '\n', 'Section Heading');
        if (act === 'h3') wrapSelection('\n### ', '\n', 'Subheading');
        if (act === 'bold') wrapSelection('**', '**', 'bold text');
        if (act === 'italic') wrapSelection('*', '*', 'italic text');
        if (act === 'link') wrapSelection('[', '](https://techhavenus.com/)', 'anchor text');
        if (act === 'quote') wrapSelection('\n> ', '\n', 'Key takeaway quote');
        if (act === 'list') wrapSelection('\n- ', '\n- Second point\n', 'First key point');
        if (act === 'code') wrapSelection('\n```\n', '\n```\n', 'code snippet');
        if (act === 'youtube') wrapSelection('\n{{youtube:', '}}\n', 'https://www.youtube.com/watch?v=VIDEO_ID');
      });
    });

    // Media Picker Modal
    const modal = document.getElementById('mediaModal');
    const modalGrid = document.getElementById('mediaModalGrid');
    const modalUploadInput = document.getElementById('modalUploadInput');
    const modalTitleInput = document.getElementById('modalImgTitle');
    const modalAltInput = document.getElementById('modalImgAlt');
    const modalCaptionInput = document.getElementById('modalImgCaption');
    const modalDescInput = document.getElementById('modalImgDesc');
    let modalMode = 'insert';

    function detectSlotAtCursor() {
      if (!contentEl) return null;
      const val = contentEl.value || '';
      const pos = lastContentCursor;
      for (const sNum of [1, 2, 3]) {
        const re = buildSlotMarkerRegex(sNum);
        const m = re.exec(val);
        if (m && pos >= m.index - 2 && pos <= m.index + m[0].length + 2) {
          return sNum;
        }
      }
      return null;
    }

    async function refreshModalMedia() {
      if (!modalGrid) return;
      modalGrid.innerHTML = '<p>Loading WebP library...</p>';
      const res = await fetch('/admin/api/media');
      const data = await res.json();
      if (!data.ok || !data.items.length) {
        modalGrid.innerHTML = '<p>No WebP images yet. Upload one above!</p>';
        return;
      }

      const btnLabel = modalMode === 'featured'
        ? 'Set as Featured'
        : (modalMode.startsWith('body-') ? `Set Body Image #${modalMode.split('-')[1]}` : 'Insert Into Article');

      modalGrid.innerHTML = data.items.map((item) => `
        <div class="media-card">
          <img src="${item.thumb_url || item.url}" alt="${escapeHtml(item.alt_text || '')}" loading="lazy">
          <div class="media-card-body">
            <div style="font-weight:700;margin-bottom:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(item.title || item.filename)}</div>
            <div style="color:#64748b;margin-bottom:8px;">${item.width}×${item.height} WebP • ${formatBytes(item.webp_size)}</div>
            <button type="button" class="btn btn-primary btn-sm js-pick-media"
              data-url="${escapeHtml(item.url)}"
              data-thumb="${escapeHtml(item.thumb_url || item.url)}"
              data-width="${item.width}"
              data-height="${item.height}"
              data-title="${escapeHtml(item.title || '')}"
              data-alt="${escapeHtml(item.alt_text || '')}"
              data-caption="${escapeHtml(item.caption || '')}"
              data-description="${escapeHtml(item.description || '')}"
            >${btnLabel}</button>
          </div>
        </div>
      `).join('');

      modalGrid.querySelectorAll('.js-pick-media').forEach((btn) => {
        btn.addEventListener('click', () => {
          const d = btn.dataset;
          if (modalMode === 'featured') {
            if (featImgEl) featImgEl.value = d.url;
            if (featThumbEl) featThumbEl.value = d.thumb;
            if (featWEl) featWEl.value = d.width;
            if (featHEl) featHEl.value = d.height;
            if (featTitleEl && d.title) featTitleEl.value = d.title;
            if (featAltEl && d.alt) featAltEl.value = d.alt;
            if (featCaptionEl && d.caption) featCaptionEl.value = d.caption;
            if (featDescEl && d.description) featDescEl.value = d.description;
            if (featPreviewImg) featPreviewImg.src = d.url;
            if (featPreviewWrap) featPreviewWrap.style.display = 'block';
            updateSeoPreviewAndScore();
          } else if (modalMode.startsWith('body-')) {
            const slotNum = Number.parseInt(modalMode.split('-')[1], 10);
            if (slotNum >= 1 && slotNum <= MAX_BODY_SLOTS) {
              applyMediaItemToSlot(slotNum, d);
            }
          } else if (contentEl) {
            const cursorSlot = detectSlotAtCursor();
            if (cursorSlot) {
              applyMediaItemToSlot(cursorSlot, d);
            } else {
              const freeSlot = [1, 2, 3].find((n) => !slotStates[n].active);
              if (freeSlot) {
                applyMediaItemToSlot(freeSlot, d);
              } else {
                const alt = String(d.alt || d.title || 'Article image').replace(/[\r\n\[\]]+/g, ' ').trim();
                const cap = String(d.caption || d.title || d.alt || '').replace(/[\r\n"]+/g, ' ').trim();
                const mdImg = cap ? `![${alt}](${d.url} "${cap}")` : `![${alt}](${d.url})`;
                insertStandaloneBlockAtCursor(mdImg);
                updateSeoPreviewAndScore();
              }
            }
          }
          if (modal) modal.classList.remove('open');
        });
      });
    }

    const modalSizeHint = document.getElementById('mediaModalSizeHint');
    document.querySelectorAll('[data-open-media-modal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        modalMode = btn.dataset.openMediaModal || 'insert';
        if (modalMode.startsWith('body-')) {
          const slotNum = Number.parseInt(modalMode.split('-')[1], 10);
          const st = slotStates[slotNum];
          if (st) {
            if (modalTitleInput) modalTitleInput.value = st.title || '';
            if (modalAltInput) modalAltInput.value = st.alt || '';
            if (modalCaptionInput) modalCaptionInput.value = st.caption || '';
            if (modalDescInput) modalDescInput.value = st.description || '';
          }
        }
        if (modalSizeHint) {
          modalSizeHint.innerHTML = modalMode === 'featured'
            ? '<strong>Featured / Hero Cover Recommended Size:</strong> <code>1400 × 788 px</code> (16:9) — minimum <code>1200 × 675 px</code> for Google Discover &amp; Hero Banner.'
            : '<strong>In-Article Body Image Recommended Size:</strong> <code>1200 × 675 px</code> (16:9) or <code>1400 × 788 px</code> — auto-converts to WebP with full SEO metadata.';
        }
        if (modal) modal.classList.add('open');
        refreshModalMedia();
      });
    });

    const closeModalBtn = document.getElementById('closeMediaModal');
    if (closeModalBtn && modal) {
      closeModalBtn.addEventListener('click', () => modal.classList.remove('open'));
    }

    if (modalUploadInput) {
      modalUploadInput.addEventListener('change', async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        try {
          const uploaded = await uploadImageToWebp(file, {
            title: modalTitleInput?.value || '',
            alt_text: modalAltInput?.value || '',
            caption: modalCaptionInput?.value || '',
            description: modalDescInput?.value || ''
          });
          modalUploadInput.value = '';
          if (modalMode.startsWith('body-')) {
            const slotNum = Number.parseInt(modalMode.split('-')[1], 10);
            applyMediaItemToSlot(slotNum, uploaded.item, uploaded.conversion);
            if (modal) modal.classList.remove('open');
            return;
          }
          refreshModalMedia();
        } catch (err) {
          alert(err.message);
        }
      });
    }

    // =========================================================================
    // 4. Smart Suggested Internal Links Engine (Contextual Auto-Placement)
    // =========================================================================
    const suggestBtn = document.getElementById('fetchInternalLinksBtn');
    const suggestBox = document.getElementById('internalLinkSuggestions');
    const actionRow = document.getElementById('internalLinksActionRow');
    const autoPlaceAllBtn = document.getElementById('autoPlaceAllLinksBtn');

    let currentSuggestions = [];
    const undoBySlug = new Map();

    const CONTEXTUAL_TEMPLATES = [
      (anchor, url) => `For related setup details and context, see our guide on [${anchor}](${url}).`,
      (anchor, url) => `If you want a step-by-step walkthrough on a connected topic, check out [${anchor}](${url}).`,
      (anchor, url) => `You can also compare this alongside our breakdown of [${anchor}](${url}).`,
      (anchor, url) => `For deeper troubleshooting and practical tips, read [${anchor}](${url}).`
    ];

    function parseEligibleParagraphBlocks(md) {
      const text = String(md || '');
      const blocks = [];
      const lines = text.split('\n');
      let inCodeFence = false;
      let currentHeading = 'Opening Section';
      let paraStart = -1;
      let paraLines = [];
      let cursor = 0;

      const flushPara = (endIdx) => {
        if (paraLines.length === 0) return;
        const blockText = paraLines.join('\n');
        const trimmed = blockText.trim();
        const isHeading = /^#{1,6}\s/.test(trimmed);
        const isList = /^(\s*[-*+]|\s*\d+\.)\s/.test(trimmed);
        const isQuoteOrTable = /^(>|\|)/.test(trimmed);
        const isMediaOrMarker = /^(!\[|\{\{|<figure|<div)/.test(trimmed);
        const isItalicMetaLine = /^\*Last verified:/i.test(trimmed);
        const hasInternalLink = /\]\((?:https?:\/\/(?:www\.)?techhavenus\.com)?\/article\//i.test(trimmed);
        const isFaqOrConclusion = /\b(frequently asked questions|faq|conclusion|final thoughts)\b/i.test(currentHeading);

        blocks.push({
          index: blocks.length,
          start: paraStart,
          end: endIdx,
          text: blockText,
          heading: currentHeading,
          isFaqOrConclusion,
          eligible: !isHeading && !isList && !isQuoteOrTable && !isMediaOrMarker && !isItalicMetaLine && !hasInternalLink && trimmed.length >= 75
        });
        paraLines = [];
        paraStart = -1;
      };

      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        const lineEnd = cursor + line.length;
        const trimmed = line.trim();

        if (/^(```|~~~)/.test(trimmed)) {
          flushPara(cursor > 0 ? cursor - 1 : 0);
          inCodeFence = !inCodeFence;
          cursor = lineEnd + 1;
          continue;
        }

        if (inCodeFence) {
          cursor = lineEnd + 1;
          continue;
        }

        const hMatch = trimmed.match(/^#{2,3}\s+(.+)$/);
        if (hMatch) {
          flushPara(cursor > 0 ? cursor - 1 : 0);
          currentHeading = hMatch[1].trim();
          cursor = lineEnd + 1;
          continue;
        }

        if (trimmed === '') {
          flushPara(cursor > 0 ? cursor - 1 : 0);
        } else {
          if (paraStart === -1) paraStart = cursor;
          paraLines.push(line);
        }

        cursor = lineEnd + 1;
      }
      flushPara(text.length);
      return blocks;
    }

    function maskExistingLinksAndCode(paragraphText) {
      // Replace existing [text](url) and `code` with spaces of identical length so character indices stay exact
      return paragraphText
        .replace(/`[^`]+`/g, (m) => ' '.repeat(m.length))
        .replace(/!?\[[^\]]*\]\([^)]*\)/g, (m) => ' '.repeat(m.length));
    }

    function tryFindInlinePhraseInBlock(blockText, suggestion) {
      const masked = maskExistingLinksAndCode(blockText);
      const candidates = Array.isArray(suggestion.anchor_candidates) ? [...suggestion.anchor_candidates] : [];

      for (const rawCand of candidates) {
        const cleanCand = String(rawCand || '').trim();
        if (cleanCand.length < 4 || cleanCand.split(/\s+/).length < 2) continue;
        const re = new RegExp(`\\b(${escapeRegExp(cleanCand)})\\b`, 'i');
        const m = re.exec(masked);
        if (m) {
          const origPhrase = blockText.slice(m.index, m.index + m[0].length);
          const updatedBlock = `${blockText.slice(0, m.index)}[${origPhrase}](${suggestion.url})${blockText.slice(m.index + m[0].length)}`;
          const ctxStart = Math.max(0, m.index - 42);
          const ctxEnd = Math.min(blockText.length, m.index + m[0].length + 42);
          const beforeSnip = (ctxStart > 0 ? '…' : '') + escapeHtml(blockText.slice(ctxStart, m.index));
          const afterSnip = escapeHtml(blockText.slice(m.index + m[0].length, ctxEnd)) + (ctxEnd < blockText.length ? '…' : '');
          return {
            mode: 'inline',
            anchorText: origPhrase,
            newBlockText: updatedBlock,
            previewHtml: `${beforeSnip}<mark>[${escapeHtml(origPhrase)}]</mark>${afterSnip}`
          };
        }
      }
      return null;
    }

    function computePlacementForSuggestion(mdText, suggestion, usedBlockIndices, templateIndex = 0) {
      const blocks = parseEligibleParagraphBlocks(mdText);
      let pool = blocks.filter((b, idx) => b.eligible && idx > 0 && !b.isFaqOrConclusion && !usedBlockIndices.has(b.index));
      if (pool.length === 0) {
        pool = blocks.filter((b) => b.eligible && !usedBlockIndices.has(b.index));
      }
      if (pool.length === 0) return null;

      const terms = [
        ...(Array.isArray(suggestion.matched_terms) ? suggestion.matched_terms : []),
        ...String(suggestion.focus_keyword || '').toLowerCase().split(/\s+/),
        ...String(suggestion.title || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/)
      ].filter((w) => w && w.length >= 3);

      let bestBlock = null;
      let bestScore = -1;

      for (const b of pool) {
        const hay = `${b.heading} ${b.text}`.toLowerCase();
        let sc = 0;
        for (const t of terms) {
          if (hay.includes(t)) sc += 2;
        }
        // Bonus if an exact inline multi-word anchor phrase exists inside this paragraph
        if (tryFindInlinePhraseInBlock(b.text, suggestion)) {
          sc += 15;
        }
        if (sc > bestScore) {
          bestScore = sc;
          bestBlock = b;
        }
      }

      if (!bestBlock) {
        bestBlock = pool[Math.min(templateIndex, pool.length - 1)];
      }

      const inlineMatch = tryFindInlinePhraseInBlock(bestBlock.text, suggestion);
      if (inlineMatch) {
        return {
          block: bestBlock,
          ...inlineMatch
        };
      }

      const fallbackAnchor = (suggestion.anchor_candidates && suggestion.anchor_candidates[0])
        || String(suggestion.title || '').split(/[:—–|]/)[0].trim()
        || suggestion.title;

      const tpl = CONTEXTUAL_TEMPLATES[templateIndex % CONTEXTUAL_TEMPLATES.length];
      const appendedSentence = tpl(fallbackAnchor, suggestion.url);
      const trimmedEnd = bestBlock.text.replace(/\s+$/, '');
      const needsPeriod = !/[.!?)"']$/.test(trimmedEnd);
      const updatedBlock = `${trimmedEnd}${needsPeriod ? '.' : ''} ${appendedSentence}`;

      const previewSentence = tpl('__ANCHOR__', suggestion.url);
      const [pBefore, pAfter] = previewSentence.split('[__ANCHOR__]');
      const cleanAfter = (pAfter || '').replace(`(${suggestion.url})`, '');

      return {
        block: bestBlock,
        mode: 'contextual',
        anchorText: fallbackAnchor,
        newBlockText: updatedBlock,
        previewHtml: `${escapeHtml(pBefore)}<mark>[${escapeHtml(fallbackAnchor)}]</mark>${escapeHtml(cleanAfter)}`
      };
    }

    function applySuggestionAtBestSpot(suggestion, templateIdx = 0) {
      if (!contentEl) return false;
      const md = contentEl.value || '';
      if (md.toLowerCase().includes(`/article/${suggestion.slug.toLowerCase()}`)) {
        return false;
      }

      const placement = computePlacementForSuggestion(md, suggestion, new Set(), templateIdx);
      if (!placement) {
        // Fallback if body is still empty or very short: append neatly at cursor
        const anchor = (suggestion.anchor_candidates && suggestion.anchor_candidates[0]) || suggestion.title;
        insertStandaloneBlockAtCursor(CONTEXTUAL_TEMPLATES[0](anchor, suggestion.url));
        dirty = true;
        return true;
      }

      undoBySlug.set(suggestion.slug, md);
      const nextMd = `${md.slice(0, placement.block.start)}${placement.newBlockText}${md.slice(placement.block.end)}`;
      contentEl.value = nextMd;
      dirty = true;
      return true;
    }

    function renderInternalLinkSuggestions() {
      if (!suggestBox) return;
      const md = contentEl ? contentEl.value : '';

      if (!currentSuggestions.length) {
        if (actionRow) actionRow.style.display = 'none';
        suggestBox.innerHTML = '<div style="font-size:0.8rem;color:#64748b;">No related published articles found yet.</div>';
        return;
      }

      const usedBlocks = new Set();
      let unplacedCount = 0;

      const cardsHtml = currentSuggestions.map((s, idx) => {
        const isPlaced = md.toLowerCase().includes(`/article/${s.slug.toLowerCase()}`);
        let placement = null;
        if (!isPlaced) {
          placement = computePlacementForSuggestion(md, s, usedBlocks, idx);
          if (placement && placement.block) {
            usedBlocks.add(placement.block.index);
            unplacedCount += 1;
          }
        }

        const spotLabel = isPlaced
          ? '✓ Already linked inside Article Body'
          : (placement
            ? `📍 ${placement.mode === 'inline' ? 'Inline phrase match' : 'Best section match'}: "${placement.block.heading}"`
            : '📍 Inserts at cursor position');

        const previewHtml = isPlaced
          ? `<span style="color:#15803d;font-weight:600;">Active link: /article/${escapeHtml(s.slug)}</span>`
          : (placement ? placement.previewHtml : `<mark>[${escapeHtml(s.title)}]</mark>`);

        const canUndo = isPlaced && undoBySlug.has(s.slug);

        return `
          <div class="int-link-card ${isPlaced ? 'is-placed' : ''}" data-slug="${escapeHtml(s.slug)}">
            <div class="int-link-head">
              <div class="int-link-title">${escapeHtml(s.title)}</div>
              <span class="badge badge-webp" style="flex-shrink:0;">${escapeHtml(s.category_name || 'Tech')}</span>
            </div>
            <div class="int-link-spot">${escapeHtml(spotLabel)}</div>
            <div class="int-link-preview">${previewHtml}</div>
            <div class="int-link-actions">
              ${!isPlaced ? `
                <button type="button" class="btn btn-primary btn-sm js-auto-place-link" data-idx="${idx}">+ Place at Spot</button>
                <button type="button" class="btn btn-outline btn-sm js-cursor-place-link" data-idx="${idx}">At Cursor</button>
              ` : `
                <span class="badge badge-pub">✓ Linked</span>
                ${canUndo ? `<button type="button" class="btn btn-outline btn-sm js-undo-link" data-slug="${escapeHtml(s.slug)}">Undo</button>` : ''}
              `}
            </div>
          </div>
        `;
      }).join('');

      if (actionRow) {
        actionRow.style.display = unplacedCount > 0 ? 'block' : 'none';
      }

      suggestBox.innerHTML = `<div class="int-link-list">${cardsHtml}</div>`;

      suggestBox.querySelectorAll('.js-auto-place-link').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number.parseInt(btn.dataset.idx, 10);
          const s = currentSuggestions[idx];
          if (!s) return;
          applySuggestionAtBestSpot(s, idx);
          updateSeoPreviewAndScore();
          renderInternalLinkSuggestions();
        });
      });

      suggestBox.querySelectorAll('.js-cursor-place-link').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number.parseInt(btn.dataset.idx, 10);
          const s = currentSuggestions[idx];
          if (!s || !contentEl) return;
          undoBySlug.set(s.slug, contentEl.value);
          const anchor = (s.anchor_candidates && s.anchor_candidates[0]) || String(s.title).split(/[:—–|]/)[0].trim() || s.title;
          const linkMd = `[${anchor}](${s.url})`;
          const pos = Math.max(0, Math.min(contentEl.value.length, lastContentCursor));
          contentEl.setRangeText(linkMd, pos, pos, 'end');
          contentEl.focus();
          recordContentCursor();
          dirty = true;
          updateSeoPreviewAndScore();
          renderInternalLinkSuggestions();
        });
      });

      suggestBox.querySelectorAll('.js-undo-link').forEach((btn) => {
        btn.addEventListener('click', () => {
          const slug = btn.dataset.slug;
          if (!contentEl || !slug) return;
          const linkPattern = new RegExp(`\\[([^\\]]+)\\]\\((?:https?:\\/\\/(?:www\\.)?techhavenus\\.com)?\\/article\\/${escapeRegExp(slug)}\\)`, 'gi');
          // First check if it was an appended contextual sentence; if so remove the sentence cleanly, else unwrap anchor
          let val = contentEl.value;
          const sentencePatterns = [
            new RegExp(`\\s*For related setup details and context, see our guide on \\[(?:[^\\]]+)\\]\\((?:https?:\\/\\/[^)]+)?\\/article\\/${escapeRegExp(slug)}\\)\\.`, 'gi'),
            new RegExp(`\\s*If you want a step-by-step walkthrough on a connected topic, check out \\[(?:[^\\]]+)\\]\\((?:https?:\\/\\/[^)]+)?\\/article\\/${escapeRegExp(slug)}\\)\\.`, 'gi'),
            new RegExp(`\\s*You can also compare this alongside our breakdown of \\[(?:[^\\]]+)\\]\\((?:https?:\\/\\/[^)]+)?\\/article\\/${escapeRegExp(slug)}\\)\\.`, 'gi'),
            new RegExp(`\\s*For deeper troubleshooting and practical tips, read \\[(?:[^\\]]+)\\]\\((?:https?:\\/\\/[^)]+)?\\/article\\/${escapeRegExp(slug)}\\)\\.`, 'gi')
          ];
          let removedSentence = false;
          for (const sp of sentencePatterns) {
            if (sp.test(val)) {
              val = val.replace(sp, '');
              removedSentence = true;
            }
          }
          if (!removedSentence) {
            val = val.replace(linkPattern, '$1');
          }
          contentEl.value = val;
          undoBySlug.delete(slug);
          dirty = true;
          updateSeoPreviewAndScore();
          renderInternalLinkSuggestions();
        });
      });
    }

    async function fetchSmartInternalLinks() {
      if (!suggestBox) return;
      suggestBox.innerHTML = '<div style="font-size:0.8rem;color:#64748b;">Analyzing article sections &amp; matching related posts...</div>';
      try {
        const res = await fetch('/admin/api/seo/internal-links', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-csrf-token': csrfToken
          },
          body: JSON.stringify({
            exclude_id: postForm.dataset.postId || '0',
            slug: slugEl?.value || '',
            title: titleEl?.value || '',
            subtitle: subtitleEl?.value || '',
            focus_keyword: focusKwEl?.value || '',
            meta_tags: metaTagsEl?.value || '',
            category_id: categoryEl?.value || '0',
            content_md: contentEl?.value || ''
          })
        });
        const data = await res.json();
        if (!data.ok || !Array.isArray(data.suggestions)) {
          suggestBox.innerHTML = '<div style="font-size:0.8rem;color:#dc2626;">Could not load internal link suggestions.</div>';
          return;
        }
        currentSuggestions = data.suggestions;
        renderInternalLinkSuggestions();
      } catch (err) {
        suggestBox.innerHTML = `<div style="font-size:0.8rem;color:#dc2626;">Error: ${escapeHtml(err.message)}</div>`;
      }
    }

    if (suggestBtn) {
      suggestBtn.addEventListener('click', fetchSmartInternalLinks);
    }

    if (autoPlaceAllBtn) {
      autoPlaceAllBtn.addEventListener('click', () => {
        if (!currentSuggestions.length || !contentEl) return;
        let placedNow = 0;
        const existingCnt = countInternalLinksInMarkdown(contentEl.value);
        const maxToReach = Math.max(1, 3 - existingCnt);

        for (let i = 0; i < currentSuggestions.length && placedNow < maxToReach; i += 1) {
          const s = currentSuggestions[i];
          if (contentEl.value.toLowerCase().includes(`/article/${s.slug.toLowerCase()}`)) continue;
          if (applySuggestionAtBestSpot(s, i)) {
            placedNow += 1;
          }
        }
        updateSeoPreviewAndScore();
        renderInternalLinkSuggestions();
      });
    }

    // =========================================================================
    // 5. YouTube URL Live Validation, Publish Status & Dev.to Hook Builder
    // =========================================================================
    const videoUrlEl = document.getElementById('videoUrl');
    const videoUrlHintEl = document.getElementById('videoUrlHint');
    function validateVideoUrlInput() {
      if (!videoUrlEl || !videoUrlHintEl) return;
      let val = videoUrlEl.value.trim();
      if (!val) {
        videoUrlHintEl.style.color = '#64748b';
        videoUrlHintEl.textContent = 'Supports youtube.com/watch?v=..., youtu.be/..., /shorts/..., or /embed/...';
        return;
      }
      if (!/^https?:\/\//i.test(val)) val = 'https://' + val;
      try {
        const u = new URL(val);
        const h = u.hostname.toLowerCase();
        const isYt = h.includes('youtube.com') || h.includes('youtu.be') || h.includes('youtube-nocookie.com');
        let vid = '';
        let isShort = false;
        if (h.includes('youtu.be')) {
          vid = u.pathname.replace(/^\/+/, '').split('/')[0] || '';
        } else if (u.pathname.startsWith('/shorts/')) {
          vid = u.pathname.split('/')[2] || '';
          isShort = true;
        } else if (u.pathname.startsWith('/embed/') || u.pathname.startsWith('/live/') || u.pathname.startsWith('/v/')) {
          vid = u.pathname.split('/')[2] || '';
        } else {
          vid = u.searchParams.get('v') || '';
        }
        if (isYt && /^[a-zA-Z0-9_-]{6,20}$/.test(vid)) {
          videoUrlHintEl.style.color = '#16a34a';
          videoUrlHintEl.textContent = `Valid YouTube ${isShort ? 'Short' : 'Video'} detected (ID: ${vid})`;
        } else {
          videoUrlHintEl.style.color = '#d97706';
          videoUrlHintEl.textContent = 'Could not detect a valid YouTube video ID. Example: https://www.youtube.com/watch?v=dQw4w9WgXcQ';
        }
      } catch {
        videoUrlHintEl.style.color = '#d97706';
        videoUrlHintEl.textContent = 'Invalid URL format. Example: https://www.youtube.com/watch?v=dQw4w9WgXcQ';
      }
    }
    if (videoUrlEl) {
      videoUrlEl.addEventListener('input', validateVideoUrlInput);
      validateVideoUrlInput();
    }

    const postStatusEl = document.getElementById('postStatus');
    const primaryPublishBtn = document.getElementById('primaryPublishBtn');
    const scheduleDateField = document.getElementById('scheduleDateField');
    const publishedAtInput = document.getElementById('publishedAt');
    if (postStatusEl) {
      const syncStatusUi = () => {
        const s = postStatusEl.value;
        if (scheduleDateField) {
          const isScheduled = s === 'scheduled';
          scheduleDateField.style.display = isScheduled ? 'block' : 'none';
          if (isScheduled && publishedAtInput && !publishedAtInput.value) {
            const oneHourAhead = new Date(Date.now() + 60 * 60 * 1000).toISOString().slice(0, 16);
            publishedAtInput.value = oneHourAhead;
          }
        }
        if (primaryPublishBtn && primaryPublishBtn.value === 'publish') {
          const iconSvg = '<svg class="lucide lucide-send" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z"/><path d="m21.854 2.147-10.94 10.939"/></svg> ';
          if (s === 'scheduled') {
            primaryPublishBtn.innerHTML = iconSvg + 'Schedule Article';
          } else if (s === 'in_review') {
            primaryPublishBtn.innerHTML = iconSvg + 'Submit for Review';
          } else {
            primaryPublishBtn.innerHTML = iconSvg + 'Publish Article';
          }
        }
      };
      postStatusEl.addEventListener('change', syncStatusUi);
      syncStatusUi();
    }

    function buildClientDevtoHook() {
      const rawMd = String(contentEl?.value || '')
        .replace(/\{\{\s*image\s*[:_-]?\s*[1-9](?:\s*[|:-]\s*[^}]*)?\s*\}\}/gi, '')
        .replace(/\r\n/g, '\n')
        .trim();
      const rawTakeaways = String(document.getElementById('keyTakeaways')?.value || '')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);

      const lines = rawMd.split('\n');
      const introLines = [];
      const h2Sections = [];
      let currentH2 = null;

      for (const line of lines) {
        const m = line.match(/^##\s+(.+)$/);
        if (m) {
          if (currentH2) h2Sections.push(currentH2);
          currentH2 = { heading: m[1].trim(), bodyLines: [] };
        } else if (currentH2) {
          currentH2.bodyLines.push(line);
        } else {
          introLines.push(line);
        }
      }
      if (currentH2) h2Sections.push(currentH2);

      const parts = [];
      const intro = introLines.join('\n').trim();
      if (intro) {
        parts.push(intro);
      } else if (subtitleEl?.value.trim() || excerptEl?.value.trim()) {
        parts.push((subtitleEl?.value || excerptEl?.value || '').trim());
      }

      if (rawTakeaways.length > 0) {
        parts.push('### Key Highlights\n' + rawTakeaways.slice(0, 4).map((t) => `- ${t}`).join('\n'));
      }

      if (h2Sections.length > 0) {
        const first = h2Sections[0];
        const firstBody = first.bodyLines.join('\n').trim();
        if (firstBody) {
          parts.push(`## ${first.heading}\n\n${firstBody}`);
        }
      }

      const remaining = h2Sections
        .slice(1)
        .map((s) => s.heading.replace(/\?*$/, '').trim())
        .filter((h) => h && !/^(conclusion|final thoughts|summary|frequently asked questions|faq)$/i.test(h))
        .slice(0, 4);

      const ctaHook = remaining.length > 0
        ? `In the full guide on TechHaven US, we cover: ${remaining.join(' • ')} — plus complete step-by-step instructions and verified FAQs.`
        : 'Read the complete step-by-step breakdown, comparison tables, and verified FAQs in the full guide on TechHaven US.';

      return {
        hookMd: parts.join('\n\n').trim(),
        ctaHook
      };
    }

    const genDevtoBtn = document.getElementById('generateDevtoHookBtn');
    if (genDevtoBtn) {
      genDevtoBtn.addEventListener('click', () => {
        const devtoHookEl = document.getElementById('devtoHookMd');
        const devtoCtaEl = document.getElementById('devtoCtaHook');
        const built = buildClientDevtoHook();
        if (!built.hookMd) {
          alert('Write or import your Article Body first, then click Auto-Generate Hook!');
          return;
        }
        if (devtoHookEl) devtoHookEl.value = built.hookMd;
        if (devtoCtaEl) devtoCtaEl.value = built.ctaHook;
        dirty = true;
      });
    }

    // =========================================================================
    // 6. JSON Article Importer (Auto-Fills Text + Up to 3 Body Image SEO Slots)
    // =========================================================================
    const jsonImportBtn = document.getElementById('jsonImportBtn');
    const jsonImportInput = document.getElementById('jsonImportInput');
    const jsonImportStatus = document.getElementById('jsonImportStatus');

    function showJsonStatus(message, isError = false) {
      if (!jsonImportStatus) return;
      jsonImportStatus.textContent = message;
      jsonImportStatus.className = isError ? 'alert alert-error' : 'alert alert-success';
      jsonImportStatus.style.display = 'block';
    }

    function pickFirst(obj, keys) {
      for (const k of keys) {
        if (obj && Object.prototype.hasOwnProperty.call(obj, k) && obj[k] !== null && obj[k] !== undefined) {
          const val = obj[k];
          if (typeof val === 'string' && val.trim() === '') continue;
          if (Array.isArray(val) && val.length === 0) continue;
          return val;
        }
      }
      return undefined;
    }

    function formatLinesList(val, pairKeys) {
      if (typeof val === 'string') return val.trim();
      if (!Array.isArray(val)) return '';
      return val
        .map((item) => {
          if (typeof item === 'string') return item.trim();
          if (item && typeof item === 'object' && pairKeys) {
            const left = String(item[pairKeys[0]] || '').trim();
            const right = String(item[pairKeys[1]] || '').trim();
            if (left && right) return `${left} | ${right}`;
            return left || right;
          }
          return '';
        })
        .filter(Boolean)
        .join('\n');
    }

    if (jsonImportBtn && jsonImportInput) {
      jsonImportBtn.addEventListener('click', () => jsonImportInput.click());
      jsonImportInput.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          const rawText = await file.text();
          const parsed = JSON.parse(rawText);
          const data = Array.isArray(parsed) ? parsed[0] : (parsed && typeof parsed.article === 'object' ? parsed.article : parsed);
          if (!data || typeof data !== 'object') {
            throw new Error('JSON must be an object containing article fields.');
          }

          let filledCount = 0;
          const setVal = (el, val) => {
            if (!el || val === undefined) return;
            const str = String(val).trim();
            if (!str) return;
            el.value = str;
            filledCount += 1;
          };

          const importedTitle = pickFirst(data, ['title', 'headline', 'h1']);
          const importedSubtitle = pickFirst(data, ['subtitle', 'deck', 'sub_headline']);
          const importedSlug = pickFirst(data, ['slug', 'url_slug', 'permalink']);
          const importedExcerpt = pickFirst(data, ['excerpt', 'short_excerpt', 'summary']);
          const importedBody = pickFirst(data, ['content_md', 'content', 'body', 'article_body', 'markdown']);

          setVal(titleEl, importedTitle);
          setVal(subtitleEl, importedSubtitle);
          if (importedSlug !== undefined) {
            setVal(slugEl, slugify(importedSlug));
            slugTouched = true;
          } else if (importedTitle !== undefined && slugEl && !slugEl.value.trim()) {
            slugEl.value = slugify(importedTitle);
          }
          setVal(excerptEl, importedExcerpt);
          setVal(contentEl, importedBody);

          setVal(focusKwEl, pickFirst(data, ['focus_keyword', 'primary_keyword']));
          setVal(metaTitleEl, pickFirst(data, ['meta_title', 'seo_title']));
          setVal(metaSubtitleEl, pickFirst(data, ['meta_subtitle', 'seo_subtitle']));
          setVal(metaDescEl, pickFirst(data, ['meta_description', 'seo_description']));
          const importedTags = pickFirst(data, ['meta_tags', 'tags', 'keywords']);
          if (importedTags !== undefined) {
            const tagsStr = Array.isArray(importedTags)
              ? importedTags.map((t) => String(t).trim()).filter(Boolean).join(', ')
              : String(importedTags).trim();
            setVal(metaTagsEl, tagsStr);
          }
          setVal(document.getElementById('canonicalUrl'), pickFirst(data, ['canonical_url']));

          const importedTakeaways = pickFirst(data, ['key_takeaways', 'key_takeaways_text', 'takeaways']);
          if (importedTakeaways !== undefined) {
            setVal(document.getElementById('keyTakeaways'), formatLinesList(importedTakeaways));
          }
          setVal(document.getElementById('whatsNew'), pickFirst(data, ['whats_new']));
          const importedFactCheck = pickFirst(data, ['fact_check_status']);
          const factCheckEl = document.getElementById('factCheckStatus');
          if (importedFactCheck !== undefined && factCheckEl) {
            const matchOpt = Array.from(factCheckEl.options).find((o) => o.value.toLowerCase() === String(importedFactCheck).trim().toLowerCase());
            if (matchOpt) {
              factCheckEl.value = matchOpt.value;
              filledCount += 1;
            }
          }
          setVal(document.getElementById('lastFactChecked'), pickFirst(data, ['last_fact_checked']));
          const importedCorrections = pickFirst(data, ['corrections', 'corrections_text']);
          if (importedCorrections !== undefined) {
            setVal(document.getElementById('correctionsLog'), formatLinesList(importedCorrections, ['date', 'note']));
          }

          setVal(videoUrlEl, pickFirst(data, ['video_url']));
          setVal(document.getElementById('videoTitle'), pickFirst(data, ['video_title']));
          setVal(document.getElementById('videoDuration'), pickFirst(data, ['video_duration']));
          const shortCheck = postForm.querySelector('input[name="video_is_short"]');
          if (shortCheck && data.video_is_short !== undefined) {
            shortCheck.checked = Boolean(data.video_is_short);
          }

          setVal(featTitleEl, pickFirst(data, ['featured_image_title']));
          setVal(featAltEl, pickFirst(data, ['featured_image_alt']));
          setVal(featCaptionEl, pickFirst(data, ['featured_image_caption']));
          setVal(featDescEl, pickFirst(data, ['featured_image_description']));

          // Import Body Images SEO Slots (Array or Flat Keys + Marker Auto-Detection)
          let importedBodySlotsCount = 0;
          const rawBodyImages = pickFirst(data, ['body_images', 'in_article_images', 'inline_images', 'article_images']);
          const normalizedImportSlots = [];

          if (Array.isArray(rawBodyImages)) {
            rawBodyImages.slice(0, MAX_BODY_SLOTS).forEach((bi, idx) => {
              if (bi && typeof bi === 'object') {
                normalizedImportSlots.push({
                  slot: Number.parseInt(bi.slot ?? bi.index ?? (idx + 1), 10) || (idx + 1),
                  label: String(bi.label || bi.section || bi.name || '').trim(),
                  title: String(bi.title || bi.meta_title || bi.image_title || '').trim(),
                  alt: String(bi.alt || bi.alt_text || bi.image_alt || '').trim(),
                  caption: String(bi.caption || bi.image_caption || '').trim(),
                  description: String(bi.description || bi.image_description || '').trim()
                });
              }
            });
          } else {
            // Support flat fallback keys body_image_1_title ... body_image_3_description
            for (const sNum of [1, 2, 3]) {
              const ft = pickFirst(data, [`body_image_${sNum}_title`]);
              const fa = pickFirst(data, [`body_image_${sNum}_alt`]);
              const fc = pickFirst(data, [`body_image_${sNum}_caption`]);
              const fd = pickFirst(data, [`body_image_${sNum}_description`]);
              const fl = pickFirst(data, [`body_image_${sNum}_label`]);
              if (ft || fa || fc || fd || fl) {
                normalizedImportSlots.push({
                  slot: sNum,
                  label: String(fl || '').trim(),
                  title: String(ft || '').trim(),
                  alt: String(fa || '').trim(),
                  caption: String(fc || '').trim(),
                  description: String(fd || '').trim()
                });
              }
            }
          }

          if (normalizedImportSlots.length > 0 || (contentEl && /\{\{\s*image\s*[:_-]?\s*[1-3]/i.test(contentEl.value))) {
            for (const sNum of [1, 2, 3]) {
              const prevUploadedUrl = slotStates[sNum].url;
              const prevThumb = slotStates[sNum].thumb_url;
              slotStates[sNum] = createEmptySlotState(sNum);
              if (prevUploadedUrl) {
                slotStates[sNum].url = prevUploadedUrl;
                slotStates[sNum].thumb_url = prevThumb;
              }
            }

            for (const item of normalizedImportSlots) {
              if (item.slot >= 1 && item.slot <= MAX_BODY_SLOTS) {
                const st = slotStates[item.slot];
                st.active = true;
                st.label = item.label;
                st.title = item.title;
                st.alt = item.alt;
                st.caption = item.caption;
                st.description = item.description;
                importedBodySlotsCount += 1;
                filledCount += 1;
              }
            }

            // Also activate any {{image:1..3 | Label}} markers present in content_md
            const mdNow = contentEl ? contentEl.value : '';
            for (const sNum of [1, 2, 3]) {
              const m = mdNow.match(buildSlotMarkerRegex(sNum));
              if (m) {
                if (!slotStates[sNum].active) importedBodySlotsCount += 1;
                slotStates[sNum].active = true;
                if (m[1] && !slotStates[sNum].label) {
                  slotStates[sNum].label = m[1].trim();
                }
              }
              syncSlotInputsFromState(sNum);
            }

            const firstSlotEl = document.querySelector('.body-img-slot[data-slot="1"]');
            if (firstSlotEl && slotStates[1].active) firstSlotEl.open = true;
            refreshBodySlotsHeaderAndBadges();
          }

          // Dev.to Hook & Cliffhanger fields
          const devtoHookEl = document.getElementById('devtoHookMd');
          const devtoCtaEl = document.getElementById('devtoCtaHook');
          const importedDevtoHook = pickFirst(data, ['devto_hook_md', 'devto_teaser_md', 'devto_hook']);
          const importedDevtoCta = pickFirst(data, ['devto_cta_hook', 'devto_cta', 'devto_cliffhanger']);
          if (importedDevtoHook !== undefined) {
            setVal(devtoHookEl, importedDevtoHook);
          }
          if (importedDevtoCta !== undefined) {
            setVal(devtoCtaEl, importedDevtoCta);
          }
          if ((!importedDevtoHook || !importedDevtoCta) && typeof buildClientDevtoHook === 'function') {
            const built = buildClientDevtoHook();
            if (!importedDevtoHook && devtoHookEl && built.hookMd) {
              devtoHookEl.value = built.hookMd;
            }
            if (!importedDevtoCta && devtoCtaEl && built.ctaHook) {
              devtoCtaEl.value = built.ctaHook;
            }
          }

          updateSeoPreviewAndScore();
          validateVideoUrlInput();
          fetchSmartInternalLinks();
          dirty = true;

          if (filledCount === 0) {
            showJsonStatus(`Loaded "${file.name}", but no matching article fields were found. Check the JSON key names.`, true);
          } else {
            const slotMsg = importedBodySlotsCount > 0 ? ` (${importedBodySlotsCount} Body Image SEO slots ready)` : '';
            showJsonStatus(`Imported ${filledCount} fields from "${file.name}"${slotMsg}! Upload your Featured Thumbnail + Body Images, review Suggested Internal Links, then Publish.`);
          }
        } catch (err) {
          showJsonStatus(`Invalid JSON file: ${err.message}`, true);
        } finally {
          jsonImportInput.value = '';
        }
      });
    }

    // Draft Autosave (LocalStorage + Server API for existing articles)
    const autosaveLabel = document.getElementById('autosaveStatus');
    const postId = postForm.dataset.postId;
    const localKey = `th_draft_${postId || 'new'}`;
    [titleEl, subtitleEl, contentEl].filter(Boolean).forEach((el) => {
      el.addEventListener('input', () => {
        dirty = true;
        if (autosaveLabel) autosaveLabel.textContent = 'Unsaved edits...';
      });
    });

    setInterval(async () => {
      if (!dirty) return;
      dirty = false;
      syncBodyImagesHiddenJson();
      localStorage.setItem(localKey, JSON.stringify({
        title: titleEl?.value || '',
        subtitle: subtitleEl?.value || '',
        content_md: contentEl?.value || '',
        body_images_json: bodyImagesJsonInput?.value || '[]',
        ts: Date.now()
      }));
      if (postId) {
        try {
          const res = await fetch(`/admin/api/posts/${postId}/autosave`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrfToken },
            body: JSON.stringify({
              title: titleEl?.value || '',
              subtitle: subtitleEl?.value || '',
              content_md: contentEl?.value || '',
              body_images_json: bodyImagesJsonInput?.value || '[]'
            })
          });
          const data = await res.json();
          if (autosaveLabel) autosaveLabel.textContent = data.ok ? `Autosaved at ${data.savedAt}` : 'Saved locally';
        } catch {
          if (autosaveLabel) autosaveLabel.textContent = 'Saved locally';
        }
      } else if (autosaveLabel) {
        autosaveLabel.textContent = `Draft cached locally (${new Date().toLocaleTimeString('en-US')})`;
      }
    }, 20000);
  }

  // Standalone Media Library Page
  const mediaDropzone = document.getElementById('mediaLibraryDropzone');
  const mediaFileInput = document.getElementById('mediaLibraryInput');
  const mediaProgress = document.getElementById('mediaUploadProgress');

  if (mediaDropzone && mediaFileInput) {
    const handleBulkUpload = async (files) => {
      for (const file of files) {
        if (mediaProgress) mediaProgress.textContent = `Converting ${file.name} to WebP...`;
        try {
          await uploadImageToWebp(file, {
            title: document.getElementById('newMediaTitle')?.value || '',
            alt_text: document.getElementById('newMediaAlt')?.value || '',
            caption: document.getElementById('newMediaCaption')?.value || '',
            description: document.getElementById('newMediaDescription')?.value || ''
          });
        } catch (err) {
          alert(`Failed on ${file.name}: ${err.message}`);
        }
      }
      window.location.reload();
    };

    mediaDropzone.addEventListener('click', () => mediaFileInput.click());
    mediaFileInput.addEventListener('change', (e) => handleBulkUpload(e.target.files));
    mediaDropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      mediaDropzone.classList.add('dragover');
    });
    mediaDropzone.addEventListener('dragleave', () => mediaDropzone.classList.remove('dragover'));
    mediaDropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      mediaDropzone.classList.remove('dragover');
      handleBulkUpload(e.dataTransfer.files);
    });
  }

  document.querySelectorAll('.js-save-media-meta').forEach((form) => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = form.dataset.id;
      const body = {
        title: form.querySelector('[name="title"]').value,
        alt_text: form.querySelector('[name="alt_text"]').value,
        caption: form.querySelector('[name="caption"]').value,
        description: form.querySelector('[name="description"]')?.value || ''
      };
      const res = await fetch(`/admin/api/media/${id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrfToken },
        body: JSON.stringify(body)
      });
      const data = await res.json();
      const statusEl = form.querySelector('.js-meta-status');
      if (statusEl) statusEl.textContent = data.ok ? 'Saved!' : (data.error || 'Error');
    });
  });

  document.querySelectorAll('.js-delete-media').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('Delete this WebP file permanently?')) return;
      const id = btn.dataset.id;
      const res = await fetch(`/admin/api/media/${id}`, {
        method: 'DELETE',
        headers: { 'x-csrf-token': csrfToken }
      });
      const data = await res.json();
      if (data.ok) btn.closest('.media-card')?.remove();
    });
  });

  document.querySelectorAll('.js-copy-url').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(btn.dataset.copy);
        const orig = btn.textContent;
        btn.textContent = 'Copied!';
        setTimeout(() => { btn.textContent = orig; }, 1400);
      } catch {}
    });
  });
})();
