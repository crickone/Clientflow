(() => {
  'use strict';
  const root = document.getElementById('adonis-site');
  if (!root || root.dataset.initialized) return;
  root.dataset.initialized = 'true';
  const $ = (selector) => root.querySelector(selector);
  const $$ = (selector) => [...root.querySelectorAll(selector)];
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  let paused = reduced.matches;

  const track = (event, details = {}) => {
    root.dispatchEvent(new CustomEvent('adonis:conversion', { bubbles: true, detail: { event, ...details } }));
  };

  // Progressive scroll reveal; readable immediately if scripting is disabled.
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('revealed');
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.06, rootMargin: '0px 0px 30px 0px' });
    $$('[data-reveal]').forEach((element) => observer.observe(element));
    root.classList.add('motion-ready');
  }

  const motionButton = $('.motion-toggle');
  function applyMotionPreference() {
    if (!motionButton) return;
    root.classList.toggle('motion-paused', paused);
    motionButton.setAttribute('aria-pressed', String(paused));
    motionButton.textContent = reduced.matches ? 'Reduced motion' : paused ? 'Resume motion' : 'Pause motion';
    motionButton.disabled = reduced.matches;
  }
  applyMotionPreference();
  motionButton?.addEventListener('click', () => { paused = !paused; applyMotionPreference(); });
  reduced.addEventListener('change', () => { paused = reduced.matches; applyMotionPreference(); });

  // Mobile menu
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
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && mobileNav && !mobileNav.hidden) closeMenu(true); });
  document.addEventListener('click', (event) => { if (!event.target.closest('.site-header')) closeMenu(); });
  window.matchMedia('(min-width: 721px)').addEventListener('change', (event) => { if (event.matches) closeMenu(); });

  // Interactive single-agent workflow preview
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
      chips: ['Personalised reply', 'History included', 'Approve before send']
    },
    marketing: {
      label: 'CAMPAIGNS & CONTENT',
      title: ['One brief in.', 'A full campaign kit out.'],
      description: 'Give Adonis a short brief. It prepares the campaign plan, offer landing page, emails, designed social posts and Meta ad drafts — all in your brand and waiting for approval.',
      steps: ['Share the offer brief', 'Review each asset', 'Approve to launch & schedule'],
      heading: 'Seasonal campaign kit',
      status: 'Assets drafted',
      avatar: 'YOU',
      person: 'Your campaign brief',
      meta: 'Growth · Full campaign kit',
      incoming: '“Build a campaign for our beginner intro offer starting next Monday.”',
      agent: 'Adonis · Campaign kit',
      response: 'Landing page with Stripe checkout, three follow-up emails, designed carousels and a dedicated leads pipeline — ready for review.',
      chips: ['Landing page + Stripe', 'Designed posts', 'Meta ad draft']
    },
    operations: {
      label: 'SCHEDULE & RETENTION',
      title: ['What needs you today,', 'in one brief.'],
      description: 'Open Adonis to see waiting enquiries, open slots, recent no-shows and quiet clients — with concrete drafts ready to approve from one screen.',
      steps: ['Open Morning Brief', 'Pick the priority card', 'Approve the recovery action'],
      heading: 'Morning operations brief',
      status: 'Overview ready',
      avatar: 'YOU',
      person: 'Daily check-in',
      meta: 'Operations · Connected business map',
      incoming: '“Show what needs attention today and who we should invite into open slots.”',
      agent: 'Adonis · Morning brief',
      response: 'Waiting enquiries ranked first, open slots paired with warm bundle holders, and personalised win-back drafts ready to approve.',
      chips: ['Connected map', 'Open slots matched', 'One-click approve']
    }
  };

  const tabs = $$('[data-scenario]');
  let selected = 'sales';
  let activeTransition;
  const setText = (id, text) => { const el = $(id); if (el) el.textContent = text; };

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
      if (titleEl) titleEl.replaceChildren(document.createTextNode(scene.title[0]), document.createElement('br'), document.createTextNode(scene.title[1]));
      setText('#workflow-description', scene.description);
      $('#workflow-steps')?.replaceChildren(...scene.steps.map((text, index) => {
        const span = document.createElement('span');
        const marker = document.createElement('i');
        marker.textContent = String(index + 1);
        span.append(marker, document.createTextNode(text));
        return span;
      }));
      ['heading', 'status', 'avatar', 'person', 'meta', 'incoming', 'agent', 'response'].forEach((field) => setText(`#preview-${field}`, scene[field]));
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
    } else render();
    track('workflow_view', { workflow: key });
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => selectScenario(tab.dataset.scenario));
    tab.addEventListener('keydown', (event) => {
      let next;
      if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
      if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
      if (event.key === 'Home') next = 0;
      if (event.key === 'End') next = tabs.length - 1;
      if (next !== undefined) { event.preventDefault(); selectScenario(tabs[next].dataset.scenario, true); }
    });
  });

  // Native dialogs (Escape, focus trap, focus restoration)
  const demo = $('#demo-dialog');
  const privacy = $('#privacy-dialog');
  const form = $('#demo-form');
  const heroForm = $('#hero-preview-form');
  let submissionPending = false;
  let entrySource = 'direct';

  function syncScrollLock() {
    document.documentElement.classList.toggle('adonis-dialog-open', !!root.querySelector('dialog[open]'));
  }

  function openDemoDialog(source, prefillBusiness = '') {
    if (!demo) return;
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
    openDemoDialog('hero', val);
  });

  $$('[data-demo]').forEach((link) => link.addEventListener('click', (event) => {
    event.preventDefault();
    openDemoDialog(link.dataset.source || 'unknown');
  }));

  $$('[data-privacy]').forEach((link) => link.addEventListener('click', (event) => {
    event.preventDefault();
    privacy?.showModal();
    syncScrollLock();
  }));

  $$('dialog').forEach((dialog) => {
    dialog.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', () => dialog.close()));
    dialog.addEventListener('close', syncScrollLock);
    dialog.addEventListener('click', (event) => {
      const box = dialog.getBoundingClientRect();
      if (event.target === dialog && (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom)) dialog.close();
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
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(fields), signal: controller.signal,
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.ok) {
        throw new Error(response.status === 429
          ? 'You’ve made a few requests recently. Please wait 10 minutes, then try again.'
          : 'We couldn’t save your request. Your details are still here — please try again in a moment.');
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

  // Scroll header & reading bar
  const progress = $('.reading-progress');
  const header = $('.site-header');
  let scrollFrame = 0;
  function updateScroll() {
    scrollFrame = 0;
    const max = document.documentElement.scrollHeight - window.innerHeight;
    header?.classList.toggle('is-scrolled', window.scrollY > 40);
    if (progress) progress.style.transform = `scaleX(${max > 0 ? Math.min(1, window.scrollY / max) : 0})`;
  }
  window.addEventListener('scroll', () => { if (!scrollFrame) scrollFrame = requestAnimationFrame(updateScroll); }, { passive: true });
  window.addEventListener('resize', () => { if (!scrollFrame) scrollFrame = requestAnimationFrame(updateScroll); }, { passive: true });
  updateScroll();
})();
