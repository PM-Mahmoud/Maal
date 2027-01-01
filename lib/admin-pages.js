'use strict';
// The body of each admin page. Pure: numbers in (db/admin-metrics.js), HTML out.
const ui = require('./admin-ui');
const { esc, num, share, plural, date, calendarDay, ago, badge, card, tile, tiles, dayChart, barList, splitBar, tableCard, tabs } = ui;
const { trialStatus, isPaidPlan } = require('./membership');
const { GOALS, HEARD_FROM } = require('./welcome');

const SIGN_IN_SERIES = [{ key: 'ok', name: 'Signed in', tone: 'c1' }, { key: 'failed', name: 'Failed', tone: 'c2' }];
const one = (name) => [{ key: 'n', name, tone: 'c1' }];
const grid = (...cards) => `<div class="cards">${cards.join('')}</div>`;
const small = (text) => `<span class="muted">${text}</span>`;
const total = (rows, key = 'n') => (rows ? rows.reduce((sum, r) => sum + r[key], 0) : null);

const planParts = (p) => [
  { name: 'Paid membership', n: p.paid, tone: 'c1' }, { name: 'Free trial', n: p.trial, tone: 'c3' },
  { name: 'Trial ended, not paying', n: p.ended, tone: 'c2' }, { name: 'No trial started', n: p.none, tone: 'c0' },
];
const planCard = (plans) => card('Membership mix', plans ? splitBar(planParts(plans)) : ui.failed, { note: 'Every member, by the access they have today.' });

// What needs a person. Each line links to where to deal with it.
function attentionList({ attention: a, members, plans, jobs, stripeStuck }) {
  const items = [
    [a?.alerts, 'bad', (n) => `${plural(n, 'app alert')} open`, '/admin/health'],
    [jobs?.dead, 'bad', (n) => `${plural(n, 'background job')} failed in the last day`, '/admin/health'],
    [stripeStuck, 'bad', (n) => `${plural(n, 'Stripe event')} not processed`, '/admin/membership'],
    [a?.admin_failures, 'warn', (n) => `${plural(n, 'wrong admin password', 'wrong admin passwords')} this week`, '/admin/security'],
    [a?.support, 'warn', (n) => `${plural(n, 'support message')} this week`, '/admin/feedback?type=support'],
    [a?.connections, 'warn', (n) => `${plural(n, 'bank connection')} ${n === 1 ? 'needs' : 'need'} attention`, '/admin/health'],
    [members?.locked, 'warn', (n) => `${plural(n, 'member')} locked out`, '/admin/members?show=locked'],
    [plans?.ending_soon, 'info', (n) => `${plural(n, 'free trial')} ${n === 1 ? 'ends' : 'end'} within 3 days`, '/admin/membership'],
    [a?.waiting, 'info', (n) => `${plural(n, 'person', 'people')} waiting for an invite`, '/admin/waitlist?status=pending'],
  ];
  const word = { bad: 'Fix', warn: 'Check', info: 'Note' };
  const tone = { bad: 'danger', warn: 'warn', info: 'plain' };
  const unknown = [a, members, plans, jobs, stripeStuck].some((v) => v == null);
  const lines = items.filter(([n]) => n > 0).map(([n, level, text, href]) =>
    `<li><a href="${href}">${badge(word[level], tone[level])}<span>${esc(text(n))}</span></a></li>`);
  return `${lines.length ? `<ul class="todo">${lines.join('')}</ul>` : unknown ? '' : '<p class="empty">Nothing needs you right now.</p>'}
    ${unknown ? '<p class="empty">Some checks could not load, so this list may be missing something.</p>' : ''}`;
}

function overview(m, { days }) {
  const u = m.members;
  const j = m.journey;
  const change = u ? u.recent - u.previous : 0;
  return tiles(
    tile('Members', u && u.total, { note: u ? `${num(u.recent)} joined in ${days} days` : '', href: '/admin/members' }),
    tile('New members', u && u.recent, {
      note: change === 0 ? 'Same as the period before' : `${num(Math.abs(change))} ${change > 0 ? 'more' : 'fewer'} than before`,
      tone: change > 0 ? 'up' : change < 0 ? 'down' : '',
    }),
    tile('Signed in this week', u && u.signed_in_7d, { note: u ? `${share(u.signed_in_7d, u.total)}% of members` : '' }),
    tile('On a free trial', m.plans && m.plans.trial, { note: m.plans ? `${num(m.plans.ending_soon)} ending within 3 days` : '', href: '/admin/members?show=trial' }),
    tile('Paid members', m.plans && m.plans.paid, { note: m.plans && u ? `${share(m.plans.paid, u.total)}% of members` : '', href: '/admin/members?show=paid' }),
  ) + grid(
    card('Needs attention', attentionList(m)),
    planCard(m.plans),
    card('New members per day', dayChart(m.signUps, one('New members'), 'New members per day')),
    card('Sign-ins per day', dayChart(m.signIns, SIGN_IN_SERIES, 'Sign-ins per day')),
    card('How far members get', j ? barList([
      { label: 'Signed up', n: j.signed_up }, { label: 'Confirmed their email', n: j.verified },
      { label: 'Finished setup', n: j.onboarded }, { label: 'Added an account or asset', n: j.added_money },
      { label: 'Used Ask HelloMaal', n: j.asked }, { label: 'Pays for membership', n: j.paid },
    ], { whole: j.signed_up }) : ui.failed, { note: 'All members so far, as a share of everyone who signed up.', wide: true }),
  );
}

