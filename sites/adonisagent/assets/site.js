(() => {
  'use strict';

  const root = document.documentElement;
  const themeMeta = document.querySelector('meta[name="theme-color"]');

  // ── 1. OBSIDIAN (DARK) <-> CREAM (LIGHT) THEME TOGGLE ──────────────────────
  const THEME_KEY = 'adonis-site-theme';
  const themeBtns = Array.from(document.querySelectorAll('[data-theme-toggle]'));

  function applyTheme(mode) {
    const light = mode === 'light';
    if (light) root.setAttribute('data-theme', 'light');
    else root.removeAttribute('data-theme');
    if (themeMeta) themeMeta.setAttribute('content', light ? '#F3EFE8' : '#000000');
    themeBtns.forEach((btn) => {
      btn.setAttribute('aria-pressed', light ? 'true' : 'false');
      btn.setAttribute('aria-label', light ? 'Switch to Obsidian dark mode' : 'Switch to Cream light mode');
      btn.setAttribute('title', light ? 'Switch to Obsidian dark mode' : 'Switch to Cream light mode');
    });
    try {
      localStorage.setItem(THEME_KEY, light ? 'light' : 'dark');
    } catch {}
  }

  let initialTheme = 'dark';
  try {
    const stored = localStorage.getItem(THEME_KEY);
    if (stored === 'light' || stored === 'dark') initialTheme = stored;
  } catch {}
  applyTheme(initialTheme);

  themeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const isLight = root.getAttribute('data-theme') === 'light';
      applyTheme(isLight ? 'dark' : 'light');
    });
  });

  // ── 2. MOBILE NAVIGATION DRAWER ────────────────────────────────────────────
  const mobToggle = document.getElementById('mob-menu-btn');
  const mobDrawer = document.getElementById('mob-drawer');
  if (mobToggle && mobDrawer) {
    const closeMob = () => {
      mobDrawer.hidden = true;
      mobToggle.setAttribute('aria-expanded', 'false');
    };
    mobToggle.addEventListener('click', () => {
      const open = mobDrawer.hidden;
      mobDrawer.hidden = !open;
      mobToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    mobDrawer.querySelectorAll('a, button[data-demo]').forEach((el) => {
      el.addEventListener('click', closeMob);
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !mobDrawer.hidden) closeMob();
    });
  }

  // ── 3. HERO WORKSPACE SCREENSHOT SWITCHER (DUAL-MODE REAL CAPTURES) ────────
  const HERO_VIEWS = {
    adonis: {
      wall: 'shot-stage',
      dark: '/sites/adonisagent/assets/shot-adonis-dark.webp',
      light: '/sites/adonisagent/assets/shot-adonis-light.webp',
      alt: 'Adonis daily operations cockpit with morning brief and composer',
      caption: 'Live /adonis cockpit — Morning Operations Brief, workspace tabs, and single-agent composer.',
    },
    routines: {
      wall: 'shot-stage shot-stage--2',
      dark: '/sites/adonisagent/assets/shot-routines-dark.webp',
      light: '/sites/adonisagent/assets/shot-routines-light.webp',
      alt: 'Adonis Routines screen with Shadow, Approve, and Autopilot tiers',
      caption: 'Live /adonis?tab=routines — Graduated Autonomy tiers with hard clinical & spend guardrails.',
    },
    memory: {
      wall: 'shot-stage shot-stage--3',
      dark: '/sites/adonisagent/assets/shot-memory-dark.webp',
      light: '/sites/adonisagent/assets/shot-memory-light.webp',
      alt: 'Adonis Studio Memory plain-Markdown workspace rules editor',
      caption: 'Live /adonis?tab=memory — One transparent plain-Markdown file read before every reply and brief.',
    },
    retention: {
      wall: 'shot-stage shot-stage--4',
      dark: '/sites/adonisagent/assets/shot-retention-dark.webp',
      light: '/sites/adonisagent/assets/shot-retention-light.webp',
      alt: 'Adonis Clients At-Risk retention screen with explainable churn scores',
      caption: 'Live /clients?filter=at-risk — Explainable churn risk signals with 1-click Adonis check-in drafts.',
    },
    myapp: {
      wall: 'shot-stage shot-stage--5',
      dark: '/sites/adonisagent/assets/shot-myapp-dark.webp',
      light: '/sites/adonisagent/assets/shot-myapp-light.webp',
      alt: 'Adonis Client App Theme Studio with live mobile app preview',
      caption: 'Live /my-app — Branded member mobile app presets, typography, and real-time preview.',
    },
  };

  const heroStage = document.getElementById('hero-shot-stage');
  const heroDarkImg = document.getElementById('hero-shot-dark');
  const heroLightImg = document.getElementById('hero-shot-light');
  const heroCaption = document.getElementById('hero-shot-caption');
  const heroTabs = Array.from(document.querySelectorAll('[data-hero-tab]'));

  heroTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      const key = tab.getAttribute('data-hero-tab');
      const view = key ? HERO_VIEWS[key] : null;
      if (!view || !heroStage || !heroDarkImg || !heroLightImg) return;
      heroTabs.forEach((t) => t.setAttribute('aria-selected', t === tab ? 'true' : 'false'));
      heroStage.className = view.wall;
      heroDarkImg.setAttribute('src', view.dark);
      heroDarkImg.setAttribute('alt', view.alt);
      heroLightImg.setAttribute('src', view.light);
      heroLightImg.setAttribute('alt', view.alt);
      if (heroCaption) heroCaption.textContent = view.caption;
    });
  });

  // ── 4. LIVE HOLD-TO-APPROVE GATE (650ms COMMIT) ────────────────────────────
  const PROPOSALS = [
    {
      channel: 'WhatsApp · Inbound lead',
      person: 'Eoin Brennan',
      tier: 'Approve first',
      title: 'Reply to marathon recovery enquiry with two open Friday slots',
      draft:
        'Hi Eoin — thanks for getting in touch. For marathon recovery we recommend our 3-session Contrast & Recovery Intro Pack (EUR 95). We have space in Contrast Suite B this Friday at 17:30 or 18:45 — want me to hold one of those for you?',
      doneNote: 'Approved — WhatsApp reply queued to Eoin Brennan and logged on his timeline.',
    },
    {
      channel: 'Retention · Churn score 85',
      person: 'Hannah Doyle',
      tier: 'Approve first',
      title: 'Personal check-in for member absent 24 days with 2 expiring credits',
      draft:
        'Hi Hannah — hope training has been going well. Just a quick note that you have 2 Contrast sessions left on your 10-pack before next Thursday. We have quiet slots Tuesday 18:00 or Thursday 17:30 if you want to drop in.',
      doneNote: 'Approved — check-in dispatched to Hannah Doyle with direct 1-tap rebook link.',
    },
    {
      channel: 'Paid Ads · Daily guard',
      person: 'Meta Ads · Dublin 2',
      tier: 'Capped EUR 120/day',
      title: 'Shift EUR 15/day from fatigued video set to winning Contrast static set',
      draft:
        'Ad set "Contrast Intro — Static 02" converted 4 booked intro packs at EUR 18.40 CPL over 72h, while "Reel B" reached frequency 3.9 with 0 bookings. Shift EUR 15/day within your 15% daily cap.',
      doneNote: 'Approved — EUR 15/day budget rebalance applied within safety ceiling.',
    },
  ];

  const gateEl = document.getElementById('hero-gate');
  const holdBtn = document.getElementById('hold-gate-btn');
  const holdFill = document.getElementById('hold-gate-fill');
  const holdIcon = document.getElementById('hold-gate-icon');
  const holdLabel = document.getElementById('hold-gate-label');
  const gateStatus = document.getElementById('gate-status');
  const gateChannel = document.getElementById('gate-channel');
  const gatePerson = document.getElementById('gate-person');
  const gateTier = document.getElementById('gate-tier');
  const gateTitle = document.getElementById('gate-title');
  const gateDraft = document.getElementById('gate-draft');
  const gateFeedback = document.getElementById('gate-feedback');
  const nextGateBtn = document.getElementById('gate-next-btn');

  if (gateEl && holdBtn && holdFill && holdIcon && holdLabel) {
    let idx = 0;
    let rafId = 0;
    let startTs = 0;
    let holding = false;
    const HOLD_MS = 650;

    function renderProposal() {
      const p = PROPOSALS[idx];
      gateEl.setAttribute('data-state', 'armed');
      if (gateStatus) {
        gateStatus.textContent = 'Awaiting approval · 0 sent';
        gateStatus.classList.remove('is-approved');
      }
      if (gateChannel) gateChannel.textContent = p.channel;
      if (gatePerson) gatePerson.textContent = p.person;
      if (gateTier) gateTier.textContent = p.tier;
      if (gateTitle) gateTitle.textContent = p.title;
      if (gateDraft) gateDraft.textContent = p.draft;
      holdFill.style.width = '0%';
      holdIcon.setAttribute('href', '#aa-lock');
      holdLabel.textContent = 'Hold to approve';
      if (gateFeedback) {
        gateFeedback.textContent = 'Press and hold for 0.65s — releasing early cancels with zero action.';
      }
    }

    function commitApproval() {
      holding = false;
      cancelAnimationFrame(rafId);
      const p = PROPOSALS[idx];
      gateEl.setAttribute('data-state', 'approved');
      holdFill.style.width = '100%';
      holdIcon.setAttribute('href', '#aa-check');
      holdLabel.textContent = 'Approved';
      if (gateStatus) {
        gateStatus.textContent = 'Approved & logged';
        gateStatus.classList.add('is-approved');
      }
      if (gateFeedback) gateFeedback.textContent = p.doneNote;
    }

    function tick(ts) {
      if (!holding) return;
      const pct = Math.min(1, (ts - startTs) / HOLD_MS);
      holdFill.style.width = `${(pct * 100).toFixed(1)}%`;
      if (pct >= 1) {
        commitApproval();
      } else {
        rafId = requestAnimationFrame(tick);
      }
    }

    function beginHold(e) {
      if (e.type === 'pointerdown' && e.button !== 0) return;
      if (gateEl.getAttribute('data-state') === 'approved') return;
      holding = true;
      startTs = performance.now();
      if (gateFeedback) gateFeedback.textContent = 'Holding... keep pressed to confirm.';
      rafId = requestAnimationFrame(tick);
    }

    function cancelHold() {
      if (!holding) return;
      holding = false;
      cancelAnimationFrame(rafId);
      holdFill.style.width = '0%';
      if (gateFeedback) {
        gateFeedback.textContent = 'Released early — nothing sent or booked. Hold 0.65s to commit.';
      }
    }

    holdBtn.addEventListener('pointerdown', beginHold);
    window.addEventListener('pointerup', cancelHold);
    holdBtn.addEventListener('pointerleave', cancelHold);
    holdBtn.addEventListener('pointercancel', cancelHold);
    holdBtn.addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) {
        e.preventDefault();
        beginHold(e);
      }
    });
    holdBtn.addEventListener('keyup', (e) => {
      if (e.key === 'Enter' || e.key === ' ') cancelHold();
    });

    if (nextGateBtn) {
      nextGateBtn.addEventListener('click', () => {
        idx = (idx + 1) % PROPOSALS.length;
        renderProposal();
      });
    }

    renderProposal();
  }

  // ── 5. STUDIO STACK CONSOLIDATION CALCULATOR ───────────────────────────────
  const calcInputs = Array.from(document.querySelectorAll('[data-calc-price]'));
  const calcMonthlyEl = document.getElementById('calc-monthly');
  const calcAnnualEl = document.getElementById('calc-annual');
  const calcCountEl = document.getElementById('calc-count');

  function updateCalc() {
    let monthly = 0;
    let count = 0;
    calcInputs.forEach((input) => {
      if (input.checked) {
        monthly += Number(input.getAttribute('data-calc-price')) || 0;
        count += 1;
      }
    });
    const annual = monthly * 12;
    if (calcMonthlyEl) calcMonthlyEl.textContent = `EUR ${monthly.toLocaleString('en-IE')}/mo`;
    if (calcAnnualEl) calcAnnualEl.textContent = `EUR ${annual.toLocaleString('en-IE')}/yr`;
    if (calcCountEl) {
      calcCountEl.textContent =
        count === 0
          ? 'Select tools you currently pay for'
          : `${count} disconnected ${count === 1 ? 'tool' : 'tools'} replaced by one workspace`;
    }
  }

  if (calcInputs.length) {
    calcInputs.forEach((input) => input.addEventListener('change', updateCalc));
    updateCalc();
  }

  // ── 6. TWO-LEVEL SCROLL SPY: LEFT FEATURE RAIL -> RIGHT DYNAMIC SUBHEADINGS ─
  const sections = Array.from(document.querySelectorAll('main section.chapter[id]'));
  const leftLinks = Array.from(document.querySelectorAll('.rail--left .rail-link[href^="#"]'));
  const rightDynamic = document.getElementById('right-dynamic');
  const rightFeatureName = document.getElementById('right-feature-name');
  const rightStepIdx = document.getElementById('right-step-idx');
  const rightTocList = document.getElementById('right-toc-list');
  const rightCtxK = document.getElementById('right-context-k');
  const rightCtxBody = document.getElementById('right-context-body');
  const rightPrevLink = document.getElementById('right-prev-link');
  const rightNextLink = document.getElementById('right-next-link');

  if (sections.length) {
    const featureMap = sections.map((sec, index) => {
      const subs = Array.from(sec.querySelectorAll('[data-sub-label][id]')).map((el) => ({
        id: el.id,
        el,
        label: el.getAttribute('data-sub-label') || '',
        k: el.getAttribute('data-sub-k') || 'Detail',
        note: el.getAttribute('data-sub-note') || '',
      }));
      return {
        index,
        id: sec.id,
        el: sec,
        label: sec.getAttribute('data-feature-label') || sec.id,
        subs,
      };
    });

    let activeFeatureId = '';
    let activeSubId = '';
    let swapTimer = 0;

    function renderRightFeature(feat) {
      if (!rightTocList) return;
      if (rightFeatureName) rightFeatureName.textContent = feat.label;
      if (rightStepIdx) {
        const cur = String(feat.index + 1).padStart(2, '0');
        const tot = String(featureMap.length).padStart(2, '0');
        rightStepIdx.textContent = `${cur} / ${tot}`;
      }

      rightTocList.innerHTML = '';
      feat.subs.forEach((sub) => {
        const li = document.createElement('li');
        const a = document.createElement('a');
        a.className = 'toc-link';
        a.href = `#${sub.id}`;
        a.textContent = sub.label;
        a.setAttribute('data-sub-link', sub.id);
        li.appendChild(a);
        rightTocList.appendChild(li);
      });

      const prev = featureMap[feat.index - 1] || null;
      const next = featureMap[feat.index + 1] || null;
      if (rightPrevLink) {
        if (prev) {
          rightPrevLink.hidden = false;
          rightPrevLink.href = `#${prev.id}`;
          rightPrevLink.textContent = `\u2190 ${prev.label}`;
        } else {
          rightPrevLink.hidden = true;
        }
      }
      if (rightNextLink) {
        if (next) {
          rightNextLink.hidden = false;
          rightNextLink.href = `#${next.id}`;
          rightNextLink.textContent = `${next.label} \u2192`;
        } else {
          rightNextLink.hidden = true;
        }
      }
    }

    function setActiveSub(feat, sub) {
      if (!sub || sub.id === activeSubId) return;
      activeSubId = sub.id;
      if (rightTocList) {
        rightTocList.querySelectorAll('.toc-link').forEach((link) => {
          link.classList.toggle('is-active', link.getAttribute('data-sub-link') === sub.id);
        });
      }
      if (rightCtxK) rightCtxK.textContent = sub.k;
      if (rightCtxBody) rightCtxBody.textContent = sub.note;
    }

    function updateSpy() {
      const vh = window.innerHeight || 900;
      const anchorY = Math.round(vh * 0.28);
      const nearBottom = window.scrollY + vh >= document.documentElement.scrollHeight - 40;

      let chosenFeat = featureMap[0];
      if (nearBottom) {
        chosenFeat = featureMap[featureMap.length - 1];
      } else {
        for (const feat of featureMap) {
          const rect = feat.el.getBoundingClientRect();
          if (rect.top <= anchorY) chosenFeat = feat;
          else break;
        }
      }

      if (chosenFeat.id !== activeFeatureId) {
        const firstLoad = activeFeatureId === '';
        activeFeatureId = chosenFeat.id;
        activeSubId = '';
        leftLinks.forEach((link) => {
          link.classList.toggle('is-active', link.getAttribute('href') === `#${chosenFeat.id}`);
        });

        if (rightDynamic && !firstLoad) {
          rightDynamic.classList.add('is-swapping');
          clearTimeout(swapTimer);
          swapTimer = window.setTimeout(() => rightDynamic.classList.remove('is-swapping'), 160);
        }
        renderRightFeature(chosenFeat);
      }

      if (chosenFeat.subs.length) {
        const subAnchorY = Math.round(vh * 0.42);
        let chosenSub = chosenFeat.subs[0];
        if (nearBottom) {
          chosenSub = chosenFeat.subs[chosenFeat.subs.length - 1];
        } else {
          for (const sub of chosenFeat.subs) {
            if (sub.el.getBoundingClientRect().top <= subAnchorY) chosenSub = sub;
            else break;
          }
        }
        setActiveSub(chosenFeat, chosenSub);
      }
    }

    let spyScheduled = false;
    const onScroll = () => {
      if (spyScheduled) return;
      spyScheduled = true;
      requestAnimationFrame(() => {
        spyScheduled = false;
        updateSpy();
      });
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    updateSpy();
  }

  // ── 7. QUICK-JUMP PALETTE (CMD+K / CTRL+K / "/") ───────────────────────────
  const jumpDialog = document.getElementById('jump-dialog');
  const jumpOpenBtns = Array.from(document.querySelectorAll('[data-jump-open]'));
  const jumpInput = document.getElementById('jump-input');
  const jumpItems = Array.from(document.querySelectorAll('[data-jump-target]'));

  function openJump() {
    if (!jumpDialog || typeof jumpDialog.showModal !== 'function') return;
    jumpDialog.showModal();
    if (jumpInput) {
      jumpInput.value = '';
      filterJump('');
      jumpInput.focus();
    }
  }

  function filterJump(q) {
    const term = q.trim().toLowerCase();
    jumpItems.forEach((item) => {
      const text = (item.textContent || '').toLowerCase();
      item.hidden = Boolean(term && !text.includes(term));
    });
  }

  jumpOpenBtns.forEach((btn) => btn.addEventListener('click', openJump));
  if (jumpInput) {
    jumpInput.addEventListener('input', () => filterJump(jumpInput.value));
  }
  jumpItems.forEach((item) => {
    item.addEventListener('click', () => {
      const target = item.getAttribute('data-jump-target');
      if (jumpDialog && jumpDialog.open) jumpDialog.close();
      if (target === 'theme') {
        const isLight = root.getAttribute('data-theme') === 'light';
        applyTheme(isLight ? 'dark' : 'light');
      } else if (target === 'demo') {
        openDemo('quick-jump');
      } else if (target && target.startsWith('#')) {
        const el = document.querySelector(target);
        if (el) el.scrollIntoView({ behavior: 'smooth' });
      }
    });
  });

  window.addEventListener('keydown', (e) => {
    const tag = (document.activeElement?.tagName || '').toLowerCase();
    const typing = tag === 'input' || tag === 'textarea';
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      openJump();
    } else if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      openJump();
    }
  });

  // ── 8. DEMO REQUEST DIALOG (/api/site-demo-lead) ───────────────────────────
  const demoDialog = document.getElementById('demo-dialog');
  const demoForm = document.getElementById('demo-form');
  const demoSource = document.getElementById('demo-source');
  const formError = document.getElementById('form-error');
  const demoSuccess = demoDialog ? demoDialog.querySelector('.demo-success') : null;

  function openDemo(source) {
    if (!demoDialog || typeof demoDialog.showModal !== 'function') return;
    if (demoSource) demoSource.value = source || 'page';
    if (formError) formError.hidden = true;
    if (demoForm) demoForm.hidden = false;
    if (demoSuccess) demoSuccess.hidden = true;
    demoDialog.showModal();
    const first = demoDialog.querySelector('#demo-name');
    if (first) first.focus();
  }

  document.querySelectorAll('[data-demo]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.preventDefault();
      openDemo(el.getAttribute('data-source') || 'page');
    });
  });

  document.querySelectorAll('dialog').forEach((dlg) => {
    dlg.querySelectorAll('[data-close]').forEach((btn) => {
      btn.addEventListener('click', () => dlg.close());
    });
    dlg.addEventListener('click', (e) => {
      if (e.target === dlg) dlg.close();
    });
  });

  if (demoForm) {
    demoForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(demoForm);
      const name = String(fd.get('name') || '').trim();
      const email = String(fd.get('email') || '').trim();
      const business = String(fd.get('business') || '').trim();
      const notes = String(fd.get('notes') || '').trim();
      const source = String(fd.get('source') || 'page').trim();
      const website = String(fd.get('website') || '').trim();

      if (!name || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        if (formError) {
          formError.textContent = 'Please enter your name and a valid work email.';
          formError.hidden = false;
        }
        return;
      }

      const submitBtn = demoForm.querySelector('button[type="submit"]');
      if (submitBtn) submitBtn.disabled = true;
      if (formError) formError.hidden = true;

      try {
        const res = await fetch('/api/site-demo-lead', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, email, business, notes, source, website }),
        });
        if (!res.ok) throw new Error('Request failed');
        demoForm.reset();
        demoForm.hidden = true;
        if (demoSuccess) demoSuccess.hidden = false;
      } catch {
        if (formError) {
          formError.textContent = 'Could not send right now. Please try again or email hello@adonisagent.ie.';
          formError.hidden = false;
        }
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    });
  }
})();
