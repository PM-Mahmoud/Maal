'use strict';
// Free HelloMaal Score: the four steps and the result (Figma page 03).
// The maths comes from /score/score-formula.js and /score/quick-score.js, the
// same files the server uses before it emails a score. ?kiosk=1 is the event-tablet
// mode: it resets between people and never keeps one person's answers.
(() => {
  const QS = window.HMQuickScore;
  const intro = document.getElementById('sc-intro');
  const flow = document.getElementById('sc-flow');
  const startBtn = document.getElementById('sc-start');
  if (!QS || !intro || !flow || !startBtn) return;

  const KIOSK = document.body.dataset.kiosk === '1';
  const params = new URLSearchParams(window.location.search);
  // ?src=<tag> marks where a waitlist signup came from (e.g. an event stall).
  const SOURCE = params.get('src') || (KIOSK ? 'kiosk' : 'website');
  const IDLE_RESET_MS = 90 * 1000;
  const DONE_RESET_SECONDS = 15;
  // What the person has typed, as text. Only HECS-HELP starts filled in: most people have none.
  const BLANK_ANSWERS = { age: '', income: '', assets: '', debts: '', hecs: '0', superBalance: '' };
  const STEPS = [
    { title: 'You', question: 'How old are you and what do you earn?', fields: [
      { key: 'age', label: 'Age', suffix: 'years', example: '35' },
      { key: 'income', label: 'Annual income (before tax)', prefix: '$', example: '95,000' },
    ] },
    { title: 'Wealth', question: 'Roughly what do you own?', fields: [
      { key: 'assets', label: 'Total assets', prefix: '$', example: '250,000', hint: 'Home, investments, savings: everything you own.' },
    ] },
    { title: 'Debt', question: 'And what do you owe?', fields: [
      { key: 'debts', label: 'Loans and cards', prefix: '$', example: '80,000', hint: 'Mortgage, car, credit cards. HECS-HELP goes below.' },
      { key: 'hecs', label: 'HECS-HELP debt', prefix: '$', example: '0', hint: 'Your balance is in myGov, under the ATO. Leave it at 0 if you have none.' },
    ] },
    { title: 'Super', question: 'What’s your current super balance?', fields: [
      { key: 'superBalance', label: 'Super balance', prefix: '$', example: '90,000', hint: 'Combined across all your funds.' },
    ] },
  ];

  let answers = Object.assign({}, BLANK_ANSWERS);
  let step = 0;
  let started = false;

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtAUD = (n) => (n < 0 ? '−$' : '$') + Math.abs(Math.round(n)).toLocaleString('en-AU');
  const reduceMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ICON = {
    check: '<svg class="hs-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg>',
    alert: '<svg class="hs-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/></svg>',
  };

  function show(view) {
    intro.hidden = view !== 'intro';
    flow.hidden = view === 'intro';
    window.scrollTo(0, 0);
  }

  function focusHeading() {
    const h = flow.querySelector('h1');
    if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); }
  }

  function showError(inp, message) {
    const el = document.getElementById(`${inp.id}-error`);
    el.textContent = message || '';
    el.hidden = !message;
    inp.closest('.pp-control').classList.toggle('is-error', !!message);
    if (message) inp.setAttribute('aria-invalid', 'true'); else inp.removeAttribute('aria-invalid');
  }

  function renderStep() {
    const cur = STEPS[step];
    const bar = STEPS.map((_, i) => `<span class="${i <= step ? 'on' : ''}"></span>`).join('');
    const fields = cur.fields.map((f) => {
      const id = `sc-${f.key}`;
      const describedBy = `${f.hint ? `${id}-hint ` : ''}${id}-error`;
      return `<div class="pp-field">
        <label class="pp-label" for="${id}">${esc(f.label)}</label>
        <div class="pp-control">
          ${f.prefix ? `<span class="pp-affix" aria-hidden="true">${f.prefix}</span>` : ''}
          <input id="${id}" data-key="${f.key}" type="text" inputmode="numeric" autocomplete="off" placeholder="e.g. ${esc(f.example)}" value="${esc(answers[f.key])}" aria-describedby="${describedBy}">
          ${f.suffix ? `<span class="pp-affix" aria-hidden="true">${f.suffix}</span>` : ''}
        </div>
        ${f.hint ? `<p class="pp-hint" id="${id}-hint">${esc(f.hint)}</p>` : ''}
        <p class="pp-error" id="${id}-error" role="alert" hidden></p>
      </div>`;
    }).join('');
    flow.innerHTML = `<section class="sc-flow" aria-labelledby="sc-q">
      <div class="sc-progress">
        <p class="pp-eyebrow">Step ${step + 1} of ${STEPS.length} · ${cur.title}</p>
        <div class="sc-bar" role="progressbar" aria-label="Progress" aria-valuemin="1" aria-valuemax="${STEPS.length}" aria-valuenow="${step + 1}">${bar}</div>
      </div>
      <h1 id="sc-q" class="pp-h1 pp-h1-sm">${esc(cur.question)}</h1>
      <form class="pp-card sc-fields" id="sc-step-form" novalidate>${fields}<button type="submit" hidden></button></form>
      <div class="sc-actions">
        <button type="button" class="hs-btn hs-btn-secondary" id="sc-back">Back</button>
        <button type="button" class="hs-btn hs-btn-primary" id="sc-next">${step === STEPS.length - 1 ? 'See my score' : 'Continue'}</button>
      </div>
    </section>`;
    show('flow');

    flow.querySelectorAll('input[data-key]').forEach((inp) => {
      const key = inp.dataset.key;
      inp.addEventListener('input', () => { answers[key] = inp.value; showError(inp, ''); });
      // Tidy "90k" to "90,000" on the way out, so the person sees how we read it.
      inp.addEventListener('blur', () => {
        const { value } = QS.readAnswer(key, inp.value);
        if (value === undefined || key === 'age') return;
        inp.value = value.toLocaleString('en-AU');
        answers[key] = inp.value;
      });
    });
    const next = () => {
      const wrong = [...flow.querySelectorAll('input[data-key]')].filter((inp) => {
        const { error } = QS.readAnswer(inp.dataset.key, inp.value);
        showError(inp, error);
        return error;
      });
      if (wrong.length) { wrong[0].focus(); return; }
      if (step < STEPS.length - 1) { step += 1; renderStep(); focusHeading(); } else { renderResult(); }
    };
    document.getElementById('sc-step-form').addEventListener('submit', (e) => { e.preventDefault(); next(); });
    document.getElementById('sc-next').addEventListener('click', next);
    document.getElementById('sc-back').addEventListener('click', () => {
      if (step > 0) { step -= 1; renderStep(); focusHeading(); } else { show('intro'); startBtn.focus(); }
    });
  }

  function ring(total) {
    // 100 marks, one per point. revealScore() fills them in; with reduced motion they start filled.
    const still = reduceMotion();
    const marks = Array.from({ length: 100 }, (_, n) => {
      const a = (n / 100) * 2 * Math.PI - Math.PI / 2;
      const at = (r) => `${(90 + r * Math.cos(a)).toFixed(2)} ${(90 + r * Math.sin(a)).toFixed(2)}`;
      return `<path class="sc-mark${still && n < total ? ' on' : ''}" d="M${at(66)}L${at(84)}"/>`;
    }).join('');
    return `<div class="sc-ring" role="img" aria-label="HelloMaal Score ${total} out of 100">
      <svg width="180" height="180" viewBox="0 0 180 180" aria-hidden="true">${marks}</svg>
      <div class="sc-ring-num" aria-hidden="true"><b>${still ? total : 0}</b><span>/ 100</span></div>
    </div>`;
  }

  // Score reveal (DESIGN.md section 8): the number and its marks fill together over 1.4s, once.
  function revealScore(total) {
    const num = flow.querySelector('.sc-ring-num b');
    const marks = flow.querySelectorAll('.sc-mark');
    const start = performance.now();
    const tick = (now) => {
      if (!num.isConnected) return;
      const x = Math.min(1, Math.max(0, (now - start) / 1400));
      const n = Math.round(total * (1 - (1 - x) ** 4));
      num.textContent = String(n);
      marks.forEach((m, i) => m.classList.toggle('on', i < n));
      if (x < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  function renderResult() {
    const { inputs } = QS.readAnswers(answers);
    const res = QS.computeQuickScore(inputs);
    const insight = (parts, down) => parts.map((p) => `<p><b>${esc(p.label)}</b>${esc(p.text)}</p>`).join('');
    const pillars = res.pillars.map((p) => {
      if (!p.included) {
        return `<div class="sc-prow sc-prow--out">
        <span class="sc-prow-name">${esc(p.label)}</span>
        <span class="sc-prow-w">${p.weight}%</span>
        <span class="sc-prow-out">Not included yet</span>
      </div>`;
      }
      return `<div class="sc-prow">
        <span class="sc-prow-name">${esc(p.label)}</span>
        <span class="sc-prow-w">${p.weight}%</span>
        <span class="sc-track" aria-hidden="true"><span data-w="${p.score}"${reduceMotion() ? ` style="width:${p.score}%"` : ''}></span></span>
        <span class="sc-prow-v pp-num"><span class="hs-sr-only">${esc(p.label)}: </span>${p.score}</span>
      </div>`;
    }).join('');
    const nexts = res.nextSteps.map((t, i) => `<div class="sc-step"><span class="sc-step-n" aria-hidden="true">${i + 1}</span><p>${esc(t)}</p></div>`).join('');

    flow.innerHTML = `<section class="sc-result" aria-labelledby="sc-res-title">
      <div class="pp-card sc-summary">
        ${ring(res.total)}
        <div class="sc-summary-copy">
          <p class="pp-eyebrow">Your result</p>
          <h1 id="sc-res-title" class="pp-h1 pp-h1-sm">Your estimated HelloMaal Score is in.</h1>
          <span class="pp-badge">${esc(res.band)}</span>
          <p>Based on what you told us, your net worth is <b class="pp-strong">${fmtAUD(res.netWorth)}</b>, super included. Here’s what’s helping, what’s holding you back, and three things worth understanding next.</p>
        </div>
      </div>
      <div class="sc-insights">
        ${res.helpingParts.length ? `<div class="pp-card sc-insight"><div class="sc-insight-head">${ICON.check}What’s helping</div>${insight(res.helpingParts)}</div>` : ''}
        ${res.holdingBackParts.length ? `<div class="pp-card sc-insight sc-insight-down"><div class="sc-insight-head">${ICON.alert}What’s holding you back</div>${insight(res.holdingBackParts)}</div>` : ''}
      </div>
      <div class="pp-card sc-pillars">
        <h2 class="pp-h3">Your five parts</h2>
        ${pillars}
        <p class="pp-small">This is an estimate from ${res.measured} of the 5 parts. We don’t ask about your cash, spending or cover here, so your cash buffer and safety net are left out instead of guessed. Debt covered by what you own is treated like a home loan and judged on its repayments.</p>
      </div>
      <div class="pp-card sc-next">
        <h2 class="pp-h3">Your next 3 things to understand</h2>
        ${nexts}
        <p class="pp-small">These are educational prompts, not personal financial advice.</p>
      </div>
      <div class="sc-email" id="sc-email">
        <h2 class="pp-h2">Email me my score and save my spot.</h2>
        <p class="pp-muted">Get your score breakdown and next 3 moves by email, and join the waitlist for early access. We won’t sell or share your email.</p>
        <form id="sc-email-form" autocomplete="${KIOSK ? 'off' : 'on'}" novalidate>
          <div class="sc-email-row">
            <div class="pp-field"><label class="pp-label" for="sc-name">First name</label><div class="pp-control pp-control-sm"><input id="sc-name" type="text" placeholder="First name" maxlength="100" autocomplete="${KIOSK ? 'off' : 'given-name'}"></div></div>
            <div class="pp-field"><label class="pp-label" for="sc-mail">Email address</label><div class="pp-control pp-control-sm" id="sc-mail-control"><input id="sc-mail" type="email" placeholder="you@example.com" autocomplete="${KIOSK ? 'off' : 'email'}" autocapitalize="off" spellcheck="false" aria-describedby="sc-mail-error"></div></div>
            <button type="submit" class="hs-btn hs-btn-primary" id="sc-send">Send my score</button>
          </div>
          <p class="pp-error" id="sc-mail-error" role="alert" hidden></p>
          <label class="pp-check" style="margin-top:16px"><input id="sc-consent" type="checkbox"> Also put me on the waitlist and email my early-access invite and occasional HelloMaal updates. Unsubscribe any time.</label>
        </form>
      </div>
      <div class="sc-actions">
        <button type="button" class="hs-btn hs-btn-ghost" id="sc-restart">← Start over</button>
        ${KIOSK ? '' : '<a href="/pricing" class="hs-btn hs-btn-secondary">See pricing →</a>'}
      </div>
    </section>`;
    show('flow');
    focusHeading();

    if (!reduceMotion()) {
      requestAnimationFrame(() => requestAnimationFrame(() => {
        revealScore(res.total);
        flow.querySelectorAll('.sc-track span').forEach((el, i) => {
          el.style.transitionDelay = `${0.4 + i * 0.12}s`;
          el.style.width = el.dataset.w + '%';
        });
      }));
    }

    const form = document.getElementById('sc-email-form');
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const btn = document.getElementById('sc-send');
      const err = document.getElementById('sc-mail-error');
      const ctl = document.getElementById('sc-mail-control');
      const email = document.getElementById('sc-mail').value.trim();
      const name = document.getElementById('sc-name').value.trim();
      const consent = document.getElementById('sc-consent').checked;
      err.hidden = true; ctl.classList.remove('is-error');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        err.textContent = 'Please enter a valid email address.';
        err.hidden = false; ctl.classList.add('is-error');
        document.getElementById('sc-mail').focus();
        return;
      }
      btn.disabled = true; btn.textContent = 'Sending…';
      fetch('/score/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          age: inputs.age, income: inputs.income, assets: inputs.assets, debts: inputs.debts, hecs: inputs.hecs,
          superBalance: inputs.superBalance, email, name, consent, source: SOURCE,
        }),
      }).then((resp) => resp.json().catch(() => ({})).then((data) => {
        if (!resp.ok || !data.ok) throw new Error(data.error || 'We couldn’t send your score just now. Please try again.');
        return data;
      })).then(showSent).catch((e2) => {
        err.textContent = e2.message || 'Something went wrong. Please try again.';
        err.hidden = false;
        btn.disabled = false; btn.textContent = 'Send my score';
      });
    });

    document.getElementById('sc-restart').addEventListener('click', () => {
      if (KIOSK) { resetForNextPerson(); return; }
      step = 0; renderStep(); focusHeading();
    });
  }

  function showSent(data) {
    const box = document.getElementById('sc-email');
    if (!box) return;
    let title; let body;
    if (data.emailed) {
      title = 'Check your inbox.';
      body = 'Your HelloMaal Score is on its way.';
      if (data.waitlisted) body += ' If that email has a confirm link, click it to finish joining the waitlist.';
    } else {
      title = 'We couldn’t email you just now.';
      body = 'Check your inbox for an earlier email from us, or try again a little later.';
    }
    box.innerHTML = `<div class="sc-sent" role="status"><h2 class="pp-h2">${title}</h2><p class="pp-muted">${body}</p>${KIOSK ? '<p class="pp-small sc-countdown" id="sc-countdown"></p>' : ''}</div>`;
    if (KIOSK) startDoneCountdown();
  }

  // ── Kiosk: never leave one person's answers or email for the next ──
  let idleTimer = null; let doneTimer = null;
  function resetForNextPerson() {
    clearInterval(doneTimer); doneTimer = null;
    answers = Object.assign({}, BLANK_ANSWERS);
    step = 0; started = false;
    flow.innerHTML = '';
    show('intro');
  }
  function startDoneCountdown() {
    let left = DONE_RESET_SECONDS;
    const el = document.getElementById('sc-countdown');
    const tick = () => {
      if (el) el.textContent = `Thanks! Restarting for the next person in ${left}s…`;
      if (left-- <= 0) resetForNextPerson();
    };
    tick();
    doneTimer = setInterval(tick, 1000);
  }
  function armIdleReset() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { if (started) resetForNextPerson(); armIdleReset(); }, IDLE_RESET_MS);
  }
  if (KIOSK) {
    ['pointerdown', 'keydown', 'input', 'scroll'].forEach((ev) => document.addEventListener(ev, armIdleReset, { passive: true }));
    armIdleReset();
  }

  startBtn.addEventListener('click', () => { started = true; step = 0; renderStep(); focusHeading(); });
})();
