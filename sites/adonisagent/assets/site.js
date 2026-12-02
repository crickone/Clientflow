(() => {
  'use strict';
  const root = document.getElementById('adonis-site');
  if (!root || root.dataset.initialized) return;
  root.dataset.initialized = 'true';

  const $ = (selector) => root.querySelector(selector);
  const $$ = (selector) => [...root.querySelectorAll(selector)];
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');
  let paused = reduced.matches;

  const track = (event, details = {}) => {
    root.dispatchEvent(new CustomEvent('adonis:conversion', { bubbles: true, detail: { event, ...details } }));
  };

  // ── Progressive Scroll Reveals (safe for no-JS & reduced motion) ──────────
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('revealed');
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.08, rootMargin: '0px 0px -24px 0px' });
    $$('[data-reveal]').forEach((el) => observer.observe(el));
    root.classList.add('motion-ready');
  }

  // ── Motion Control ────────────────────────────────────────────────────────
  const motionButton = $('.motion-toggle');
  function applyMotionPreference() {
    root.classList.toggle('motion-paused', paused);
    if (!motionButton) return;
    motionButton.setAttribute('aria-pressed', String(paused));
    motionButton.textContent = reduced.matches ? 'Reduced motion' : paused ? 'Resume motion' : 'Pause motion';
    motionButton.disabled = reduced.matches;
  }
  applyMotionPreference();
  motionButton?.addEventListener('click', () => {
    paused = !paused;
    applyMotionPreference();
  });
  reduced.addEventListener('change', () => {
    paused = reduced.matches;
    applyMotionPreference();
  });

  // ── Mobile Navigation ─────────────────────────────────────────────────────
  const menuButton = $('.menu-toggle');
  const mobileNav = $('#mobile-nav');
  function closeMenu(restoreFocus = false) {
    if (!mobileNav || !menuButton) return;
    mobileNav.hidden = true;
    menuButton.setAttribute('aria-expanded', 'false');
    menuButton.setAttribute('aria-label', 'Open navigation');
    if (restoreFocus) menuButton.focus();
  }
  menuButton?.addEventListener('click', () => {
    const opening = mobileNav.hidden;
    mobileNav.hidden = !opening;
    menuButton.setAttribute('aria-expanded', String(opening));
    menuButton.setAttribute('aria-label', opening ? 'Close navigation' : 'Open navigation');
  });
  mobileNav?.addEventListener('click', (event) => { if (event.target.closest('a')) closeMenu(); });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && mobileNav && !mobileNav.hidden) closeMenu(true);
  });
  document.addEventListener('click', (event) => { if (!event.target.closest('.site-header')) closeMenu(); });
  window.matchMedia('(min-width: 821px)').addEventListener('change', (event) => { if (event.matches) closeMenu(); });

  // ── SIGNATURE MOMENT: Live Hold-to-Approve Operating Gate ─────────────────
  const GATE_DURATION_MS = 650;
  const gateOrder = ['inbox', 'campaign', 'capacity', 'google'];
  const gateScenes = {
    inbox: {
      channel: 'WHATSAPP',
      contextMeta: 'INCOMING ENQUIRY · JAMIE D.',
      contextLine: '“I’d love to book an intro session this week. What times do you have?”',
      title: 'Proposed WhatsApp reply in your voice',
      copy: '“Hi Jamie, we have a guided beginner slot open tomorrow at 18:00 or Friday at 09:30. Want me to hold either one for you?”',
      armedArtifacts: ['Client history linked', 'Live diary checked', '0 messages sent yet'],
      doneTitle: 'WhatsApp reply dispatched to Jamie D.',
      doneArtifacts: ['Sent via WhatsApp', 'Client timeline updated', 'Pipeline: Replied'],
      cta: 'Hold to approve & send',
      doneFeedback: 'Approved — WhatsApp sent and client record updated.',
    },
    campaign: {
      channel: 'CAMPAIGN KIT',
      contextMeta: 'SEASONAL BRIEF · JANUARY RECOVERY BLOCK',
      contextLine: '“Build a campaign for our 5-for-4 block across massage, hyperbaric oxygen and infrared.”',
      title: 'Proposed 14-asset campaign kit + 9 static ads',
      copy: 'Offer landing page with Stripe checkout, editorial clinic blog post, 3 social posts, Google Business Offer, 3 emails, and 3 dedicated static ads per therapy.',
      armedArtifacts: ['3 static ads / therapy', 'Landing page + Stripe', '0 posts live yet'],
      doneTitle: 'Campaign kit approved & queued cleanly',
      doneArtifacts: ['Landing page ready', '9 static ads queued', 'Blog & Google Offer ready'],
      cta: 'Hold to approve kit',
      doneFeedback: 'Approved — assets materialised to CMS, Content Studio & Email.',
    },
    capacity: {
      channel: 'MORNING BRIEF',
      contextMeta: 'OPEN ROOM SLOTS · TOMORROW 14:00 & 16:00',
      contextLine: 'Two unbooked afternoon slots matched against warm clients with unused prepaid bundle credits.',
      title: 'Proposed fill-slot outreach (2 bundle holders)',
      copy: 'Personalised nudges drafted for two regular clients who have 3+ sessions remaining and typically book mid-week afternoons.',
      armedArtifacts: ['Bundle credits verified', 'Room concurrency checked', '0 nudges sent yet'],
      doneTitle: 'Recovery nudges dispatched to 2 bundle holders',
      doneArtifacts: ['2 tailored messages sent', 'Slots flagged pending', 'Zero overbooking risk'],
      cta: 'Hold to approve outreach',
      doneFeedback: 'Approved — 2 warm bundle holders invited into open slots.',
    },
    google: {
      channel: 'GOOGLE BUSINESS',
      contextMeta: 'SEARCH & MAPS · NATIVE OFFER POST',
      contextLine: 'Local-intent Offer post with clinic hero photo, valid campaign dates and direct link to your offer page.',
      title: 'Proposed Google Business Profile Offer post',
      copy: '“January 5-Session Block — Pay for 4. Book five guided therapy sessions before 31 December and start January with your plan set.”',
      armedArtifacts: ['4:3 clinic photo matched', 'Valid dates attached', 'Not published yet'],
      doneTitle: 'Published live to Google Search & Maps',
      doneArtifacts: ['Live on Google Maps', 'Offer badge active', 'Linked to /c/ offer page'],
      cta: 'Hold to publish to Google',
      doneFeedback: 'Approved — Offer post published to Google Business Profile.',
    },
  };

  const gateEl = $('#hero-gate');
  const gateBtn = $('#hold-gate-btn');
  const gateFill = $('#hold-gate-fill');
  const gateCta = $('#hold-gate-cta');
  const gateTimer = $('#hold-gate-timer');
  const gateFeedback = $('#gate-feedback');
  const gateNext = $('#gate-next-btn');
  const gateSceneButtons = $$('[data-gate-scene]');
  let gateKey = 'inbox';
  let gateDone = false;
  let holdRaf = 0;
  let holdStart = 0;
  let holding = false;

  const setText = (id, text) => { const el = $(id); if (el) el.textContent = text; };

  function renderArtifacts(container, items) {
    if (!container) return;
    container.replaceChildren(...items.map((label) => {
      const span = document.createElement('span');
      span.className = 'gate-artifact-tag';
      span.textContent = label;
      return span;
    }));
  }

  function renderGateScene(key) {
    if (!gateScenes[key] || !gateEl) return;
    cancelHold(false);
    gateKey = key;
    gateDone = false;
    const sc = gateScenes[key];
    gateEl.dataset.state = 'armed';
    gateSceneButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.gateScene === key)));

    setText('#gate-status-text', 'WAITING FOR YOUR OK — NOTHING SENT');
    $('#gate-status-dot')?.classList.remove('signal-dot--ok');
    $('#gate-status-dot')?.classList.add('signal-dot--pulse');
    setText('#gate-channel', sc.channel);
    setText('#gate-context-meta', sc.contextMeta);
    setText('#gate-context-line', sc.contextLine);
    setText('#gate-proposal-title', sc.title);
    setText('#gate-proposal-copy', sc.copy);
    renderArtifacts($('#gate-artifacts'), sc.armedArtifacts);

    if (gateBtn) {
      gateBtn.dataset.done = 'false';
      gateBtn.dataset.holding = 'false';
      gateBtn.dataset.filled = 'low';
    }
    if (gateFill) gateFill.style.transform = 'scaleX(0)';
    $('#hold-gate-icon')?.setAttribute('href', '#aa-lock');
    if (gateCta) gateCta.textContent = reduced.matches ? sc.cta.replace(/^Hold to /, 'Click to ') : sc.cta;
    if (gateTimer) gateTimer.textContent = reduced.matches ? 'READY' : '0.00s / 0.65s';
    if (gateFeedback) {
      gateFeedback.textContent = reduced.matches
        ? 'Reduced motion active — click once to test approval.'
        : 'Press and hold (or Space) — release early to cancel.';
    }
    if (gateNext) gateNext.hidden = true;
  }

  function commitGate() {
    holding = false;
    cancelAnimationFrame(holdRaf);
    gateDone = true;
    const sc = gateScenes[gateKey];
    if (gateEl) gateEl.dataset.state = 'approved';
    setText('#gate-status-text', 'APPROVED & EXECUTED');
    $('#gate-status-dot')?.classList.remove('signal-dot--pulse');
    $('#gate-status-dot')?.classList.add('signal-dot--ok');
    setText('#gate-proposal-title', sc.doneTitle);
    renderArtifacts($('#gate-artifacts'), sc.doneArtifacts);

    if (gateBtn) {
      gateBtn.dataset.holding = 'false';
      gateBtn.dataset.done = 'true';
      gateBtn.dataset.filled = 'low';
    }
    if (gateFill) gateFill.style.transform = 'scaleX(1)';
    $('#hold-gate-icon')?.setAttribute('href', '#aa-check');
    if (gateCta) gateCta.textContent = 'Approved & executed';
    if (gateTimer) gateTimer.textContent = '0.65s · DONE';
    if (gateFeedback) gateFeedback.textContent = sc.doneFeedback;
    if (gateNext) gateNext.hidden = false;
    track('gate_approved', { scenario: gateKey });
  }

  function cancelHold(showCancelledNotice = true) {
    if (!holding) return;
    holding = false;
    cancelAnimationFrame(holdRaf);
    if (gateEl) gateEl.dataset.state = 'armed';
    if (gateBtn) {
      gateBtn.dataset.holding = 'false';
      gateBtn.dataset.filled = 'low';
    }
    if (gateFill) gateFill.style.transform = 'scaleX(0)';
    if (gateTimer) gateTimer.textContent = '0.00s / 0.65s';
    if (showCancelledNotice && gateFeedback) {
      gateFeedback.textContent = 'Released early — nothing executed. Hold to 0.65s to commit.';
    }
  }

  function tickHold(now) {
    if (!holding) return;
    const elapsed = now - holdStart;
    const ratio = Math.min(1, elapsed / GATE_DURATION_MS);
    if (gateFill) gateFill.style.transform = `scaleX(${ratio.toFixed(4)})`;
    if (gateTimer) gateTimer.textContent = `${(ratio * 0.65).toFixed(2)}s / 0.65s`;
    if (gateBtn) gateBtn.dataset.filled = ratio > 0.52 ? 'high' : 'low';
    if (ratio >= 1) {
      commitGate();
      return;
    }
    holdRaf = requestAnimationFrame(tickHold);
  }

  function startHold() {
    if (gateDone) {
      const nextIdx = (gateOrder.indexOf(gateKey) + 1) % gateOrder.length;
      renderGateScene(gateOrder[nextIdx]);
      return;
    }
    if (reduced.matches || paused) {
      commitGate();
      return;
    }
    if (holding) return;
    holding = true;
    holdStart = performance.now();
    if (gateEl) gateEl.dataset.state = 'charging';
    if (gateBtn) gateBtn.dataset.holding = 'true';
    if (gateFeedback) gateFeedback.textContent = 'Holding Approval Gate… keep pressing to commit.';
    holdRaf = requestAnimationFrame(tickHold);
  }

  if (gateBtn) {
    gateBtn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      e.preventDefault();
      try { gateBtn.setPointerCapture(e.pointerId); } catch {}
      startHold();
    });
    gateBtn.addEventListener('pointerup', () => cancelHold(true));
    gateBtn.addEventListener('pointercancel', () => cancelHold(true));
    gateBtn.addEventListener('keydown', (e) => {
      if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
        e.preventDefault();
        startHold();
      }
    });
    gateBtn.addEventListener('keyup', (e) => {
      if (e.key === ' ' || e.key === 'Enter') cancelHold(true);
    });
    gateBtn.addEventListener('blur', () => cancelHold(false));
  }

  gateSceneButtons.forEach((btn) => {
    btn.addEventListener('click', () => renderGateScene(btn.dataset.gateScene));
  });
  gateNext?.addEventListener('click', () => {
    const nextIdx = (gateOrder.indexOf(gateKey) + 1) % gateOrder.length;
    renderGateScene(gateOrder[nextIdx]);
  });

  // ── Beat 02: Operating Desk Workflow Tabs (View Transitions) ──────────────
  const scenarios = {
    sales: {
      label: 'ENQUIRIES & INBOX',
      title: ['A new enquiry.', 'A reply in your words.'],
      description: 'Every WhatsApp, Instagram DM, Messenger and website enquiry lands in one person-centred inbox. Adonis drafts a tailored reply from their history and waits for your sign-off.',
      steps: ['Enquiry arrives', 'Adonis drafts the reply', 'You approve in one click'],
      heading: 'Priority enquiry',
      status: 'Ready to approve',
      avatar: 'JD',
      person: 'Jamie D.',
      meta: 'New enquiry · WhatsApp',
      incoming: '“I’d love to try a session this week. What’s the best way to get started?”',
      agent: 'Adonis · Enquiry response',
      response: 'A plain, warm welcome in your business voice, a clear intro option, and one concrete next step to book.',
      chips: ['Personalised reply', 'History included', 'Approve before send'],
    },
    marketing: {
      label: 'CAMPAIGNS & STATIC ADS',
      title: ['One brief in.', 'A full campaign kit out.'],
      description: 'Give Adonis a short brief and your products. It drafts the offer landing page with Stripe checkout, clinic blog post, social posts, Google Business Offer, 3 emails and 3 dedicated static ads per product.',
      steps: ['Share the offer & products', 'Preview every asset', 'Approve to launch & schedule'],
      heading: 'Seasonal campaign kit',
      status: 'Assets drafted',
      avatar: 'YOU',
      person: 'Your campaign brief',
      meta: 'Growth · 12+ assets + 3 static ads / product',
      incoming: '“Build a campaign for our January 5-for-4 block across massage, hyperbaric oxygen and infrared.”',
      agent: 'Adonis · Campaign kit',
      response: 'Landing page with Stripe checkout, editorial clinic blog post, 3 social posts, Google Business Offer, 3 emails and 9 dedicated static ads (4:5, 1:1, 9:16) — ready for review.',
      chips: ['Landing page + Stripe', '3 static ads / product', 'Google Offer post'],
    },
    operations: {
      label: 'SCHEDULE & RETENTION',
      title: ['What needs you today,', 'in one brief.'],
      description: 'Open Adonis to see waiting enquiries, open room slots, recent no-shows and quiet clients — with concrete drafts ready to approve from one screen.',
      steps: ['Open Morning Brief', 'Pick the priority card', 'Approve the recovery action'],
      heading: 'Morning operations brief',
      status: 'Overview ready',
      avatar: 'YOU',
      person: 'Daily check-in',
      meta: 'Operations · Connected business map',
      incoming: '“Show what needs attention today and who we should invite into open afternoon slots.”',
      agent: 'Adonis · Morning brief',
      response: 'Waiting enquiries ranked first, open slots paired with warm bundle holders, and personalised win-back drafts ready to approve.',
      chips: ['Connected map', 'Open slots matched', 'One-click approve'],
    },
    google: {
      label: 'GOOGLE BUSINESS & WEB',
      title: ['Stay visible locally,', 'without extra admin.'],
      description: 'Draft native Google Business Profile Offer posts with real clinic photography, publish blog articles to your website, and answer new Google reviews in your own voice.',
      steps: ['Draft Offer or review reply', 'Preview on Search & Maps', 'Approve to publish live'],
      heading: 'Google Business Profile',
      status: 'Ready to publish',
      avatar: 'GP',
      person: 'Local Search & Maps',
      meta: 'Google · Offer post + review replies',
      incoming: '“Publish our January offer to Google Business Profile and draft replies to this week’s three new reviews.”',
      agent: 'Adonis · Local visibility',
      response: 'Native Google Offer post linked straight to your campaign landing page with a topic-matched clinic photo, plus three tailored review replies.',
      chips: ['Native Google Offer', 'Clinic photo matched', 'Direct landing URL'],
    },
  };

  const tabs = $$('[data-scenario]');
  let selected = 'sales';
  let activeTransition;

  function selectScenario(key, focus = false) {
    if (!scenarios[key]) return;
    if (focus) tabs.find((tab) => tab.dataset.scenario === key)?.focus();
    if (selected === key) return;
    selected = key;

    const render = () => {
      const scene = scenarios[key];
      tabs.forEach((tab) => {
        const active = tab.dataset.scenario === key;
        tab.setAttribute('aria-selected', String(active));
        tab.tabIndex = active ? 0 : -1;
      });
      $('#workflow-panel')?.setAttribute('aria-labelledby', `tab-${key}`);
      setText('#workflow-label', scene.label);
      const titleEl = $('#workflow-title');
      if (titleEl) {
        titleEl.replaceChildren(
          document.createTextNode(scene.title[0]),
          document.createElement('br'),
          document.createTextNode(scene.title[1]),
        );
      }
      setText('#workflow-description', scene.description);
      $('#workflow-steps')?.replaceChildren(...scene.steps.map((text, idx) => {
        const span = document.createElement('span');
        const marker = document.createElement('i');
        marker.textContent = String(idx + 1);
        span.append(marker, document.createTextNode(text));
        return span;
      }));
      ['heading', 'status', 'avatar', 'person', 'meta', 'incoming', 'agent', 'response'].forEach((field) => {
        setText(`#preview-${field}`, scene[field]);
      });
      $('#preview-chips')?.replaceChildren(...scene.chips.map((text) => {
        const span = document.createElement('span');
        span.textContent = text;
        return span;
      }));
    };

    if (document.startViewTransition && !paused) {
      activeTransition?.skipTransition();
      activeTransition = document.startViewTransition(render);
      activeTransition.finished.catch(() => {});
    } else {
      render();
    }
    track('workflow_view', { workflow: key });
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => selectScenario(tab.dataset.scenario));
    tab.addEventListener('keydown', (event) => {
      let next;
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % tabs.length;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (index - 1 + tabs.length) % tabs.length;
      if (event.key === 'Home') next = 0;
      if (event.key === 'End') next = tabs.length - 1;
      if (next !== undefined) {
        event.preventDefault();
        selectScenario(tabs[next].dataset.scenario, true);
      }
    });
  });

  // ── Beat 05: Interactive Context Map Boundary Inspector ───────────────────
  const nodeData = {
    inbox: {
      code: 'NODE · 01',
      name: 'Inbox & enquiries',
      reads: 'Unread WhatsApp, Instagram DMs, Messenger threads, emails, lead pipeline stage and client visit history.',
      writes: 'Sending any WhatsApp, DM or email reply, moving pipeline stages, or logging follow-up outcomes.',
    },
    campaigns: {
      code: 'NODE · 02',
      name: 'Campaign kits & static ads',
      reads: 'Past campaign results, ROAS, page views, email open rates, Meta ad insights and active offers.',
      writes: 'Approving campaign assets, generating 3 static ads per product, launching campaigns, or changing Meta budgets.',
    },
    calendar: {
      code: 'NODE · 03',
      name: 'Calendar & rooms',
      reads: 'Today’s diary, group timetables, treatment room concurrency, staff rotas, open gaps and recent no-shows.',
      writes: 'Creating or rescheduling bookings, inviting clients into open slots, or updating treatment availability.',
    },
    clients: {
      code: 'NODE · 04',
      name: 'Clients & programmes',
      reads: 'Active memberships, prepaid session balances, workout and nutrition programmes, InBody scans and quiet members.',
      writes: 'Assigning new programmes, sending win-back nudges, or updating client notes and tags.',
    },
    web: {
      code: 'NODE · 05',
      name: 'Website & Google Business',
      reads: 'Published pages, clinic photo library, Google Search & Maps metrics, Search Console queries and customer reviews.',
      writes: 'Publishing clinic blog articles, posting Google Business Offers, editing website copy, or posting review replies.',
    },
    payments: {
      code: 'NODE · 06',
      name: 'Payments & receipts',
      reads: 'Collected revenue, Stripe checkouts, gift voucher balances, client payment history and receipt delivery status.',
      writes: 'Emailing sequential PDF receipts, putting campaign offers on sale, or issuing desk sales and refunds.',
    },
  };

  const nodeButtons = $$('[data-node]');
  nodeButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const info = nodeData[btn.dataset.node];
      if (!info) return;
      nodeButtons.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      setText('#boundary-code', info.code);
      setText('#boundary-name', info.name);
      setText('#boundary-reads', info.reads);
      setText('#boundary-writes', info.writes);
    });
  });

  // ── Subtle Clamped Magnetic Pull on Primary CTAs (Desktop Fine Pointer) ───
  if (finePointer.matches) {
    $$('[data-magnetic]').forEach((el) => {
      el.addEventListener('pointermove', (e) => {
        if (paused || reduced.matches) return;
        const r = el.getBoundingClientRect();
        const x = Math.max(-6, Math.min(6, (e.clientX - (r.left + r.width / 2)) * 0.14));
        const y = Math.max(-4, Math.min(4, (e.clientY - (r.top + r.height / 2)) * 0.18));
        el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
      }, { passive: true });
      el.addEventListener('pointerleave', () => {
        el.style.transform = '';
      });
    });
  }

  // ── Native Dialogs + Real /api/site-demo-lead Submission ──────────────────
  const demo = $('#demo-dialog');
  const privacy = $('#privacy-dialog');
  const form = $('#demo-form');
  const heroForm = $('#hero-preview-form');
  let submissionPending = false;
  let entrySource = 'direct';
  let lastTrigger = null;

  function syncScrollLock() {
    document.documentElement.classList.toggle('adonis-dialog-open', !!root.querySelector('dialog[open]'));
  }

  function openDemoDialog(source, prefillBusiness = '', triggerEl = null) {
    if (!demo) return;
    lastTrigger = triggerEl || document.activeElement;
    entrySource = source || 'unknown';
    const bizInput = $('#demo-business');
    if (bizInput && prefillBusiness.trim()) bizInput.value = prefillBusiness.trim();
    demo.showModal();
    syncScrollLock();
    track('demo_open', { source: entrySource });
  }

  heroForm?.addEventListener('submit', (event) => {
    event.preventDefault();
    const val = $('#hero-business-input')?.value || '';
    const submitBtn = heroForm.querySelector('[data-source="hero"]');
    openDemoDialog('hero', val, submitBtn);
  });

  $$('[data-demo]').forEach((link) => {
    link.addEventListener('click', (event) => {
      event.preventDefault();
      openDemoDialog(link.dataset.source || 'unknown', '', link);
    });
  });

  $$('[data-privacy]').forEach((link) => {
    link.addEventListener('click', (event) => {
      event.preventDefault();
      privacy?.showModal();
      syncScrollLock();
    });
  });

  $$('dialog').forEach((dialog) => {
    dialog.querySelectorAll('[data-close]').forEach((button) => {
      button.addEventListener('click', () => dialog.close());
    });
    dialog.addEventListener('close', () => {
      syncScrollLock();
      if (dialog === demo && lastTrigger && typeof lastTrigger.focus === 'function') {
        lastTrigger.focus();
      }
    });
    dialog.addEventListener('click', (event) => {
      const box = dialog.getBoundingClientRect();
      if (
        event.target === dialog &&
        (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom)
      ) {
        dialog.close();
      }
    });
  });

  form?.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submissionPending || !form.reportValidity()) return;
    submissionPending = true;
    const button = form.querySelector('button[type="submit"]');
    const error = $('#form-error');
    const status = $('.form-status');
    error.hidden = true;
    button.disabled = true;
    button.querySelector('span').textContent = 'Sending your request…';
    status.textContent = 'Sending your request…';
    form.setAttribute('aria-busy', 'true');
    const fields = Object.fromEntries(new FormData(form).entries());
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch('/api/site-demo-lead', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(fields),
        signal: controller.signal,
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.ok) {
        throw new Error(
          response.status === 429
            ? 'You’ve made a few requests recently. Please wait 10 minutes, then try again.'
            : 'We couldn’t save your request. Your details are still here — please try again in a moment.',
        );
      }
      $('.demo-form-view').hidden = true;
      const success = $('.demo-success');
      success.hidden = false;
      demo.setAttribute('aria-labelledby', 'demo-success-title');
      success.querySelector('h2').id = 'demo-success-title';
      if (demo.open) success.focus();
      form.reset();
      track('demo_request_success', { source: entrySource });
    } catch (err) {
      error.textContent = err.name === 'AbortError'
        ? 'The connection took too long. Your request may have arrived; please wait a moment before trying again.'
        : err.message || 'Unable to connect. Please check your connection and try again.';
      error.hidden = false;
      if (demo.open) error.focus();
      track('demo_request_error', { source: entrySource });
    } finally {
      clearTimeout(timeout);
      submissionPending = false;
      button.disabled = false;
      button.querySelector('span').textContent = 'Request my demo';
      status.textContent = '';
      form.removeAttribute('aria-busy');
    }
  });

  // ── Scroll Header & Reading Progress (Single Passive RAF) ─────────────────
  const progress = $('.reading-progress');
  const header = $('.site-header');
  let scrollFrame = 0;
  function updateScroll() {
    scrollFrame = 0;
    const max = document.documentElement.scrollHeight - window.innerHeight;
    header?.classList.toggle('is-scrolled', window.scrollY > 36);
    if (progress) {
      progress.style.transform = `scaleX(${max > 0 ? Math.min(1, window.scrollY / max) : 0})`;
    }
  }
  window.addEventListener('scroll', () => {
    if (!scrollFrame) scrollFrame = requestAnimationFrame(updateScroll);
  }, { passive: true });
  window.addEventListener('resize', () => {
    if (!scrollFrame) scrollFrame = requestAnimationFrame(updateScroll);
  }, { passive: true });
  updateScroll();
})();
