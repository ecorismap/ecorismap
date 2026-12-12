#!/usr/bin/env node
/**
 * gitのフック置き場をリポジトリ内の .githooks に向ける（yarn install の postinstall から呼ぶ）。
 * gitリポジトリでない場所（配布物の展開先など）では何もしない。
 */
const { execSync } = require('child_process');
const path = require('path');

const root = path.join(__dirname, '..');
try {
  execSync('git rev-parse --is-inside-work-tree', { cwd: root, stdio: 'ignore' });
  execSync('git config core.hooksPath .githooks', { cwd: root, stdio: 'ignore' });
} catch {
  // gitが無い・リポジトリでない場合は設定しない
}
