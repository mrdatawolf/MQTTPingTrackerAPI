import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderMarkdown, repoLinks } from '../src/markdown.js';

const links = repoLinks('https://github.com/o/r/blob/master/');

test('headings, paragraphs, bold and code', () => {
  const html = renderMarkdown('## Hi\n\nSome **bold**\nand `a<b>` text.');
  assert.equal(html, '<h2>Hi</h2>\n<p>Some <strong>bold</strong> and <code>a&lt;b&gt;</code> text.</p>');
});

test('nested lists with continuation lines', () => {
  const html = renderMarkdown('- one\n  more\n  - inner\n- two');
  assert.equal(html, '<ul><li>one more<ul><li>inner</li></ul></li><li>two</li></ul>');
});

test('fenced code is escaped and kept as-is', () => {
  assert.equal(renderMarkdown('```\n<x> **y**\n```'), '<pre><code>&lt;x&gt; **y**</code></pre>');
});

test('links: absolute kept, repo-relative sent to GitHub, others become text', () => {
  const html = renderMarkdown('[a](https://x.test) [b](DETAILS.md) [c](../Other) [d](javascript:alert(1))', { resolveLink: links });
  assert.match(html, /<a href="https:\/\/x.test" target="_blank" rel="noopener">a<\/a>/);
  assert.match(html, /<a href="https:\/\/github.com\/o\/r\/blob\/master\/DETAILS.md"[^>]*>b<\/a>/);
  assert.match(html, / c /);
  assert.doesNotMatch(html, /href="javascript/);
});

test('raw HTML in the source is escaped', () => {
  assert.equal(renderMarkdown('<img src=x onerror=alert(1)>'), '<p>&lt;img src=x onerror=alert(1)&gt;</p>');
});

test('renders the real README without leaking markdown syntax', () => {
  const html = renderMarkdown(readFileSync(new URL('../../README.md', import.meta.url), 'utf8'), { resolveLink: links });
  assert.doesNotMatch(html, /\*\*|\]\(|^#/m);
});
