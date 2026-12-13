// Run from exam-monitor on Windows with the local PostgreSQL fixture installed.
// No hosted target. Keep failed trials in the result even if later trials pass.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const dir = path.join('output', 'phase4', 'series-' + new Date().toISOString().replaceAll(':', '-'));
fs.mkdirSync(dir, {recursive:true});
console.log(dir);
let passed = 0;
for (let trial = 1; trial <= 5; trial++) {
  const result = spawnSync(process.execPath, [path.join(__dirname, 'check-classrooms.cjs'),
    '6', '150', '--postgres', '--split'], {encoding:'utf8', windowsHide:true});
  fs.writeFileSync(path.join(dir, trial + '.log'), (result.stdout || '') + (result.stderr || ''));
  if (result.status !== 0 || !/^verified 3000 receipts across 150 rooms,/m.test(result.stdout)) {
    throw Error('Incomplete trial ' + trial + ' in ' + dir);
  }
  const rows = result.stdout.split(/\r?\n/).filter(line => line.startsWith('{"name"')).map(line => JSON.parse(line));
  const get = name => rows.find(row => row.name === name);
  const saves = rows.filter(row => row.name.startsWith('save-'));
  const views = get('final-views');
  const draft = Math.max(...saves.map(row => row.ms[1]));
  const final = get('submit').ms[2];
  const observer = Math.max(views.teacher[1], views.display[1]);
  const resume = get('resume').ms[1];
  const errors = get('transport').connectErrors;
  const ok = saves.length === 6 && saves.every(row => row.split && row.count === 3000)
    && draft < 500 && final < 2000 && observer < 2000 && resume < 10000 && errors === 0;
  if (ok) passed++;
  const line = JSON.stringify({trial, draft, final, observer, resume, errors, ok});
  fs.appendFileSync(path.join(dir,'results.jsonl'), line + '\n');
  console.log(line);
}
if (passed !== 5) process.exitCode = 1;