const MEMBER_TABS = [['all', 'All'], ['trial', 'On trial'], ['paid', 'Paid'], ['ended', 'Trial ended'], ['unfinished', 'Setup not finished'], ['locked', 'Locked']];
function members(rows, { show, limit }) {
  const plan = (u) => {
    if (isPaidPlan(u.plan)) return badge(u.plan === 'member' ? 'Member' : `Legacy ${u.plan}`, 'ok');
    if (!u.trial_ends_at) return badge('No trial');
    const t = trialStatus({ started_at: u.trial_started_at, ends_at: u.trial_ends_at });
    return t.active ? badge(`Trial, ${plural(t.daysLeft, 'day')} left`) : badge('Trial ended', 'warn');
  };
  const access = (u) => {
    if (u.locked_until && new Date(u.locked_until) > new Date()) return badge('Locked', 'danger');
    if (u.failed_attempts > 0) return badge(plural(u.failed_attempts, 'failed try', 'failed tries'), 'warn');
    return u.two_factor_enabled ? badge('Two-step on', 'ok') : small('Two-step off');
  };
  return `${tabs('/admin/members', 'show', MEMBER_TABS, show)}
  <div class="bar"><label class="search"><span class="sr">Search members by name or email</span><input type="search" id="member-search" placeholder="Search name or email" autocomplete="off"></label>
  <span class="muted" id="member-count" role="status">${num(rows.length)} shown</span>${rows.length === limit ? small(`Only the newest ${num(limit)} are listed.`) : ''}</div>
  ${tableCard(['Member', 'Signs in with', 'Email', 'Setup', 'Membership', 'Joined', 'Last sign-in', 'Account'], rows.map((u) => [
    `<strong>${esc(u.name) || '—'}</strong><br>${small(esc(u.email))}`,
    u.provider === 'google' ? 'Google' : 'Email',
    u.email_verified ? badge('Confirmed', 'ok') : badge('Not confirmed', 'warn'),
    u.completed_onboarding ? badge('Finished', 'ok') : badge('Not finished', 'warn'),
    plan(u), small(date(u.created_at)), small(ago(u.last_login_at)), access(u),
  ]), { id: 'members', empty: 'No members match this filter.' })}`;
}

const STRIPE_MODE = {
  live: [badge('Live', 'ok'), 'Stripe is taking real payments.'],
  test: [badge('Test mode', 'warn'), 'Stripe is still in test mode, so payments are practice only.'],
  off: [badge('Off', 'danger'), 'Stripe is not connected.'],
};
function membership(m, { days, stripeMode }) {
  const p = m.plans;
  const week = m.firstWeek;
  const finished = p ? p.converted + p.ended : 0;
  const [modeBadge, modeText] = STRIPE_MODE[stripeMode];
  return `<p class="banner">${modeBadge}<span>${modeText}</span></p>` + tiles(
    tile('Paid members', p && p.paid),
    tile('On a free trial', p && p.trial),
    tile('Trials ending in 3 days', p && p.ending_soon),
    tile('Trial to paid', p && (finished ? `${share(p.converted, finished)}%` : 'None yet'), { note: p ? `${num(p.converted)} of ${num(finished)} finished trials` : '' }),
    tile('Set up in first week', week && (week.trials ? `${share(week.set_up, week.trials)}%` : 'None yet'), { note: week ? `${num(week.set_up)} of ${num(week.trials)} trials added an account and a budget` : '' }),
    tile('Referrals', m.referrals && m.referrals.total, { note: m.referrals ? `${num(m.referrals.paid)} became paid` : '' }),
  ) + grid(
    planCard(p),
    card('Trials ending in the next 14 days', dayChart(m.ending, one('Trials ending'), 'Trials ending per day')),
    card('Trials started per day', dayChart(m.trials, one('Trials started'), 'Trials started per day'), { wide: true }),
    card(`Stripe events in the last ${days} days`, `${m.stripeStuck == null ? ui.failed : m.stripeStuck ? `<p class="banner">${badge('Fix', 'danger')}<span>${esc(plural(m.stripeStuck, 'event'))} arrived but ${m.stripeStuck === 1 ? 'was' : 'were'} never processed.</span></p>` : ''}
      ${m.stripeEvents ? tableCard(['Event', 'Count', 'Last received'], m.stripeEvents.map((e) => [esc(e.event_type), num(e.n), small(ago(e.last_at))]), { empty: 'No Stripe events in this period.' }) : ui.failed}`, { wide: true }),
  );
}

