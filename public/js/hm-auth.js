/* HelloMaal access screens (views/auth-*.ejs): shared behaviour.
   Loaded as a file (no inline handlers: Helmet CSP sets script-src-attr 'none').
   Every block checks for its own elements, so one file serves every screen. */
(function () {
  'use strict';
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  function $(id) { return document.getElementById(id); }

  // The server says this browser is signed out: tell any tab still open on the
  // last account (client/src/lib/account-guard.mjs).
  if (document.querySelector('#login-form[data-signed-out]')) { try { localStorage.removeItem('hm-account'); } catch (e) { /* storage off */ } }

  // ── Show / hide password: <button data-eye-for="inputId"> ────────────────
  document.querySelectorAll('[data-eye-for]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var input = $(btn.getAttribute('data-eye-for'));
      if (!input) return;
      var show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.setAttribute('aria-pressed', String(show));
      btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    });
  });

  function showHint(el, msg) {
    if (!el) return;
    var span = el.querySelector('span:last-child') || el;
    span.textContent = msg;
    el.hidden = !msg;
  }

  // ── Live password rules (same rules as the server, lib/password-rules.js) ──
  function check(v) {
    return {
      upper: /[A-Z]/.test(v), lower: /[a-z]/.test(v), num: /[0-9]/.test(v),
      len: v.length >= 8 && v.length <= 64, bytes: new TextEncoder().encode(v).length <= 72, special: /[^A-Za-z0-9]/.test(v)
    };
  }
  var RULE_TIPS = { special: 'a special character', num: 'a number', upper: 'an uppercase letter', lower: 'a lowercase letter' };
  function passwordRules(input, onChange) {
    var rules = document.querySelectorAll('#pw-rules li[data-rule]');
    var bars = $('pw-bars');
    var label = $('pw-label');
    function update() {
      var v = input.value;
      var c = check(v);
      var missing = Object.keys(c).filter(function (k) { return !c[k]; });
      var ok = missing.length === 0;
      rules.forEach(function (li) { li.classList.toggle('ok', !!v && c[li.getAttribute('data-rule')]); });
      // Count the two length limits together so the byte cap adds no strength.
      var met = ['upper', 'lower', 'num', 'special'].filter(function (k) { return c[k]; }).length
        + (c.len && c.bytes ? 1 : 0);
      var level = !v ? 0 : ok ? (v.length >= 12 ? 4 : 3) : Math.max(1, Math.min(3, met - 1));
      if (bars) bars.setAttribute('data-level', String(level));
      if (label) {
        if (!v) label.textContent = 'Use at least 8 characters.';
        else if (ok) label.textContent = v.length >= 12 ? 'Strong password.' : 'Good. A longer password is even stronger.';
        else if (!c.len) label.textContent = v.length > 64 ? 'Too long. Use 64 characters or fewer.' : 'Too short. Use at least 8 characters.';
        else if (!c.bytes) label.textContent = 'That password is too long. Emoji and accented letters take up more room, so use fewer of them.';
        else label.textContent = (level >= 3 ? 'Good. ' : 'Weak. ') + 'Add ' + RULE_TIPS[missing[0]] + ' to make it strong.';
      }
      if (onChange) onChange(ok);
      return ok;
    }
    input.addEventListener('input', update);
    update();
    return { isValid: function () { var c = check(input.value); return Object.keys(c).every(function (k) { return c[k]; }); } };
  }

  // ── Log in ──────────────────────────────────────────────────────────────
  var loginForm = $('login-form');
  if (loginForm) {
    var lEmail = $('login-email');
    var lPw = $('login-password');
    var lErr = $('login-error');
    var fail = function (msg, el) { lErr.textContent = msg; lErr.hidden = false; el.focus(); };
    loginForm.addEventListener('submit', function (e) {
      if (!EMAIL_RE.test(lEmail.value.trim())) { e.preventDefault(); return fail('Enter a valid email address.', lEmail); }
      if (!lPw.value) { e.preventDefault(); return fail('Enter your password.', lPw); }
    });
    var useCode = $('use-code');
    if (useCode) useCode.addEventListener('click', function () {
      var v = lEmail.value.trim();
      if (!EMAIL_RE.test(v)) return fail('Enter your email above and we’ll send you a sign-in code.', lEmail);
      $('code-email').value = v;
      $('code-form').submit();
    });
    if (!lEmail.value) lEmail.focus(); else lPw.focus();
  }

  // ── Sign up (two steps on one page) ─────────────────────────────────────
  var offerForm = $('offer-form');
  if (offerForm) {
    var offer = $('step-offer');
    var account = $('step-account');
    var offerEmail = $('offer-email');
    var offerField = $('offer-field');
    var offerErr = $('offer-error');
    var accEmail = $('acc-email');
    var accEmailText = $('acc-email-text');
    var accName = $('acc-name');
    var accPw = $('acc-password');
    var accNext = $('acc-next');
    var rules = passwordRules(accPw, function () { sync(); });
    function sync() { accNext.disabled = !(rules && rules.isValid() && EMAIL_RE.test(accEmail.value) && accName.value.trim()); }
    accName.addEventListener('input', sync);
    function showStep(toAccount) {
      offer.hidden = toAccount; account.hidden = !toAccount;
      (toAccount ? accName : offerEmail).focus();
      window.scrollTo(0, 0);
    }
    offerForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var v = offerEmail.value.trim();
      if (!EMAIL_RE.test(v)) {
        offerField.classList.add('is-error');
        offerEmail.setAttribute('aria-invalid', 'true');
        showHint(offerErr, v ? 'That email doesn’t look right. Check it and try again.' : 'Enter your email address.');
        offerEmail.focus();
        return;
      }
      offerField.classList.remove('is-error');
      offerEmail.removeAttribute('aria-invalid');
      showHint(offerErr, '');
      accEmail.value = v; accEmailText.textContent = v;
      showStep(true); sync();
    });
    offerEmail.addEventListener('input', function () {
      if (offerField.classList.contains('is-error') && EMAIL_RE.test(offerEmail.value.trim())) {
        offerField.classList.remove('is-error'); offerEmail.removeAttribute('aria-invalid'); showHint(offerErr, '');
      }
    });
    var back = function () { offerEmail.value = accEmail.value; showStep(false); };
    $('acc-back').addEventListener('click', back);
    $('acc-change').addEventListener('click', back);
    $('use-code').addEventListener('click', function () {
      var name = accName.value.trim();
      if (!name) { accName.focus(); return; }
      $('code-email').value = accEmail.value;
      $('code-name').value = name;
      // Carry the Turnstile token from the account form, when the widget is on.
      var token = document.querySelector('#account-form [name="cf-turnstile-response"]');
      if (token && $('code-turnstile')) $('code-turnstile').value = token.value;
      $('code-form').submit();
    });
    $('account-form').addEventListener('submit', function (e) {
      if (accNext.disabled) e.preventDefault();
    });
    sync();
    if (!offer.hidden) offerEmail.focus();
  }

  // ── Reset password (one screen: new + confirm) ──────────────────────────
  var resetForm = $('reset-form');
  if (resetForm) {
    var rPw = $('reset-password');
    var rConfirm = $('reset-confirm');
    var rSave = $('reset-save');
    var rHint = $('confirm-hint');
    var rRules = passwordRules(rPw, function () { rSync(); });
    function rSync() {
      var match = rConfirm.value && rConfirm.value === rPw.value;
      if (!rConfirm.value) { rHint.hidden = true; rHint.classList.remove('is-error'); }
      else {
        rHint.hidden = false;
        rHint.classList.toggle('is-error', !match);
        rHint.querySelector('span').textContent = match ? 'Passwords match.' : 'These passwords don’t match yet.';
      }
      rSave.disabled = !(rRules && rRules.isValid() && match);
    }
    rConfirm.addEventListener('input', rSync);
    resetForm.addEventListener('submit', function (e) {
      if (rSave.disabled) { e.preventDefault(); return; }
      rSave.disabled = true; rSave.textContent = 'Saving…';
    });
    rSync();
    rPw.focus();
  }

  // ── Forgot password ─────────────────────────────────────────────────────
  var forgotForm = $('forgot-form');
  if (forgotForm) {
    var fEmail = $('forgot-email');
    forgotForm.addEventListener('submit', function (e) {
      if (!EMAIL_RE.test(fEmail.value.trim())) {
        e.preventDefault();
        fEmail.closest('.ha-field').classList.add('is-error');
        fEmail.setAttribute('aria-invalid', 'true');
        showHint($('forgot-error'), 'Enter a valid email address.');
        fEmail.focus();
      }
    });
    fEmail.focus();
  }

  // ── Google link ─────────────────────────────────────────────────────────
  var linkPw = $('link-password');
  if (linkPw) linkPw.focus();

  // ── 6-digit code boxes + resend ─────────────────────────────────────────
  var otpWrap = document.querySelector('[data-otp]');
  if (otpWrap) {
    var digits = otpWrap.querySelectorAll('input');
    var hidden = $(otpWrap.getAttribute('data-target'));
    var submit = $('otp-submit');
    var syncCode = function () {
      var code = Array.prototype.map.call(digits, function (d) { return d.value; }).join('');
      if (hidden) hidden.value = code;
      if (submit) submit.disabled = code.length < 6;
    };
    Array.prototype.forEach.call(digits, function (d, i) {
      d.addEventListener('input', function () {
        var val = d.value.replace(/\D/g, '');
        if (val.length > 1) { // autofill or paste: spread across the boxes
          val.split('').slice(0, digits.length - i).forEach(function (ch, j) { digits[i + j].value = ch; });
          digits[Math.min(i + val.length, digits.length - 1)].focus();
        } else {
          d.value = val;
          if (val && i < digits.length - 1) digits[i + 1].focus();
        }
        syncCode();
      });
      d.addEventListener('keydown', function (e) {
        if (e.key === 'Backspace' && !d.value && i > 0) { digits[i - 1].value = ''; digits[i - 1].focus(); syncCode(); e.preventDefault(); }
        if (e.key === 'ArrowLeft' && i > 0) digits[i - 1].focus();
        if (e.key === 'ArrowRight' && i < digits.length - 1) digits[i + 1].focus();
      });
      d.addEventListener('paste', function (e) {
        var text = ((e.clipboardData || window.clipboardData).getData('text') || '').replace(/\D/g, '').slice(0, 6);
        if (!text) return;
        e.preventDefault();
        text.split('').forEach(function (ch, j) { if (digits[j]) digits[j].value = ch; });
        digits[Math.min(text.length, digits.length) - 1].focus();
        syncCode();
      });
    });
    $('otp-form').addEventListener('submit', function (e) {
      syncCode();
      if (hidden.value.length < 6) { e.preventDefault(); return; }
      submit.disabled = true;
    });
    syncCode();
    digits[0].focus();

    var row = $('resend-row');
    if (row) {
      var email = row.getAttribute('data-email');
      var timer = $('resend-timer');
      var ready = $('resend-ready');
      var countdown = $('countdown');
      var status = $('resend-status');
      var btn = $('btn-resend');
      var startWait = function (seconds) {
        if (seconds <= 0) { timer.hidden = true; ready.hidden = false; return; }
        timer.hidden = false; ready.hidden = true; countdown.textContent = seconds;
        var t = setInterval(function () {
          seconds--; countdown.textContent = seconds;
          if (seconds <= 0) { clearInterval(t); timer.hidden = true; ready.hidden = false; }
        }, 1000);
      };
      startWait(Number(row.getAttribute('data-wait') || 60));
      btn.addEventListener('click', function () {
        btn.disabled = true;
        status.textContent = 'Sending…';
        fetch('/resend-otp', {
          method: 'POST', credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: email })
        }).then(function (r) { return r.json().catch(function () { return {}; }); }).then(function (d) {
          status.textContent = d.ok ? 'New code sent.' : (d.error || 'Couldn’t send. Try again shortly.');
          btn.disabled = false;
          if (d.ok) { setTimeout(function () { status.textContent = ''; }, 4000); startWait(60); }
        }).catch(function () { status.textContent = 'Couldn’t send. Try again shortly.'; btn.disabled = false; });
      });
    }
  }
})();
