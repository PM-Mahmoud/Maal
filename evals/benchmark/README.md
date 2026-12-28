# Advisor benchmark

A fixed set of real Australian money questions, used to compare HelloMaal's
advisor with other apps and with itself over time.

- `questions.json`: the questions, with key points an answer must cover, red
  flags that fail it, official sources, and whether the figures change often.
- `RUBRIC.md`: how to score an answer (accuracy, safety and tone, usefulness,
  speed; overall out of 100).
- `scoresheet-template.csv`: one row per question and app, for scoring by hand.
- `answer-hellomaal.js`: asks HelloMaal's advisor every question with no member
  data and records answers and times. Needs AI keys in the environment.
- `score.js`: pre-scores an answers file with a model judge and writes a CSV.
- `lib.js`: pure helpers (loading, scoring maths, CSV), tested in
  `test/advisor-benchmark.test.js`.

## Answers file format

One JSON object per line (JSONL), kept **outside the repo** (for example in the
project's shared files). Never commit answers: they can contain account
details if an app personalises its reply.

```json
{"id":"tax-85k","app":"silvia","answer":"…","firstWordSeconds":2.1,"fullAnswerSeconds":9.4,"askedAt":"2026-12-19","note":""}
```

## Running it

```bash
# HelloMaal, no member data (needs ANTHROPIC_API_KEY etc. in the environment)
node evals/benchmark/answer-hellomaal.js --out ~/benchmark/hellomaal.jsonl

# Pre-score any app's answers with the judge, then check the low ones by hand
node evals/benchmark/score.js --in ~/benchmark/silvia.jsonl --out ~/benchmark/silvia-scores.csv
```

Other apps (Silvia) are asked by hand in their own app, one new chat per
question, and their answers pasted into a JSONL file in the format above.

## Using another app's answers

Benchmark answers from another app are for **comparison only**. Before any
of them is used to train a model, the other company's written permission must
be on file and its location recorded in `docs/harness/DECISIONS.md`.

## Keeping it current

Review `questions.json` every July with `shared/au-constants.json`. Questions
marked `needsCurrentFigures` must be rechecked against their sources before
each run.
