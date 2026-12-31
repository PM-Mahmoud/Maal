'use strict';
// DigitalOcean's Cloudflare swaps email addresses in our pages for
// "[email protected]" plus a script our Content Security Policy blocks, and it
// can't be turned off without a custom domain on the app. Cloudflare leaves
// alone anything between these comments:
// https://developers.cloudflare.com/waf/tools/scrape-shield/email-address-obfuscation/
const OFF = '<!--email_off-->';
const ON = '<!--/email_off-->';

function keepEmailsReadable(html) {
  const text = String(html);
  const open = /<body\b[^>]*>/i.exec(text);
  const close = Math.max(text.lastIndexOf('</body>'), text.lastIndexOf('</BODY>'));
  if (!open || close < open.index) return text;
  const start = open.index + open[0].length;
  return text.slice(0, start) + OFF + text.slice(start, close) + ON + text.slice(close);
}

// Every page sent with res.render. A caller that passes its own callback gets
// the plain HTML, as before.
function keepEmailsInViews(req, res, next) {
  const render = res.render.bind(res);
  res.render = (view, options, callback) => {
    if (typeof options === 'function' || callback) return render(view, options, callback);
    return render(view, options || {}, (err, html) => (err ? req.next(err) : res.send(keepEmailsReadable(html))));
  };
  next();
}

module.exports = { keepEmailsReadable, keepEmailsInViews };
