// PDF heading role classifier: common method/result/background terms + back matter guard.
import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyHeading } from '../src/adapters/pdf.js';

test('classifyHeading covers framework/algorithm/data headings as methods', () => {
  for (const title of ['Framework', 'Algorithm', 'Task Formulation', 'Data Collection', 'System Overview', 'Models used in the study', 'Operationalizing and annotating formalism']) {
    assert.equal(classifyHeading(title), 'methods', title);
  }
});

test('classifyHeading covers common evaluation/analysis headings as results', () => {
  for (const title of ['Case Study: Sentiment Analysis', 'Encoder Comparison', 'Paragraph-Level Error Analysis', 'Qualitative analysis of misclassification patterns']) {
    assert.equal(classifyHeading(title), 'results', title);
  }
});

test('classifyHeading treats background as related-work and keeps back matter as other', () => {
  assert.equal(classifyHeading('Background'), 'related-work');
  assert.equal(classifyHeading('2 Background and Related Work'), 'related-work');
  assert.equal(classifyHeading('II. Research Progress in Legal Argument Mining'), 'related-work');
  assert.equal(classifyHeading('References'), 'other');
  assert.equal(classifyHeading('Data and Code Release'), 'other');
  assert.equal(classifyHeading('Acknowledgments'), 'other');
  assert.equal(classifyHeading('Introduction'), 'introduction');
  assert.equal(classifyHeading('Limitations'), 'limitations');
  assert.equal(classifyHeading('Conclusion & Future Work'), 'future-work');
});

test('classifyHeading leaves genuinely mixed headings to the first matching primary role', () => {
  // These are flagged as unresolved disagreements in research/eval (human adjudication needed).
  assert.equal(classifyHeading('Results and Discussion'), 'results');
  assert.equal(classifyHeading('Discussion and Limitations'), 'discussion');
});
