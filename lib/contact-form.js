'use strict';
// The public contact form: what we keep from a submission and what we ask the
// visitor to fix. Lengths are capped so one submission can't store or email a
// huge message.
const { normaliseEmail } = require('./waitlist-gate');

const clip = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

/** { name, email, message, error }: error is null when the message can be sent. */
function readContactForm(body) {
  const b = body || {};
  const form = { name: clip(b.name, 100), email: clip(b.email, 254), message: clip(b.message, 5000), error: null };
  if (!form.name) form.error = 'Enter your name.';
  else if (!normaliseEmail(form.email)) form.error = 'Enter a valid email address, so we can reply.';
  else if (!form.message) form.error = 'Write a message before you send it.';
  return form;
}

module.exports = { readContactForm };
