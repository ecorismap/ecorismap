#!/usr/bin/env node
/**
 * PostToolUse(Edit|Write|MultiEdit) フック。
 * 編集した src/ 配下の .ts/.tsx だけを ESLint にかける。自動で直せるものは直し、
 * 残ったエラーだけを additionalContext で Claude に返す（次の手で直させるため）。
 *
 * 型情報を使うルールは無いので parserOptions.project を外して実行する
 * （付けたままだと1ファイル4秒強、外すと約1秒）。型エラーはプリコミットの tsc が見る。
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

function findRoot(file) {
  let dir = path.dirname(file);
  for (;;) {
    if (fs.existsSync(path.join(dir, '.eslintrc.json')) && fs.existsSync(path.join(dir, 'package.json'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function emit(text) {
  process.stdout.write(
    JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: text } })
  );
}

function run(input) {
  const file = input && input.tool_input && input.tool_input.file_path;
  if (typeof file !== 'string' || !/\.tsx?$/.test(file) || !fs.existsSync(file)) return;
  const root = findRoot(file);
  if (!root) return;
  const rel = path.relative(root, file);
  if (!rel.startsWith(`src${path.sep}`)) return;
  const eslint = path.join(root, 'node_modules', '.bin', 'eslint');
  if (!fs.existsSync(eslint)) return; // node_modulesの無いworktreeでは何もしない

  const before = fs.readFileSync(file, 'utf8');
  const res = spawnSync(eslint, ['--fix', '--format', 'json', '--parser-options', 'project:', rel], {
    cwd: root,
    env: { ...process.env, ESLINT_USE_FLAT_CONFIG: 'false' },
    encoding: 'utf8',
    timeout: 25000,
  });
  let results;
  try {
    results = JSON.parse(res.stdout);
  } catch {
    return; // ESLint自体が動かなかったときは黙って通す
  }
  const errors = (results[0] ? results[0].messages : []).filter((m) => m.severity === 2);
  const fixed = fs.readFileSync(file, 'utf8') !== before;

  const lines = [];
  if (fixed) {
    lines.push(`ESLintが ${rel} を自動修正しました（ファイルの内容が変わっています。続けて編集する前に読み直してください）。`);
  }
  if (errors.length) {
    lines.push(`ESLintエラーが ${rel} に ${errors.length} 件残っています。次へ進む前に直してください:`);
    for (const m of errors.slice(0, 20)) {
      lines.push(`  ${m.line}:${m.column}  ${m.message}  (${m.ruleId || 'parse'})`);
    }
    if (errors.length > 20) lines.push(`  …ほか ${errors.length - 20} 件`);
  }
  if (lines.length) emit(lines.join('\n'));
}

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => (raw += d));
process.stdin.on('end', () => {
  try {
    run(JSON.parse(raw));
  } catch {
    // フックの不具合で編集を止めない
  }
  process.exit(0);
});