const USAGE_NAMES = { advisor_messages: 'Ask HelloMaal messages', research_runs: 'Research reports', ai_files: 'Files read by AI' };
function ai(m, { days, heavyUse }) {
  const rated = m.ratings ? m.ratings.up + m.ratings.down : 0;
  const used = total(m.messages);
  return tiles(
    tile('Questions asked', used, { note: `Last ${days} days` }),
    tile('Members asking', m.people, { note: used && m.people ? `${num(Math.round(used / m.people))} questions each on average` : '' }),
    tile('Helpful answers', m.ratings && (rated ? `${share(m.ratings.up, rated)}%` : 'No ratings'), { note: m.ratings ? `${num(m.ratings.up)} up, ${num(m.ratings.down)} down` : '' }),
    tile('Heavy users', m.heavyUsers, { note: `${num(heavyUse)} or more questions this month` }),
  ) + grid(
    card('Questions per day', dayChart(m.messages, one('Questions'), 'Questions per day'), { wide: true, note: 'Chats a member has deleted are not counted.' }),
    card('AI use this month', m.usage ? tableCard(['Feature', 'Times used', 'Members'], m.usage.map((r) => [esc(USAGE_NAMES[r.feature] || r.feature), num(r.used), num(r.people)]), { empty: 'No AI use yet this month.' }) : ui.failed, { wide: true }),
  ) + '<p class="note foot">What members ask, and what they are told, is never shown here.</p>';
}

const titleCase = (key) => { const s = String(key).replace(/[-_]+/g, ' ').trim(); return s.charAt(0).toUpperCase() + s.slice(1, 60); };
/** Every option a question offers, most picked first, so an unpicked one shows as 0. */
const answers = (options, rows) => rows && options
  .map(({ id, label }) => ({ label, n: (rows.find((r) => r.id === id) || { n: 0 }).n })).sort((a, b) => b.n - a.n);
function features(m) {
  const adoption = [...m.adoption].sort((a, b) => (b.n || 0) - (a.n || 0));
  return grid(
    card('What members use', barList(adoption, { whole: m.total }), { wide: true, note: 'Members with at least one item in each feature, as a share of all members.' }),
    card('Where new members want to start', barList(answers(GOALS, m.goals)), { note: 'From the welcome questions. A member can pick more than one.' }),
    card('How they heard about HelloMaal', barList(answers(HEARD_FROM, m.heardFrom)), { note: 'From the welcome questions. One answer each, and it can be skipped.' }),
    card('Asked to hear about', barList(m.interest && m.interest.map((r) => ({ label: titleCase(r.key), n: r.n }))), { wide: true, note: 'Members who tapped to be told when a coming-soon feature opens.' }),
  );
}

const FEEDBACK_TABS = [['all', 'All'], ['support', 'Support'], ['feedback', 'Feedback']];
function feedback(rows, { type }) {
  const list = rows && rows.map((f) => ({ ...f, support: String(f.page || '').startsWith('support:') }));
  return tabs('/admin/feedback', 'type', FEEDBACK_TABS, type) + (list ? tableCard(['Type', 'From', 'Message', 'Page', 'When'], list.map((f) => [
    f.support ? badge('Support', 'warn') : badge('Feedback'),
    small(esc(f.email) || 'Not signed in'), `<span class="message">${esc(f.message)}</span>`,
    small(esc(String(f.page || '').replace(/^support:/, '')) || '—'), small(ago(f.created_at)),
  ]), { empty: 'No messages here yet.' }) : ui.failed);
}

