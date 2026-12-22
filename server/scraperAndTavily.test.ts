import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyStudyResourceUrl,
  decodeDuckDuckGoUrl,
  extractSyllabusHeuristic,
  extractTopicKeywords,
  parseJinaMarkdown,
  parseSyllabusHtml,
  searchKeylessWebStudyResources,
  type ScrapedPageResult,
} from './scraperAndTavily';

test('extractTopicKeywords strips conversational filler so image and topic searches work with no URL', () => {
  assert.equal(
    extractTopicKeywords('Explain how Convolutional Neural Networks turn raw RGB pixels into bounding boxes'),
    'Convolutional Neural Networks RGB pixels'
  );
  assert.equal(extractTopicKeywords('How Photosynthesis works'), 'Photosynthesis');
  assert.equal(
    extractTopicKeywords('Walk through CAP Theorem and Raft Leader Election!'),
    'CAP Theorem Raft Leader Election'
  );
  assert.equal(extractTopicKeywords('https://example.com Dijkstra shortest path'), 'Dijkstra shortest path');
});

test('parseJinaMarkdown extracts title, headings, links, and clean text from Crawl4AI-style Markdown', () => {
  const sample = `Title: CS 229 Machine Learning Syllabus
URL Source: https://cs229.stanford.edu/syllabus.html

Markdown Content:
# CS 229 Machine Learning
## Week 1: Supervised Learning & Linear Regression
Read the [Lecture Notes](https://cs229.stanford.edu/notes/main.pdf) before class.
![Banner](https://cs229.stanford.edu/banner.png)
## Week 2: Logistic Regression & Gradient Descent
Midterm exam traps focus on feature scaling and regularization.`;

  const parsed = parseJinaMarkdown(sample, 'https://cs229.stanford.edu/syllabus.html');
  assert.equal(parsed.title, 'CS 229 Machine Learning Syllabus');
  assert.deepEqual(parsed.headings, [
    'CS 229 Machine Learning',
    'Week 1: Supervised Learning & Linear Regression',
    'Week 2: Logistic Regression & Gradient Descent',
  ]);
  assert.equal(parsed.links.length, 1);
  assert.equal(parsed.links[0]?.href, 'https://cs229.stanford.edu/notes/main.pdf');
  assert.ok(!parsed.extractedText.includes('![Banner]'));
  assert.ok(parsed.extractedText.includes('Midterm exam traps'));
});

test('decodeDuckDuckGoUrl unwraps redirect targets and rejects unsafe schemes', () => {
  const unwrapped = decodeDuckDuckGoUrl('/l/?uddg=https%3A%2F%2Freact.dev%2Flearn&rut=abc');
  assert.equal(unwrapped, 'https://react.dev/learn');

  assert.equal(decodeDuckDuckGoUrl('javascript:alert(1)'), null);
  assert.equal(decodeDuckDuckGoUrl('//duckduckgo.com/l/?uddg=ftp%3A%2F%2Fbad.example'), null);
});

test('classifyStudyResourceUrl assigns video, docs, exercise, or article accurately', () => {
  assert.equal(classifyStudyResourceUrl('https://www.youtube.com/watch?v=123'), 'video');
  assert.equal(classifyStudyResourceUrl('https://developer.mozilla.org/en-US/docs/Web'), 'docs');
  assert.equal(classifyStudyResourceUrl('https://github.com/facebook/react'), 'exercise');
  assert.equal(classifyStudyResourceUrl('https://martinfowler.com/articles/microservices.html'), 'article');
});

test('extractSyllabusHeuristic parses course code, topics, deadlines, and traps without an API key', () => {
  const scraped: ScrapedPageResult = {
    url: 'https://ocw.mit.edu/courses/cs-301',
    title: 'CS 301: Distributed Systems & Consensus',
    headings: ['Week 1: Lamport Clocks', 'Week 2: Raft Consensus', 'Exam Schedule'],
    extractedText:
      'Week 1: Lamport Clocks\nWeek 2: Raft Consensus\nImportant warning: Midterm exam traps cover split-brain partitions.\n2026-10-18 Midterm Exam on Consensus',
    links: [],
    engine: 'jina-reader-markdown',
  };

  const result = extractSyllabusHeuristic(scraped);
  assert.equal(result.courseCode, 'CS 301');
  assert.ok(result.topics.includes('Week 1: Lamport Clocks'));
  assert.ok(result.traps.some((t) => t.toLowerCase().includes('midterm')));
  assert.equal(result.deadlines[0]?.dueDate, '2026-10-18');
  assert.equal(result.deadlines[0]?.kind, 'exam');
});

test('syllabus HTML extracts headings and public web links without scripts', () => {
  const html = `<!doctype html><title>Course Outline</title><body>
    <main class="course-content">
      <h2>Week 1: Introduction</h2>
      <p>Our first lecture and laboratory explore data structures, iteration, and introductory examples.</p>
      <a href="handouts/week1">Week 1 handout</a>
      <a href="mailto:teacher@example.net">Share</a>
      <script>const excluded = 'should not appear';</script>
    </main></body>`;
  const result = parseSyllabusHtml(html, 'https://school.example.net/outline/');
  assert.equal(result.title, 'Course Outline');
  assert.deepEqual(result.headings, ['Week 1: Introduction']);
  assert.deepEqual(result.links, [{ text: 'Week 1 handout', href: 'https://school.example.net/outline/handouts/week1' }]);
  assert.doesNotMatch(result.extractedText, /should not appear/);
});

test('web search extracts title and snippet from DuckDuckGo result cards', async (t) => {
  t.mock.method(globalThis, 'fetch', async (input: URL | string) => {
    if (new URL(input).hostname !== 'html.duckduckgo.com') {
      return new Response(null, { status: 503 });
    }
    return new Response(`<html><body>
      <div class="result"><span>Missing result link</span></div>
      <div class="result">
        <a class="result__a" href="https://school.example.net/outline">Course <b>outline</b></a>
        <p class="result__snippet">An outline for the first semester.</p>
      </div>
    </body></html>`);
  });
  const [result] = await searchKeylessWebStudyResources('course outline');
  assert.equal(result?.title, 'Course outline');
  assert.equal(result?.url, 'https://school.example.net/outline');
  assert.equal(result?.summary, 'An outline for the first semester.');
});
