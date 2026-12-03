(() => {
  'use strict';
  const root = document.getElementById('adonis-site');
  if (!root || root.dataset.initialized) return;
  root.dataset.initialized = 'true';

  const $ = (sel) => root.querySelector(sel);
  const $$ = (sel) => [...root.querySelectorAll(sel)];
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');
  let paused = reduced.matches;

  const track = (event, details = {}) => {
    root.dispatchEvent(new CustomEvent('adonis:conversion', { bubbles: true, detail: { event, ...details } }));
  };

  // ── Progressive Scroll Reveals ────────────────────────────────────────────
  if ('IntersectionObserver' in window) {
    const revObs = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (e.isIntersecting) {
          e.target.classList.add('revealed');
          revObs.unobserve(e.target);
        }
      });
    }, { threshold: 0.08, rootMargin: '0px 0px -24px 0px' });
    $$('[data-reveal]').forEach((el) => revObs.observe(el));
    root.classList.add('motion-ready');
  }

  // ── Motion Control ────────────────────────────────────────────────────────
  const motionBtn = $('.motion-toggle');
  function applyMotion() {
    root.classList.toggle('motion-paused', paused);
    if (!motionBtn) return;
    motionBtn.setAttribute('aria-pressed', String(paused));
    motionBtn.textContent = reduced.matches ? 'Reduced motion' : paused ? 'Resume motion' : 'Pause motion';
    motionBtn.disabled = reduced.matches;
    if (paused && osWindow) osWindow.style.transform = '';
    if (paused) iphones.forEach((el) => { el.style.transform = ''; });
  }

  // ── Mobile Navigation ─────────────────────────────────────────────────────
  const menuBtn = $('.menu-toggle');
  const mobileNav = $('#mobile-nav');
  function closeMenu(restoreFocus = false) {
    if (!mobileNav || !menuBtn) return;
    mobileNav.hidden = true;
    menuBtn.setAttribute('aria-expanded', 'false');
    menuBtn.setAttribute('aria-label', 'Open navigation');
    if (restoreFocus) menuBtn.focus();
  }
  menuBtn?.addEventListener('click', () => {
    const open = mobileNav.hidden;
    mobileNav.hidden = !open;
    menuBtn.setAttribute('aria-expanded', String(open));
    menuBtn.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
  });
  mobileNav?.addEventListener('click', (e) => { if (e.target.closest('a')) closeMenu(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && mobileNav && !mobileNav.hidden) closeMenu(true);
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('.site-header')) closeMenu(); });
  window.matchMedia('(min-width: 901px)').addEventListener('change', (e) => { if (e.matches) closeMenu(); });

  // ── Interactive OS Workspace Tabs ─────────────────────────────────────────
  const osTabs = $$('[data-os-view]');
  const osBreadcrumb = $('#os-breadcrumb');
  const osBreadcrumbs = {
    inbox: 'inbox',
    campaigns: 'marketing / campaigns / january-recovery',
    diary: 'calendar / rooms',
    payments: 'payments / receipts',
  };

  function selectOsView(view) {
    osTabs.forEach((t) => {
      const active = t.dataset.osView === view;
      t.setAttribute('aria-selected', String(active));
      const panel = $(`#os-panel-${t.dataset.osView}`);
      if (panel) panel.hidden = !active;
    });
    if (osBreadcrumb) osBreadcrumb.textContent = osBreadcrumbs[view] || view;
    track('os_view_switch', { view });
  }
  osTabs.forEach((tab, idx) => {
    tab.addEventListener('click', () => selectOsView(tab.dataset.osView));
    tab.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        e.preventDefault();
        const next = osTabs[(idx + 1) % osTabs.length];
        next.focus();
        selectOsView(next.dataset.osView);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        e.preventDefault();
        const prev = osTabs[(idx - 1 + osTabs.length) % osTabs.length];
        prev.focus();
        selectOsView(prev.dataset.osView);
      }
    });
  });

  // ── Live Hold-to-Approve Gate inside the OS Window ────────────────────────
  const GATE_MS = 650;
  const gateOrder = ['inbox', 'campaign', 'capacity', 'google'];
  const gateScenes = {
    inbox: {
      meta: 'INCOMING ENQUIRY · JAMIE DUNNE',
      channel: 'WHATSAPP · PERSON-CENTRED THREAD',
      context: '“I’d love to book a recovery block this week — do you have an infrared or hyperbaric slot Thursday evening?”',
      title: 'Adonis prepared your WhatsApp reply',
      copy: '“Hi Jamie, we have the Infrared Suite open Thursday at 18:00 and a Hyperbaric slot Friday at 09:30. You still have 3 credits on your block — want me to lock Thursday in?”',
      armedTags: ['Bundle credits: 3 left', 'Live room diary checked', 'Nothing sent yet'],
      doneTitle: 'WhatsApp reply dispatched to Jamie Dunne',
      doneTags: ['Sent via WhatsApp', 'Client timeline updated', 'Pipeline: Replied'],
      cta: 'Hold to approve & send',
      doneMsg: 'Approved — WhatsApp dispatched and client record updated.',
    },
    campaign: {
      meta: 'CAMPAIGN KIT · JANUARY RECOVERY BLOCK',
      channel: '14 ASSETS · 3 DEDICATED STATIC ADS PER PRODUCT',
      context: '“Build our January 5-for-4 block campaign across infrared sauna, hyperbaric oxygen and deep tissue.”',
      title: 'Adonis assembled your 14-asset campaign kit + 9 static ads',
      copy: 'Stripe offer checkout page, clinic-illustrated blog post, 3 social posts, Google Business Offer, 3 emails, and 3 dedicated static ads per therapy in 4:5, 1:1 and 9:16.',
      armedTags: ['3 static ads / therapy', 'Offer page + Stripe', '0 posts live yet'],
      doneTitle: 'Campaign kit approved & materialised cleanly',
      doneTags: ['Offer page ready', '9 static ads queued', 'Blog & Google Offer ready'],
      cta: 'Hold to approve kit',
      doneMsg: 'Approved — assets pushed to CMS, Content Studio and Email.',
    },
    capacity: {
      meta: 'OPEN ROOM SLOTS · THU 14:00 & 16:00',
      channel: 'MORNING BRIEF · BUNDLE HOLDER MATCH',
      context: 'Two unbooked afternoon rooms matched against regular clients holding unused prepaid block credits.',
      title: 'Adonis drafted fill-slot invites for 2 bundle holders',
      copy: 'Personalised check-in notes prepared for two warm clients with 3+ sessions remaining who usually book mid-week afternoons.',
      armedTags: ['Bundle credits verified', 'Room concurrency clear', '0 nudges sent yet'],
      doneTitle: 'Recovery invites dispatched to 2 bundle holders',
      doneTags: ['2 tailored messages sent', 'Slots flagged pending', 'Zero overbooking risk'],
      cta: 'Hold to approve outreach',
      doneMsg: 'Approved — 2 warm bundle holders invited into open slots.',
    },
    google: {
      meta: 'GOOGLE BUSINESS PROFILE · NATIVE OFFER',
      channel: 'SEARCH & MAPS · CLINIC PHOTOGRAPH MATCHED',
      context: 'Local-intent Offer post with architectural studio photo, valid campaign dates and direct link to your checkout offer page.',
      title: 'Adonis prepared your Google Business Offer post',
      copy: '“January 5-Session Recovery Block — Pay for 4. Book five guided sessions before 31 December and lock your January slots online.”',
      armedTags: ['4:3 studio photo matched', 'Valid dates attached', 'Not published yet'],
      doneTitle: 'Published live to Google Search & Maps',
      doneTags: ['Live on Google Maps', 'Offer badge active', 'Linked to /c/ offer page'],
      cta: 'Hold to publish to Google',
      doneMsg: 'Approved — native Offer post published to Google Business Profile.',
    },
  };

  const gateEl = $('#hero-gate');
  const gateBtn = $('#hold-gate-btn');
  const gateFill = $('#hold-gate-fill');
  const gateCta = $('#hold-gate-cta');
  const gateTimer = $('#hold-gate-timer');
  const gateFeedback = $('#gate-feedback');
  const gateNext = $('#gate-next-btn');
  const gateThreadBtns = $$('[data-gate-scene]');
  let gateKey = 'inbox';
  let gateDone = false;
  let holding = false;
  let holdStart = 0;

  const setText = (sel, txt) => { const el = $(sel); if (el) el.textContent = txt; };
  function setTags(items) {
    const c = $('#gate-artifacts');
    if (!c) return;
    c.replaceChildren(...items.map((label) => {
      const s = document.createElement('span');
      s.className = 'os-chip';
      s.textContent = label;
      return s;
    }));
  }

  function renderGate(key) {
    const sc = gateScenes[key];
    if (!sc || !gateEl) return;
    cancelHold(false);
    gateKey = key;
    gateDone = false;
    gateEl.dataset.state = 'armed';
    gateThreadBtns.forEach((b) => {
      const on = b.dataset.gateScene === key;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    setText('#gate-context-meta', sc.meta);
    setText('#gate-channel', sc.channel);
    setText('#gate-context-line', sc.context);
    setText('#gate-proposal-title', sc.title);
    setText('#gate-proposal-flag', '0 SENT YET');
    setText('#gate-proposal-copy', sc.copy);
    setText('#gate-status-text', 'WAITING FOR YOUR OK');
    $('#gate-status-dot')?.classList.remove('signal-dot--ok');
    $('#gate-status-dot')?.classList.add('signal-dot--pulse');
    $('#os-top-status')?.classList.remove('is-ok');
    setText('#os-top-status-text', 'Approval Gate: 3 ready');
    setTags(sc.armedTags);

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
    gateDone = true;
    const sc = gateScenes[gateKey];
    if (gateEl) gateEl.dataset.state = 'approved';
    setText('#gate-status-text', 'APPROVED & EXECUTED');
    $('#gate-status-dot')?.classList.remove('signal-dot--pulse');
    $('#gate-status-dot')?.classList.add('signal-dot--ok');
    $('#os-top-status')?.classList.add('is-ok');
    setText('#os-top-status-text', 'Approved · Executed');
    setText('#gate-proposal-title', sc.doneTitle);
    setText('#gate-proposal-flag', 'DISPATCHED');
    setTags(sc.doneTags);
    if (gateBtn) {
      gateBtn.dataset.holding = 'false';
      gateBtn.dataset.done = 'true';
      gateBtn.dataset.filled = 'low';
    }
    if (gateFill) gateFill.style.transform = 'scaleX(1)';
    $('#hold-gate-icon')?.setAttribute('href', '#aa-check');
    if (gateCta) gateCta.textContent = 'Approved & executed';
    if (gateTimer) gateTimer.textContent = '0.65s · DONE';
    if (gateFeedback) gateFeedback.textContent = sc.doneMsg;
    if (gateNext) gateNext.hidden = false;
    track('gate_approved', { scenario: gateKey });
  }

  function cancelHold(notice = true) {
    if (!holding) return;
    holding = false;
    if (gateEl) gateEl.dataset.state = 'armed';
    if (gateBtn) {
      gateBtn.dataset.holding = 'false';
      gateBtn.dataset.filled = 'low';
    }
    if (gateFill) gateFill.style.transform = 'scaleX(0)';
    if (gateTimer) gateTimer.textContent = '0.00s / 0.65s';
    if (notice && gateFeedback) {
      gateFeedback.textContent = 'Released early — nothing executed. Hold to 0.65s to commit.';
    }
  }

  function startHold() {
    if (gateDone) {
      renderGate(gateOrder[(gateOrder.indexOf(gateKey) + 1) % gateOrder.length]);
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
      if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); startHold(); }
    });
    gateBtn.addEventListener('keyup', (e) => {
      if (e.key === ' ' || e.key === 'Enter') cancelHold(true);
    });
    gateBtn.addEventListener('blur', () => cancelHold(false));
  }
  gateThreadBtns.forEach((b) => b.addEventListener('click', () => renderGate(b.dataset.gateScene)));
  gateNext?.addEventListener('click', () => renderGate(gateOrder[(gateOrder.indexOf(gateKey) + 1) % gateOrder.length]));

  // ── Sticky Scroll-Driven Product Cinema ───────────────────────────────────
  const cinemaSteps = $$('[data-cinema-step]');
  const cinemaScenes = $$('[data-scene]');
  const cinemaRailFill = $('#cinema-rail-fill');
  const cinemaLabels = [
    'CHAPTER 01 · OMNICHANNEL INBOX',
    'CHAPTER 02 · CAMPAIGN KITS & 3 STATIC ADS',
    'CHAPTER 03 · GOOGLE BUSINESS PROFILE',
    'CHAPTER 04 · DIARY, BUNDLES & RECEIPTS',
  ];
  let activeChapter = 0;

  function setChapter(idx) {
    if (idx === activeChapter && cinemaScenes[idx]?.classList.contains('is-active')) return;
    activeChapter = idx;
    cinemaSteps.forEach((btn, i) => {
      const on = i === idx;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', String(on));
    });
    cinemaScenes.forEach((sc, i) => sc.classList.toggle('is-active', i === idx));
    if (cinemaRailFill) cinemaRailFill.style.transform = `translateY(${idx * 100}%)`;
    setText('#cinema-stage-label', cinemaLabels[idx] || '');
    setText('#cinema-stage-count', `0${idx + 1} / 04`);
  }
  cinemaSteps.forEach((btn, i) => btn.addEventListener('click', () => setChapter(i)));

  if ('IntersectionObserver' in window && cinemaSteps.length) {
    const stepObs = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (e.isIntersecting) {
          const idx = Number(e.target.dataset.cinemaStep);
          if (!Number.isNaN(idx)) setChapter(idx);
        }
      });
    }, { rootMargin: '-34% 0px -46% 0px', threshold: 0.1 });
    cinemaSteps.forEach((s) => stepObs.observe(s));
  }

  // ── Interactive Approval Gate Boundary Switch (Bento) ─────────────────────
  const boundaryBtns = $$('[data-boundary]');
  const boundaryCopy = {
    approve: {
      inbox: 'Sending WhatsApp, Instagram DM, SMS, email or voice follow-ups',
      campaigns: 'Publishing landing pages, blog posts, Google Offers or Meta ad spend',
      diary: 'Moving client bookings, filling open slots or changing room rules',
      payments: 'Putting offers on sale, emailing PDF receipts or issuing refunds',
    },
    read: {
      inbox: 'Full person-centred thread history across WhatsApp, IG, Messenger and web',
      campaigns: 'Active seasonal briefs, clinic photography, offer prices and ad specs',
      diary: 'Real-time equipment concurrency, therapist rosters and open room gaps',
      payments: 'Paid memberships, remaining session bundle credits and receipt history',
    },
  };
  boundaryBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.boundary;
      const data = boundaryCopy[mode];
      if (!data) return;
      boundaryBtns.forEach((b) => b.setAttribute('aria-selected', String(b === btn)));
      setText('#bm-inbox', data.inbox);
      setText('#bm-campaigns', data.campaigns);
      setText('#bm-diary', data.diary);
      setText('#bm-payments', data.payments);
    });
  });

  // ── Pointer-Illuminated Bento Spotlight ───────────────────────────────────
  if (finePointer.matches) {
    $$('[data-spotlight]').forEach((card) => {
      card.addEventListener('pointermove', (e) => {
        const r = card.getBoundingClientRect();
        card.style.setProperty('--mx', `${(e.clientX - r.left).toFixed(1)}px`);
        card.style.setProperty('--my', `${(e.clientY - r.top).toFixed(1)}px`);
      });
    });
  }

  // ── Custom Raw WebGL Atmospheric Cobalt Light-Field Shader ────────────────
  const canvas = $('#cinema-gl');
  let gl = null;
  let glUniforms = null;
  let heroVisible = true;

  function initWebGL() {
    if (!canvas || reduced.matches) return;
    try {
      gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    } catch { gl = null; }
    if (!gl) return;

    const vsSrc = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.0,1.0);}';
    const fsSrc = `
      precision mediump float;
      uniform vec2 u_res;
      uniform float u_time;
      uniform vec2 u_mouse;
      uniform float u_scroll;

      float wave(vec2 uv, float freq, float speed, float shift) {
        return sin(uv.x * freq + u_time * speed + shift) * 0.14;
      }

      void main() {
        vec2 uv = gl_FragCoord.xy / u_res.xy;
        vec2 p = uv - vec2(0.5 + (u_mouse.x - 0.5) * 0.12, 0.72 - u_scroll * 0.16);
        p.x *= u_res.x / max(u_res.y, 1.0);

        float r = length(p);
        float beam1 = exp(-abs(uv.y - (0.76 + wave(uv, 3.2, 0.35, 0.0))) * 5.2);
        float beam2 = exp(-abs(uv.y - (0.62 + wave(uv, 4.6, -0.26, 2.1))) * 6.5);
        float halo  = exp(-r * 2.15);

        vec3 base   = vec3(0.024, 0.028, 0.042);
        vec3 cobalt = vec3(0.22, 0.45, 0.96);
        vec3 silver = vec3(0.58, 0.74, 0.98);

        vec3 col = base;
        col += cobalt * halo * 0.34;
        col += cobalt * beam1 * 0.15 * smoothstep(0.0, 0.65, 1.0 - abs(uv.x - 0.5) * 1.45);
        col += silver * beam2 * 0.075 * smoothstep(0.0, 0.7, 1.0 - abs(uv.x - 0.52) * 1.5);

        float vig = smoothstep(1.35, 0.2, length(uv - vec2(0.5, 0.65)));
        col *= (0.62 + 0.38 * vig);
        gl_FragColor = vec4(col, 1.0);
      }
    `;

    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      return gl.getShaderParameter(sh, gl.COMPILE_STATUS) ? sh : null;
    };
    const vs = compile(gl.VERTEX_SHADER, vsSrc);
    const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
    if (!vs || !fs) { gl = null; return; }
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { gl = null; return; }
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 1,-1, -1,1, 1,1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    glUniforms = {
      res: gl.getUniformLocation(prog, 'u_res'),
      time: gl.getUniformLocation(prog, 'u_time'),
      mouse: gl.getUniformLocation(prog, 'u_mouse'),
      scroll: gl.getUniformLocation(prog, 'u_scroll'),
    };
    resizeGL();
  }

  function resizeGL() {
    if (!gl || !canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
    const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      gl.viewport(0, 0, w, h);
    }
  }

  const heroEl = $('.hero');
  if ('IntersectionObserver' in window && heroEl) {
    new IntersectionObserver((entries) => {
      heroVisible = entries[0]?.isIntersecting ?? true;
    }, { threshold: 0.01 }).observe(heroEl);
  }

  // ── Unified Single RAF Loop (WebGL + Hold Gate + 3D Hero Scrub + iPhone Parallax) ─
  const header = $('.site-header');
  const progressBar = $('.reading-progress');
  const osWindow = $('#os-window');
  const iphoneStage = $('#iphone-stage');
  const iphones = $$('[data-parallax]');

  let mouseX = 0.5, mouseY = 0.5, smoothMX = 0.5, smoothMY = 0.5;
  let scrollY = window.scrollY || 0;
  let smoothScroll = scrollY;
  let docHeight = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
  let iphoneTop = 0;

  function cacheLayout() {
    docHeight = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    if (iphoneStage) {
      const r = iphoneStage.getBoundingClientRect();
      iphoneTop = r.top + window.scrollY;
    }
    resizeGL();
  }

  window.addEventListener('scroll', () => { scrollY = window.scrollY || 0; }, { passive: true });
  window.addEventListener('resize', cacheLayout, { passive: true });
  if (finePointer.matches) {
    window.addEventListener('pointermove', (e) => {
      mouseX = e.clientX / Math.max(1, window.innerWidth);
      mouseY = e.clientY / Math.max(1, window.innerHeight);
    }, { passive: true });
  }

  initWebGL();
  cacheLayout();
  applyMotion();
  motionBtn?.addEventListener('click', () => { paused = !paused; applyMotion(); });
  reduced.addEventListener('change', () => { paused = reduced.matches; applyMotion(); });

  function tick(now) {
    smoothScroll += (scrollY - smoothScroll) * 0.14;
    smoothMX += (mouseX - smoothMX) * 0.06;
    smoothMY += (mouseY - smoothMY) * 0.06;

    // Header chrome & reading progress
    if (header) header.classList.toggle('is-scrolled', scrollY > 14);
    if (progressBar) {
      const pct = Math.max(0, Math.min(1, scrollY / docHeight));
      progressBar.style.transform = `scaleX(${pct.toFixed(4)})`;
    }

    // Hold-to-Approve progress inside the same loop
    if (holding) {
      const ratio = Math.min(1, (now - holdStart) / GATE_MS);
      if (gateFill) gateFill.style.transform = `scaleX(${ratio.toFixed(4)})`;
      if (gateTimer) gateTimer.textContent = `${(ratio * 0.65).toFixed(2)}s / 0.65s`;
      if (gateBtn) gateBtn.dataset.filled = ratio > 0.52 ? 'high' : 'low';
      if (ratio >= 1) commitGate();
    }

    if (!paused && !reduced.matches) {
      // 3D perspective scrub on the Hero Adonis OS Window (10.5deg -> 0deg)
      if (osWindow && window.innerWidth > 900) {
        const p = Math.max(0, Math.min(1, smoothScroll / 380));
        const rx = (1 - p) * 10.5;
        const sc = 0.955 + p * 0.045;
        osWindow.style.transform = `rotateX(${rx.toFixed(2)}deg) scale(${sc.toFixed(4)})`;
      } else if (osWindow) {
        osWindow.style.transform = '';
      }

      // Subtle Z-depth scroll parallax on side iPhones
      if (iphoneStage && window.innerWidth > 900) {
        const rel = (smoothScroll + window.innerHeight * 0.5 - iphoneTop) / window.innerHeight;
        const clamped = Math.max(-1, Math.min(1, rel));
        iphones.forEach((phone) => {
          const amt = Number(phone.dataset.parallax) || 0;
          if (amt !== 0) phone.style.transform = `translate3d(0, ${(clamped * amt).toFixed(1)}px, 0)`;
        });
      }

      // GPU WebGL light field (only when hero is visible)
      if (gl && glUniforms && heroVisible) {
        gl.uniform2f(glUniforms.res, canvas.width, canvas.height);
        gl.uniform1f(glUniforms.time, now * 0.001);
        gl.uniform2f(glUniforms.mouse, smoothMX, smoothMY);
        gl.uniform1f(glUniforms.scroll, Math.min(1, smoothScroll / 700));
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
    }

    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);

  // ── Demo Dialog & /api/site-demo-lead Submission ──────────────────────────
  const dialog = $('#demo-dialog');
  const form = $('#demo-form');
  const successEl = $('.demo-success');
  const formError = $('#form-error');
  const sourceInput = $('#demo-source');
  let opener = null;

  function openDialog(trigger) {
    if (!dialog) return;
    opener = trigger || document.activeElement;
    if (sourceInput && trigger?.dataset?.source) sourceInput.value = trigger.dataset.source;
    if (formError) { formError.hidden = true; formError.textContent = ''; }
    if (form) form.hidden = false;
    if (successEl) successEl.hidden = true;
    document.documentElement.classList.add('adonis-dialog-open');
    dialog.showModal();
    $('#demo-name')?.focus();
    track('demo_dialog_open', { source: sourceInput?.value || 'unknown' });
  }

  function closeDialog() {
    if (!dialog?.open) return;
    dialog.close();
  }

  dialog?.addEventListener('close', () => {
    document.documentElement.classList.remove('adonis-dialog-open');
    if (opener && typeof opener.focus === 'function') opener.focus();
  });
  dialog?.addEventListener('click', (e) => { if (e.target === dialog) closeDialog(); });
  $$('[data-close]').forEach((b) => b.addEventListener('click', closeDialog));
  $$('[data-demo]').forEach((el) => {
    el.addEventListener('click', (e) => { e.preventDefault(); openDialog(el); });
  });

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!formError) return;
    formError.hidden = true;

    const fd = new FormData(form);
    const payload = {
      name: String(fd.get('name') || '').trim(),
      email: String(fd.get('email') || '').trim(),
      business: String(fd.get('business') || '').trim(),
      notes: String(fd.get('notes') || '').trim(),
      source: String(fd.get('source') || 'hero'),
      website: String(fd.get('website') || ''),
    };

    if (!payload.name || !payload.email || !payload.email.includes('@')) {
      formError.textContent = 'Please enter your name and a valid work email.';
      formError.hidden = false;
      return;
    }

    const submitBtn = form.querySelector('button[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;

    try {
      const res = await fetch('/api/site-demo-lead', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error('Request failed');
      form.hidden = true;
      if (successEl) successEl.hidden = false;
      track('demo_submitted', { source: payload.source });
    } catch {
      formError.textContent = 'Could not send right now — please try again or email hello@adonisagent.ie.';
      formError.hidden = false;
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });
})();
