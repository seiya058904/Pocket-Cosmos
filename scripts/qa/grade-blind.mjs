import { readFile } from 'node:fs/promises';
import { EXPECTED_ARCHETYPES } from './common.mjs';

const [keyPath, ...reviewPaths] = process.argv.slice(2);
if (!keyPath || !reviewPaths.length) throw new Error('Usage: node scripts/qa/grade-blind.mjs answer-key.json review-a.json review-b.json');
const read = async (path) => JSON.parse(await readFile(path, 'utf8'));
const answers = await read(keyPath);
const labels = [...new Set(answers.map((answer) => answer.archetype))].sort();
if (labels.length !== EXPECTED_ARCHETYPES || answers.length !== labels.length) throw new Error('Expected one answer per archetype');
const reviewers = [];
for (const path of reviewPaths) {
  const guesses = await read(path);
  const matrix = Array.from({ length: labels.length }, () => Array(labels.length).fill(0));
  const misses = [];
  for (const { file, archetype } of answers) {
    const predicted = guesses[file];
    const row = labels.indexOf(archetype);
    const column = labels.indexOf(predicted);
    if (column < 0) throw new Error(`${path} needs a catalogue prediction for ${file}`);
    matrix[row][column]++;
    if (row !== column) misses.push({ file, archetype, predicted });
  }
  reviewers.push({ path, correct: labels.length - misses.length, misses, matrix });
}
const passed = reviewers.length >= 2 && reviewers.every((review) => review.correct >= labels.length - 1);
console.log(JSON.stringify({ labels, reviewers, passed }, null, 2));
if (!passed) process.exitCode = 1;
