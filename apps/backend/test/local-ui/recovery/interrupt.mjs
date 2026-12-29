import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { session } from './profile.mjs';

const p = JSON.parse(fs.readFileSync(0, 'utf8'));
const point = process.argv[2];
const human = { key: 'local', current: () => true };
if (point === 'before-commit') {
  // Prove SQLite has actually spilled dirty pages before killing this child.
  const exec = DatabaseSync.prototype.exec;
  DatabaseSync.prototype.exec = function (sql) {
    if (sql === 'BEGIN IMMEDIATE') exec.call(this, 'PRAGMA cache_size=1; PRAGMA cache_spill=ON');
    return exec.call(this, sql);
  };
}
function fault(boundary) {
  if (boundary === point) {
    if (point === 'before-commit') {
      const journal = fs.readFileSync(path.join(p.root, 'data', 'database.sqlite-journal'));
      if (journal.subarray(0, 8).toString('hex') !== 'd9d505f920a163d7')
        throw Error('Expected a hot journal');
    }
    fs.writeSync(1, point);
    process.kill(process.pid, 'SIGKILL');
  }
}
if (point === 'busy') {
  try {
    session(p, () => {});
  } catch (error) {
    if (error.errcode !== 5) throw error;
    fs.writeSync(1, point);
  }
} else if (point === 'before-publication' || point === 'published') {
  const { seal } = await import('./snapshot.mjs');
  seal(p, fault);
} else {
  session(p, (app) => app.confirm(human, app.review(human).id), { fault });
}
