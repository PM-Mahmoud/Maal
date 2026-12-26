# Product principles

What HelloMaal is trying to be, and how to choose when an issue doesn't say. Read it before
you design a feature, write copy or triage an issue. It collects decisions already made in
[DECISIONS.md](harness/DECISIONS.md), [VOICE.md](brand/VOICE.md) and [CLAUDE.md](../CLAUDE.md);
if one of those has a newer entry, the newer entry wins and this file needs a fix.
Parts marked *proposed* were written by Claude on 25 Dec 2026 and wait for Mahmoud's review.

## Who it is for

Any Australian who wants context, control and growth for their money. It caters for Muslims
and isn't only for them. Picture someone with a bank or two, a super fund, a HECS debt and
maybe a mortgage, who can't see the whole of it in one place.

## What a member should get

1. One true picture of what they own and owe.
2. A HelloMaal Score they can take apart: every part shows the figures behind it.
3. Answers from their own numbers, in plain words, with the source.

A change that helps none of these three needs a reason in its issue.

## Never traded away

- **Explain, don't advise.** Show and explain. Never say what someone should do with their
  money. The disclaimer stays on every page.
- **A member's data is theirs alone.** See the [threat model](security/threat-model.md).

## Principles

*Proposed:* the order. When two pull against each other, the higher one wins.

1. **A wrong figure is worse than no figure.** Leave out what we don't know and say what is
   missing. Never guess, and never show $0 for "not loaded" or "not told".
2. **The member's word and records come first.** For the member's own situation: what they
   say now, then an account balance, then an amount they typed. For rules and rates: the
   reviewed constants, then the official-page library, then the model. The model never
   supplies a member's figures.
3. **One definition of each number.** Net worth, the score and spending come from one shared
   function each, so every page, email and answer agrees. Extend it; don't write a second.
4. **The member stays in control.** Ask before replacing or deleting what they entered. Bank
   rows can be left out of totals, not deleted. Leaving, cancelling and exporting are easy.
5. **Built to work without interest, quietly.** Recommendations avoid new interest-bearing
   products, existing debts are explained honestly, and public copy doesn't announce it.
6. **Less on the screen.** The first look is short, with the rest behind a tap. Ask a
   question once and reuse the answer everywhere.
7. **Say what's live.** "Coming soon" for what doesn't work, "Beta" for what does and is new.

## Not now

- Moving money. Bank data is read-only.
- A second score of our own beside the HelloMaal Score. Credit score monitoring is separate
  and marked "Coming soon".
- A second bank-feed provider while Fiskil's sandbox work is open.
- Public copy about building our own AI.

## Choosing what to work on

Current priorities are in [PLAN.md](harness/PLAN.md) and come first. *Proposed*, for a choice
PLAN.md doesn't settle: before launch, work that lets a real
person get from the waitlist to a working, paid membership beats a new feature or another
round of polish. After launch, what members do and ask for beats our guesses.

## Definition of good

*Proposed.* A change is good when a member could use it on a phone without help, its figures match every
other page, and the PR shows evidence of both.
