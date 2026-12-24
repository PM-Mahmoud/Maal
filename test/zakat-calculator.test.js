'use strict';
// Deterministic tests for shared/zakat.mjs (the Services → Zakat calculator).
// Figures come from the signed-off Figma frames and the reference calculator
// capture (9 Dec 2026): sample prices are inputs, never "current" prices.

const assert = require('assert');

(async () => {
  const z = await import('../shared/zakat.mjs');
  let passed = 0;
  const t = (name, fn) => { fn(); passed++; };

  // The main "Filled from accounts · Above nisab" frame.
  const filled = {
    zakatDate: '2026-12-10',
    cash: { items: [{ key: 'a', label: 'CommBank Everyday', amount: 4200 }, { key: 'b', label: 'ING Savings Maximiser', amount: 18700 }], extra: 500 },
    gold: { by: 'weight', grams: 50, karat: 22 },
    silver: { by: 'weight', grams: null, purity: 925 },
    shares: { items: [{ key: 's', label: 'Shares and ETFs', amount: 40000 }], holding: 'investor', proxy: 'estimate' },
    super: { items: [{ key: 'p', label: 'Super', amount: 60000 }], method: 'leave_out' },
    owed: 2000,
    debts: { items: [{ key: 'cc', label: 'Credit card', amount: 1200 }, { key: 'car', label: 'Car loan', amount: 1800 }] },
    nisabMetal: 'silver', yearBasis: 'lunar', goldPrice: 185.05, silverPrice: 2.246,
  };

  t('filled frame: A$40,881.46 × 2.5% = A$1,022.04 above the silver nisab', () => {
    const r = z.calculateZakat(filled);
    const line = (k) => r.lines.find((l) => l.key === k);
    assert.strictEqual(line('cash').cents, 2340000);
    assert.strictEqual(line('gold').cents, 848146); // 45.833 g × 185.05
    assert.strictEqual(Math.round(line('gold').pureGrams * 100) / 100, 45.83);
    assert.strictEqual(line('shares').cents, 1000000); // 40,000 × 25%
    assert.strictEqual(line('super').cents, 0);
    assert.strictEqual(r.debtsCents, 300000);
    assert.strictEqual(r.zakatableCents, 4088146);
    assert.strictEqual(r.nisabCents, 133637); // 595 g × 2.246
    assert.strictEqual(r.status, 'above');
    assert.strictEqual(r.dueCents, 102204);
    assert.strictEqual(z.nisabRatioLabel(r.nisabRatio), '30 times the nisab');
  });

  t('crypto counts at full market value', () => {
    const r = z.calculateZakat({ ...filled, crypto: { items: [{ key: 'btc', label: 'Bitcoin', amount: 5000 }], extra: 250.5 } });
    const c = r.lines.find((l) => l.key === 'crypto');
    assert.strictEqual(c.cents, 525050);
    assert.strictEqual(c.percent, 100);
    assert.strictEqual(r.zakatableCents, 4088146 + 525050);
  });

  t('super: 25% estimate is the default, full counts all, leave out counts none', () => {
    const sup = (method) => z.calculateZakat({ ...filled, super: { items: [{ key: 'p', label: 'Super', amount: 60000 }], method } }).lines.find((l) => l.key === 'super');
    assert.strictEqual(sup(undefined).method, 'estimate');
    assert.strictEqual(sup(undefined).cents, 1500000);
    assert.strictEqual(sup('estimate').percent, 25);
    assert.strictEqual(sup('full').cents, 6000000);
    assert.strictEqual(sup('leave_out').cents, 0);
    assert.strictEqual(z.sanitiseInput({ super: { method: 'nonsense' } }).super.method, 'estimate');
    assert.strictEqual(z.sanitiseInput({ crypto: { items: [{ key: 'x', amount: '1,000' }] } }).crypto.items[0].amount, 1000);
  });

  t('other choices frame: gold by value, trader, super counted, gold nisab, Gregorian', () => {
    const r = z.calculateZakat({
      ...filled,
      gold: { by: 'value', value: 7900 },
      shares: { ...filled.shares, holding: 'trader' },
      super: { ...filled.super, method: 'withdrawable', withdrawable: 52000 },
      nisabMetal: 'gold', yearBasis: 'gregorian',
    });
    assert.strictEqual(r.ownCents, 2340000 + 790000 + 4000000 + 5200000 + 200000);
    assert.strictEqual(r.zakatableCents, 12230000); // A$122,300.00
    assert.strictEqual(r.nisabCents, 1572925); // 85 g × 185.05
    assert.strictEqual(r.ratePercent, 2.577);
    assert.strictEqual(r.dueCents, 315167); // A$3,151.67
    assert.strictEqual(z.nisabRatioLabel(r.nisabRatio), '7.8 times the nisab');
  });

  t('below nisab: A$1,100 under the A$1,336 silver nisab, nothing due', () => {
    const r = z.calculateZakat({ cash: { extra: 1100 }, nisabMetal: 'silver', silverPrice: 2.246, goldPrice: 185.05 });
    assert.strictEqual(r.status, 'below');
    assert.strictEqual(r.rawDueCents, 2750);
    assert.strictEqual(r.dueCents, 0);
    assert.strictEqual(z.nisabRatioLabel(r.nisabRatio), '82% of the nisab');
  });

  t('exactly at the nisab counts as above', () => {
    const r = z.calculateZakat({ cash: { extra: 1336.37 }, silverPrice: 2.246 });
    assert.strictEqual(r.status, 'above');
  });

  t('reference sample: lunar, gold nisab at A$185.05 → A$102,689.21 × 2.5% = A$2,567.23', () => {
    const r = z.calculateZakat({ cash: { extra: 102689.21 }, nisabMetal: 'gold', goldPrice: 185.05 });
    assert.strictEqual(r.nisabCents, 1572925);
    assert.strictEqual(r.dueCents, 256723);
  });

  t('empty, no price and unticked lines', () => {
    assert.strictEqual(z.calculateZakat({}).status, 'empty');
    assert.strictEqual(z.calculateZakat({ cash: { extra: 5000 } }).status, 'needs_price');
    const r = z.calculateZakat({ cash: { items: [{ key: 'a', amount: 9000, included: false }], extra: 100 }, silverPrice: 2 });
    assert.strictEqual(r.lines[0].cents, 10000);
  });

  t('gold by weight without a gold price is flagged, not guessed', () => {
    const r = z.calculateZakat({ gold: { by: 'weight', grams: 10, karat: 24 }, silverPrice: 2.246 });
    assert.ok(r.warnings.includes('needs_gold_price'));
    assert.strictEqual(r.lines.find((l) => l.key === 'gold').cents, null);
  });

  t('silver purity and known shares figure', () => {
    const r = z.calculateZakat({
      silver: { by: 'weight', grams: 100, purity: 925 },
      shares: { items: [{ key: 's', amount: 10000 }], proxy: 'known', knownPercent: 40 },
      silverPrice: 2,
    });
    assert.strictEqual(Math.round(r.lines.find((l) => l.key === 'silver').pureGrams * 10) / 10, 92.5);
    assert.strictEqual(r.lines.find((l) => l.key === 'silver').cents, 18500);
    assert.strictEqual(r.lines.find((l) => l.key === 'shares').cents, 400000);
    const missing = z.calculateZakat({ shares: { items: [{ key: 's', amount: 10000 }], proxy: 'known' }, silverPrice: 2 });
    assert.ok(missing.warnings.includes('needs_shares_percent'));
    assert.strictEqual(missing.lines.find((l) => l.key === 'shares').cents, null);
  });

  t('debts larger than assets floor the zakatable wealth at zero', () => {
    const r = z.calculateZakat({ cash: { extra: 100 }, debts: { extra: 500 }, silverPrice: 2 });
    assert.strictEqual(r.zakatableCents, 0);
    assert.strictEqual(r.status, 'below');
  });

  t('next zakat date and reminder', () => {
    assert.strictEqual(z.nextZakatDate('2026-12-10', 'lunar'), '2027-11-29');
    assert.strictEqual(z.reminderDate('2026-12-10', 'lunar'), '2027-11-22');
    assert.strictEqual(z.nextZakatDate('2028-02-29', 'gregorian'), '2029-02-28');
    assert.strictEqual(z.nextZakatDate('2026-02-30', 'lunar'), null);
  });

  t('sanitiseInput drops junk and negative values', () => {
    const s = z.sanitiseInput({ cash: { extra: -5, items: [{ amount: 'abc', label: 'x'.repeat(200) }] }, gold: { karat: 99 }, nisabMetal: 'platinum', evil: 1 });
    assert.strictEqual(s.cash.extra, null);
    assert.strictEqual(s.cash.items[0].amount, null);
    assert.strictEqual(s.cash.items[0].label.length, 80);
    assert.strictEqual(s.gold.karat, 24);
    assert.strictEqual(s.nisabMetal, 'silver');
    assert.strictEqual(s.evil, undefined);
    assert.strictEqual(z.toNumber('A$1,250.50'), 1250.5);
  });

  t('amounts it cannot read block a result instead of changing', () => {
    assert.strictEqual(z.toNumber('25%'), 25);
    for (const bad of ['-500', '5e3', '1.2.3', 'abc', -1]) {
      assert.strictEqual(z.isInvalidAmount(bad), true, String(bad));
      const r = z.calculateZakat({ cash: { extra: bad }, gold: { by: 'value', value: 90000 }, silverPrice: 2 });
      assert.ok(r.warnings.includes('invalid_amount'), String(bad));
      assert.strictEqual(r.status, 'needs_price');
      assert.strictEqual(r.dueCents, 0);
    }
    for (const ok of ['', null, undefined, ' ', '0', '1,500', '$1,250.50', '.5', 12, '25%', '10 g', '1,500 AUD', 'A$20']) assert.strictEqual(z.isInvalidAmount(ok), false, String(ok));
    // An amount hidden by another choice doesn't block the result.
    const hidden = z.calculateZakat({ cash: { extra: 90000 }, gold: { by: 'value', value: 100, grams: '1.2.3' }, silverPrice: 2 });
    assert.strictEqual(hidden.status, 'above');
  });

  t('a missing price or percentage gives no result, even when the rest is above nisab', () => {
    const base = { cash: { extra: 90000 }, silverPrice: 2, nisabMetal: 'silver' };
    const gold = z.calculateZakat({ ...base, gold: { by: 'weight', grams: 10, karat: 24 } });
    assert.strictEqual(gold.status, 'needs_price');
    assert.strictEqual(gold.dueCents, 0);
    assert.strictEqual(z.calculateZakat({ ...base, shares: { extra: 1000, proxy: 'known' } }).status, 'needs_price');
    // Zero grams needs no price.
    const none = z.calculateZakat({ ...base, gold: { by: 'weight', grams: 0, karat: 24 } });
    assert.deepStrictEqual([none.status, none.warnings], ['above', []]);
  });

  t('filling in from accounts replaces a typed total and never counts it twice', () => {
    const lines = [{ key: 'super:1', label: 'Fund A', sub: '', amount: 30000 }, { key: 'super:2', label: 'Fund B', sub: '', amount: 20000 }];
    const first = z.fillFromAccounts({ items: [], extra: '50000', method: 'full' }, lines);
    assert.strictEqual(first.extra, '');
    assert.strictEqual(first.method, 'full');
    assert.strictEqual(z.calculateZakat({ super: first, silverPrice: 2 }).ownCents, 5000000);
    // Afterwards the box holds what isn't in the accounts, and unticked lines stay unticked.
    const again = z.fillFromAccounts({ ...first, extra: '1000', items: first.items.map((i, n) => ({ ...i, included: n === 0 })) }, lines);
    assert.strictEqual(again.extra, '1000');
    assert.deepStrictEqual(again.items.map((i) => i.included), [true, false]);
    assert.strictEqual(z.fillFromAccounts({ items: [], extra: '2000' }, lines, true).extra, '2000');
    // No accounts of that kind: what was typed stays.
    assert.strictEqual(z.fillFromAccounts({ items: [], extra: '700' }, []).extra, '700');
  });

  t('zakat dates must be real, not in the future and from 2000 on', () => {
    assert.strictEqual(z.zakatDateError('2026-12-24', '2026-12-24'), null);
    assert.strictEqual(z.zakatDateError('2000-01-01', '2026-12-24'), null);
    for (const bad of ['2026-12-25', '1999-12-31', '2026-02-30', '0026-12-01', '', null]) assert.ok(z.zakatDateError(bad, '2026-12-24'), String(bad));
    assert.strictEqual(z.daysUntil('2026-12-31', '2026-12-24'), 7);
    assert.strictEqual(z.daysUntil('2026-12-23', '2026-12-24'), -1);
    // 11pm on 23 Dec in UTC is already 24 Dec in Sydney.
    assert.strictEqual(z.sydneyToday(new Date('2026-12-23T23:00:00Z')), '2026-12-24');
  });

  t('a joint account counts only the member’s share', () => {
    const at = (share) => z.calculateZakat({ cash: { items: [{ key: 'a', amount: 10000 }, { key: 'b', amount: 1250.01, share }] }, silverPrice: 2 });
    assert.strictEqual(at(undefined).ownCents, 1125001);
    assert.strictEqual(at(50).ownCents, 1000000 + 62501); // half a cent rounds up
    assert.strictEqual(at('70%').ownCents, 1000000 + 87501);
    assert.strictEqual(at(0).ownCents, 1000000);
    assert.strictEqual(z.itemCents({ amount: 1250, share: 50 }), 62500);
    // An unticked joint account needs no share.
    assert.strictEqual(z.calculateZakat({ cash: { extra: 10000, items: [{ amount: 5, share: null, included: false }] }, silverPrice: 2 }).status, 'above');
    // Half of a joint debt comes off too.
    assert.strictEqual(z.calculateZakat({ cash: { extra: 10000 }, debts: { items: [{ amount: 1000, share: 50 }] }, silverPrice: 2 }).zakatableCents, 950000);
    // The nisab is checked against the member's own share, not the whole account.
    assert.strictEqual(z.calculateZakat({ cash: { items: [{ amount: 2000, share: 50 }] }, silverPrice: 2 }).status, 'below');
    for (const bad of ['', ' ', '.', null, 'half', 101, '33,5', '-5']) {
      assert.deepStrictEqual([at(bad).status, at(bad).warnings, at(bad).dueCents], ['needs_price', ['needs_share'], 0], String(bad));
      const kept = z.sanitiseInput({ cash: { items: [{ amount: 1, share: bad }] } });
      assert.ok(z.calculateZakat({ ...kept, silverPrice: 2 }).warnings.includes('needs_share'), String(bad));
    }
    const lines = [{ key: 'a', label: 'Joint', sub: '', amount: 10, share: null }, { key: 'b', label: 'Mine', sub: '', amount: 5 }];
    const first = z.fillFromAccounts({ items: [], extra: '' }, lines);
    assert.strictEqual(first.items[0].share, null); // asked, never assumed
    assert.strictEqual(z.needsShare(first), true);
    assert.ok(!('share' in first.items[1]));
    first.items[0].share = '30';
    assert.strictEqual(z.fillFromAccounts(first, lines).items[0].share, '30'); // a refresh keeps it
  });

  console.log(`zakat-calculator: ${passed} tests passed`);
})().catch((e) => { console.error(e); process.exit(1); });
