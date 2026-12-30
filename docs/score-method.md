# How the HelloMaal Score is worked out

One formula, `lib/score-formula.js`, sits behind the score in the app, AI chat,
weekly email and the free score at `/score`. `lib/score-inputs.js` turns a
member's records into the facts it reads. Method version: `maal-health-rules-v3`
(23 December 2026; v2 left HECS-HELP repayments out).

The parts rest on published research. The combined score has **not** been tested
against how members rate their own finances, so never call it "validated" in
public copy. The points marked "our judgement" are ours to change after testing.

## The five parts

| Part | Weight | How it's scored | Basis |
| --- | --- | --- | --- |
| Cash buffer (liquidity) | 30 | Two thirds: months of expenses covered (half a month 30, one month 45, three 80, six 100). Shares count at half value, up to three months. One third: spending as a share of money coming in (80% or less 100, 100% 50, 125% 0), only with about three months of transactions and visible pay. | RBA 2022, Melbourne Institute and CommBank, Vanguard. The points are our judgement. |
| Debts vs income (debt-to-income) | 20 | Half: debts other than the home loan and HECS-HELP against income, with card balances carried month to month counted 1.6 times. Half: all repayments, home loan and compulsory HECS-HELP repayments included, against household income (20% scores 80, 30% scores 60, 50% scores 0). | RBA 2018 for the 30% line, Melbourne Institute 2020 for cards. |
| Super on track (super adequacy) | 20 | Super projected to 67 in today's dollars against ASFA's comfortable lump sum. From 67, the balance against what should be left at that age, drawing down to 92. | ASFA |
| Net worth for your age (wealth accumulation) | 15 | Half: net worth against the ABS median for the member's age (median 65, 2.4 times the median 100). Half: change in net worth over a year against income, while working and under 67. | ABS for the median. The points are our judgement. |
| Safety net (risk protection) | 15 | Income protection 45, life or TPD cover 25, signed will 15, enduring power of attorney 15. Checks that don't apply are left out. | Included in tested measures. The points are our judgement, and this part has the weakest evidence. |

## Rules on top

1. **No data, no points.** A part that can't be measured is `null` and its weight
   is shared among the others. A score needs liquidity, debt and one other part.
   "No debt" counts only when the member says so or has added accounts. Net worth
   waits for a super balance, because a missing fund would read as $0.
2. **A safety limit.** With under half a month of expenses within reach the score
   can't pass 64 (the top of Steady).
3. **Outcomes only.** Marking a step done, finishing set-up or using a HelloMaal
   product adds nothing by itself. Income fund money counts like any investment.
4. **A home loan counts once**, whether it is on the property or added as a debt.
   It comes off net worth and is judged on repayments, not size. If the home's
   value isn't known, wealth accumulation is left out until it is, because
   counting the loan alone would show a false loss. Unknown cash leaves it out too.
5. **A HECS-HELP balance comes off net worth, never into debt against income.**
   The year's compulsory repayment does count with the other repayments, because
   it cuts take-home pay. It is worked out from income after the
   standard deduction (as tax on Home is) and the ATO thresholds in
   `lib/au-constants.js`, is nothing below the threshold and never more than the
   balance. Repayments follow income, so losing a job stops them. A loan marked as
   the partner's is worked out from the partner's income.
6. **A will counts once it is signed.**
7. **History is never mixed.** Each daily snapshot stores the method with its
   parts, and the chart shows one method only. For 60 days the page says what the
   last score under the earlier method was.

## Typed amounts

The Financial profile (in Financial health) asks for rough totals: cash, what a
home is worth, the home loan, and what is owed on cards and loans. Each one is
used only while no account records the same thing. An account balance always
wins, and a typed $0 is an answer. Repayments on typed amounts aren't known, so
the formula estimates them. A figure applied from a Vault document replaces the
typed one. A card account alone doesn't stand in for a car loan, and an investment
property doesn't stand in for the home, so those are added to what was typed.

## Where monthly expenses come from

In order: about three months of transactions, what the member typed in, their
overall budget, then at least four weeks of transactions. Category budgets alone
don't count, because they aren't the total. Transactions count only when spending
shows in three of every four weeks and comes to at least a fifth of income
(never under $800 or over $3,000 a month), and they don't replace a typed figure they fall well short of (under 60%).
They are averaged up to where
the records stop, not to today. Accounts with "Include in spending" off don't count. A few old rows must never make expenses look tiny and lift the score.

Someone with no income of their own is judged on a partner's income and rent.

## Points on each step

"Up to +N" reworks the whole score with that step's target met and nothing else
changed, the two-week limit included. A done step comes back when what it asks for
changes, such as the next savings milestone, or when it closed itself and the
problem is back. A step that stops applying closes
without counting as done.

## Assumptions when a detail is missing

These fill in terms, never balances: home loan at 6% over 25 years; other debt
repayments at 24% of the balance a year; employer super at the current SG rate
(none for self-employed people unless they add a rate). Super uses ASFA's 5.75%
return and 2.75% wage growth, 15% contributions tax, $600 a year in fees and the
concessional cap. The cap, SG rate and ASFA sums come from `lib/au-constants.js`.

## Sources

- Melbourne Institute and CommBank, [observed financial wellbeing scale](https://melbourneinstitute.unimelb.edu.au/__data/assets/pdf_file/0007/4752727/CBA_MI_Tech_Report_No_3.pdf) (0.46 rank correlation with self-rated wellbeing; the 80% spending line)
- Melbourne Institute, [working paper 26/20](https://melbourneinstitute.unimelb.edu.au/__data/assets/pdf_file/0006/3547050/wp2020n26.pdf) (savings habits matter most; carried cards 10.6 points against 6.5 for other loans, hence 1.6)
- Reserve Bank, [liquidity buffers and stress, 2022](https://www.rba.gov.au/publications/bulletin/2022/jun/household-liquidity-buffers-and-financial-stress.html) and [mortgage stress, 2018](https://www.rba.gov.au/publications/fsr/2018/oct/box-c.html)
- Vanguard, [emergency savings and wellbeing](https://workplace.vanguard.com/insights-and-research/perspective/the-impact-of-emergency-savings-on-financial-well-being.html)
- ASFA, [super balances by age, 2023](https://www.superannuation.asn.au/wp-content/uploads/2024/01/2311_ASFA_Research_Note.pdf)
- ABS, [Household Income and Wealth 2019–20](https://www.abs.gov.au/statistics/economy/finance/household-income-and-wealth-australia/2019-20), Tables 9.2 and 10.2, less mean home contents, raised by CPI to September 2026

The savings points are our own. The US FinHealth Score needs a licence for use in
software, so do not copy its questions or points.

## Upkeep

- **Each July:** `lib/au-constants.js` review covers ASFA, SG and the cap. Update
  `DEFAULTS` in the formula too; `test/score-formula.test.js` fails until they match.
- **Mid-2027:** the ABS expects 2025–26 results. Update `ABS_MEDIAN` and
  `CPI_UPLIFT`. Its 2023–24 survey won't be released.
- **Once bank feeds are connected:** add missed payments and days with under a
  week of expenses to Cash buffer.
- **Changing any point or weight:** raise `METHODOLOGY`, so old snapshots leave
  the chart, and update this file, the help article and "How your score works".