// [name, status key, what it does]
const SERVICES = [
  ['Stripe', 'stripe', 'Payments'], ['Stripe webhook', 'stripeWebhook', 'Payment updates'], ['Email', 'email', 'Codes, alerts and reports'],
  ['Azure AI', 'azure', 'Ask HelloMaal'], ['Bank feed A', 'bankfeedA', 'Open banking'], ['SnapTrade', 'shareAccounts', 'Share trading accounts'],
  ['File storage', 'objectStorage', 'Vault files'], ['Vault encryption', 'vaultEncryption', 'Vault files'],
  ['Isaacus', 'isaacus', 'Legal search'], ['Exa', 'exa', 'Web research'], ['Financial Datasets', 'financialdatasets', 'Market data'],
  ['Twelve Data', 'twelvedata', 'Share prices'],
];
const megabytes = (bytes) => (bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`);
function health(m, { services, uptimeSeconds, memoryBytes, commit }) {
  const jobs = m.jobs;
  const b = m.backup;
  const alertTone = { critical: 'danger', warning: 'warn', info: 'plain' };
  const up = uptimeSeconds >= 86400 ? plural(Math.floor(uptimeSeconds / 86400), 'day') : uptimeSeconds >= 3600 ? plural(Math.floor(uptimeSeconds / 3600), 'hour') : plural(Math.floor(uptimeSeconds / 60), 'minute');
  const backupWord = { succeeded: 'Passed', failed: 'Failed', running: 'Running', not_configured: 'Not set up' };
  return tiles(
    tile('Open alerts', m.alerts && m.alerts.length, { note: m.alerts && !m.alerts.length ? 'All clear' : '', tone: m.alerts && m.alerts.length ? 'down' : 'up' }),
    tile('Running for', up, { note: commit ? `Version ${commit}` : 'Since the last release or restart' }),
    tile('Memory in use', megabytes(memoryBytes)),
    tile('Database size', m.database == null ? null : megabytes(m.database)),
    tile('Last backup check', b && (b.status ? backupWord[b.status] || b.status : 'Never run'), { note: b && b.started_at ? ago(b.started_at) : '', tone: b && b.status === 'failed' ? 'down' : '' }),
  ) + grid(
    card('Open alerts', m.alerts ? tableCard(['Level', 'What happened', 'First seen', 'Last seen'], m.alerts.map((a) => [
      badge(titleCase(a.severity), alertTone[a.severity]), `${esc(a.summary)}<br>${small(esc(a.category))}`, small(ago(a.first_seen_at)), small(ago(a.last_seen_at)),
    ]), { empty: 'No open alerts.' }) : ui.failed, { wide: true }),
    card('Background jobs', (jobs ? barList([
      { label: 'Waiting', n: jobs.queued }, { label: 'Running now', n: jobs.running },
      { label: 'Finished in the last day', n: jobs.succeeded }, { label: 'Failed in the last day', n: jobs.dead },
    ], { unit: 'jobs' }) : ui.failed) + (!m.failedJobs || m.failedJobs.length ? `<h3>Failed in the last 30 days</h3>${!m.failedJobs ? ui.failed : tableCard(['Job', 'Times', 'Last'], m.failedJobs.map((j) => [esc(j.job_type), num(j.n), small(ago(j.last_at))]))}` : '')),
    card('Bank connections', m.connections ? tableCard(['Provider', 'Connected', 'Healthy', 'Need attention'], m.connections.map((c) => [
      esc(titleCase(c.provider)), num(c.total), num(c.healthy), c.attention ? badge(num(c.attention), 'warn') : '0',
    ]), { empty: 'No bank connections yet.' }) : ui.failed),
    card('Services', `<ul class="services">${SERVICES.map(([name, key, what]) => `<li><span>${esc(name)}<small>${esc(what)}</small></span>${services[key] ? badge('Set up', 'ok') : badge('Not set up')}</li>`).join('')}</ul>`, { wide: true, note: 'Whether each service has its keys. This does not test that the service is up.' }),
  );
}

const MEMBER_EVENTS = {
  sign_in: 'Signed in', sign_in_failed: 'Failed sign-in', sign_out: 'Signed out', password_reset: 'Reset password', password_changed: 'Changed password',
  password_change_failed: 'Failed password change', two_factor_enabled: 'Turned two-step on', two_factor_disabled: 'Turned two-step off',
  two_factor_change_failed: 'Failed two-step change', data_export: 'Exported their data', data_reset: 'Reset their data',
  bank_connection_added: 'Connected a bank', bank_connection_removed: 'Removed a bank',
  share_account_added: 'Connected a share account', share_account_removed: 'Removed their share accounts',
};
const ACTIVITY = {
  admin_sign_in: 'Signed in', admin_sign_in_failed: 'Wrong password', admin_sign_out: 'Signed out',
  admin_members_viewed: 'Opened the member list', admin_feedback_viewed: 'Opened feedback', admin_security_viewed: 'Opened security', admin_waitlist_viewed: 'Opened the waitlist',
  admin_waitlist_exported: 'Exported the waitlist', admin_waitlist_invited: 'Sent waitlist invites',
  admin_waitlist_email_tested: 'Sent themselves a test waitlist email', admin_waitlist_emailed: 'Emailed the waitlist',
};
function security(m, activity, { days }) {
  const a = m.accounts;
  return tiles(
    tile('Sign-ins', total(m.signIns, 'ok'), { note: `Last ${days} days` }),
    tile('Failed sign-ins', total(m.signIns, 'failed'), { note: `Last ${days} days` }),
    tile('Locked out now', a && a.locked, { href: '/admin/members?show=locked' }),
    tile('Two-step sign-in', a && `${share(a.two_factor, a.total)}%`, { note: a ? `${num(a.two_factor)} of ${plural(a.total, 'member')}` : '' }),
    tile('Use Google', a && `${share(a.google, a.total)}%`, { note: a ? `${num(a.google)} of ${plural(a.total, 'member')}` : '' }),
  ) + grid(
    card('Sign-ins per day', dayChart(m.signIns, SIGN_IN_SERIES, 'Sign-ins per day'), { wide: true }),
    card('What members did', barList(m.events && m.events.map((e) => ({ label: MEMBER_EVENTS[e.event_type] || titleCase(e.event_type), n: e.n })), { unit: 'events' }), { wide: true, note: `Security events in the last ${days} days, counted for everyone together.` }),
    card('Admin activity', activity ? tableCard(['Result', 'Action', 'Who', 'Device', 'When'], activity.map((e) => [
      e.outcome === 'failure' ? badge('Failed', 'danger') : badge('OK', 'ok'), esc(ACTIVITY[e.event_type] || e.event_type), esc(e.actor) || '—',
      small(esc([e.device, e.network].filter(Boolean).join(' · ')) || '—'), small(ago(e.created_at)),
    ]), { empty: 'No admin activity yet.' }) : ui.failed, { wide: true, note: 'The last 100 things done in this admin area.' }),
  );
}

// ─── Emails to the whole waitlist ───────────────────────────────────────────
const post = (action, inner, attrs = '') => `<form method="POST" action="${action}"${attrs}>${inner}</form>`;

function waitlistEmail(e, { path, testTo, busy }) {
  const { waiting, sent, failed, unsure } = e.counts;
  const base = `${path}/${e.id}`;
  const running = e.run?.running;
  const lines = [
    failed && `${plural(failed, 'address', 'addresses')} refused by the mail provider. Sending again retries each one, up to three tries.`,
    unsure && !running && `${plural(unsure, 'person', 'people')} may or may not have got it, because the mail provider didn’t answer.`,
    e.run?.note,
  ].filter(Boolean).map((t) => `<p class="gap">${esc(t)}</p>`).join('');
  const send = running
    ? `<p class="gap" role="status">Sending: ${num(e.run.sent)} of ${num(e.run.limit)} sent. This page updates itself.</p>${post(`${path}/stop`, '<button class="btn ghost">Stop sending</button>', ' class="send-row"')}`
    : e.blocked ? `<p class="gap">${esc(e.blocked)}</p>`
      : !waiting ? '<p class="gap">Nobody to email right now.</p>'
        : busy ? '<p class="gap">Another email is being sent.</p>'
          : post(`${base}/send`, `<label>How many people to email<input name="count" inputmode="numeric" pattern="[1-9][0-9]*" autocomplete="off" required placeholder="1 to ${waiting}"></label>
      <button class="btn">Send</button>`, ` class="send-row send-email" data-subject="${esc(e.subject)}"`);
  return card(`${e.title}: ${e.subject}`, `${tiles(tile('Still to email', waiting), tile('Sent', sent))}
    <div class="bar"><a class="btn ghost" href="${base}/preview" target="_blank" rel="noopener">Preview</a>
      ${testTo ? post(`${base}/test`, `<button class="btn ghost">Send a test to ${esc(testTo)}</button>`) : ''}</div>
    ${lines}${send}`, { wide: true, note: e.who });
}

function waitlistEmails(list, { flash, path, testTo, busy }) {
  return `${flash ? `<div class="flash" role="status">${esc(flash)}</div>` : ''}
  <p class="note">People who joined first are emailed first. If the mail plan has a daily limit, sign-in codes share it, so leave room for them.</p>
  <div class="cards">${list.map((e) => waitlistEmail(e, { path, testTo, busy })).join('')}</div>`;
}

module.exports = { waitlistEmails, overview, members, membership, ai, features, feedback, health, security, MEMBER_TABS, FEEDBACK_TABS };
