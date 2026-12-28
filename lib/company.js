'use strict';
// The registered company, in one place. Where the server and emails name the
// company in full, they use these. The React app (client/src/lib/company.ts), the
// EJS footer (views/partials/hm-footer.ejs) and the help centre
// (help-site/build.js) keep a copy: test/seo.test.js fails if a copy differs.

const NAME = 'HelloMaal Pty Ltd';
const ACN = '704 715 597';
const ABN = '84 704 715 597';

module.exports = {
  NAME, ACN, ABN,
  NUMBERS: `ACN ${ACN}, ABN ${ABN}`,
  LINE: `${NAME} · ACN ${ACN} · ABN ${ABN}`,
};
