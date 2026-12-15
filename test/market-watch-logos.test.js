'use strict';
// Fallback company logos for the reporting calendar and watchlist.
const assert = require('assert');
const { siteIcon } = require('../lib/market-watch-sources');

const icon = (d) => `https://www.google.com/s2/favicons?domain=${d}&sz=128`;
assert.equal(siteIcon('https://www.apple.com/'), icon('apple.com'));
assert.equal(siteIcon('http://investor.nvidia.com/home'), icon('investor.nvidia.com'));
assert.equal(siteIcon('www.costco.com'), icon('costco.com'));
assert.equal(siteIcon('https://WWW.Kroger.COM'), icon('kroger.com'));
assert.equal(siteIcon(''), null);
assert.equal(siteIcon(null), null);
assert.equal(siteIcon('not a url'), null);
assert.equal(siteIcon('https://localhost'), null);
assert.equal(siteIcon('javascript:alert(1)'), null);
console.log('market-watch-logos tests passed');
