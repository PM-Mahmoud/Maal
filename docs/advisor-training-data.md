# Advisor training data

How HelloMaal keeps its own training data for a future fine-tuned model, and
the gates before any of it is used. The plan for the model itself lives in the
fine-tuning plan doc (linked from the PR that added this file).

## What is kept

With `ADVISOR_TRAINING_PAIRS=1`, after each web chat answer is sent,
`services/training-pairs.js` stores one row in `advisor_training_pairs` when
every rule in `lib/training-pairs.js` holds:

- an ordinary chat turn (not research, radar, or a refusal);
- the fact-checker ran and **passed the draft as written** (revised answers
  are never re-checked, so they are left out);
- no code guard replaced the reply (provider privacy, prompt leak);
- no Vault document was in the prompt;
- the member opted in to AI improvement (`training_consents`, scope
  `general`, current policy version) and has no bank data, because bank data
  needs a separate `cdr` grant that nothing can give yet;
- the answer is at least 80 characters.

Each row has the question, up to four earlier turns, and the answer, all
de-identified (emails, phones, addresses, the member's name, dollar amounts,
BSBs and any run of six or more digits), plus which provider wrote the draft
(`drafter`) and which checked it (`checker`). New rows wait for a person to
set `review_status` to `approved`.

## How a member's pairs are removed

- Opting out in Settings › Privacy deletes them at once.
- Reset all data empties the table for the member (it has a `user_id`
  column and is not in the reset KEEP list).
- Deleting the account cascades from `users`.
- The export re-checks consent, so a pair is never exported if the member's
  current grant or the grant at the time it was made is missing.

## Export

```bash
node scripts/export-training-pairs.js --out ~/training/pairs.jsonl --status approved --drafter groq/
```

Chat-format JSONL with no member ids. `--drafter` keeps only pairs written by
providers whose terms allow the planned use.

`--extra ~/path/approved-pairs.jsonl` adds approved pairs that did not come from a
member, such as a benchmark answer. The database cannot hold them, because every
row there belongs to a member and follows that member's consent. Each line is the
same chat format, with `meta.drafter`, `meta.review` set to `approved` and
`meta.approvedBy`; one line without them stops the export. `--drafter` applies to
these pairs too, so add their prefix (for example `silvia`) when you use it. Keep
the file outside the repo: the repo is public.

## Gates before training on any of it

1. **Model provider terms.** Most answers today are drafted by Claude
   (Anthropic). Anthropic's Commercial Terms (section D.4) bar using the
   services to "build a competing product or service, including to train
   competing AI models". OpenAI's terms bar using output "to develop models
   that compete with OpenAI"; Azure OpenAI's own terms need checking for the
   same point. Get a written answer from each provider (or legal advice) on
   whether fine-tuning a small finance-only model on its outputs is allowed,
   and record it in `docs/harness/DECISIONS.md`, before exporting their pairs.
   Anthropic: decided by Mahmoud on 18 Dec 2026 that this is not a competing
   model (DECISIONS.md). Azure OpenAI: still open.
   Open-weight drafters (for example Llama via Groq) have their own licence
   terms, such as Llama's attribution rule.
2. **Other apps' answers.** Answers from another app (for example from the
   benchmark in `evals/benchmark/`) are for comparison only until that
   company's written permission to train on them is on file and recorded in
   `docs/harness/DECISIONS.md`. Silvia: permission held by Mahmoud (18 Dec 2026).
3. **Privacy policy.** The opt-in wording (policy version in
   `lib/training-consent.js`) must cover model training by HelloMaal.
4. **Human review.** A person approves pairs before export.
