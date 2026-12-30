'use strict';

// HEL-190: Holdings, Forecast and Goals each offer a way to ask HelloMaal AI
// about what is on the page. These checks keep those entry points from being
// dropped in a later redesign. Each must open the advisor popup with a
// page-specific question.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const MAAL = path.resolve(__dirname, '..', 'client', 'src', 'components', 'maal');
const read = (rel) => fs.readFileSync(path.join(MAAL, rel), 'utf8');

test('Holdings menu has Ask about this with a holdings question', () => {
  const src = read('invest/HoldingsPage.tsx');
  assert.match(src, /import \{ AskItem \} from "@\/components\/maal\/home\/HomeCard"/);
  assert.match(src, /<AskItem className="iv-menu-item"\s+question="[^"]*holdings[^"]*"/);
});

test('Goals header asks HelloMaal AI about the goals', () => {
  const src = read('goals/GoalsPage.tsx');
  assert.match(src, /openAdvisorPopup\(\{ question: "[^"]*goals[^"]*" \}\)/);
  assert.match(src, />Ask about my goals</);
});

test('Forecast summary and comparison ask HelloMaal AI about the forecast', () => {
  const src = read('forecast/Sections.tsx');
  assert.match(src, /openAdvisorPopup\(\{ question: `Explain my forecast/);
  assert.match(src, /const question = `Compare my forecast scenarios/);
  assert.match(src, /<AskMenu about="your scenarios" question=\{question\} \/>/);
});
