#!/usr/bin/env node
/**
 * PreToolUse(Bash) フック。
 * .claude/rules/git-workflow.md の「禁止事項」を、文章ではなく実行前の検査で止める。
 *   - フックの迂回（--no-verify、core.hooksPath の差し替え）
 *   - main への強制プッシュ
 *   - コミット禁止ファイルの git add
 * 止めるときは終了コード2で、理由と代わりの手順を標準エラーへ出す（Claudeに届く）。
 * 検査自体が失敗したときは通す（このフックの不具合でBash全体を止めないため）。
 */
const { execSync } = require('child_process');
const path = require('path');

/** 引用符を外しつつ、演算子（&& || ; | 改行 括弧）で区切った「コマンドごとの語の並び」にする */
function splitCommands(src) {
  const commands = [];
  let words = [];
  let cur = '';
  let has = false;
  const pushWord = () => {
    if (has) words.push(cur);
    cur = '';
    has = false;
  };
  const pushCommand = () => {
    pushWord();
    if (words.length) commands.push(words);
    words = [];
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === "'") {
      const end = src.indexOf("'", i + 1);
      const stop = end === -1 ? src.length : end;
      cur += src.slice(i + 1, stop);
      has = true;
      i = stop;
    } else if (c === '"') {
      let j = i + 1;
      while (j < src.length && src[j] !== '"') {
        if (src[j] === '\\' && j + 1 < src.length) j++;
        cur += src[j];
        j++;
      }
      has = true;
      i = j;
    } else if (c === '\\' && i + 1 < src.length) {
      if (src[i + 1] !== '\n') {
        cur += src[i + 1];
        has = true;
      }
      i++;
    } else if (c === ' ' || c === '\t') {
      pushWord();
    } else if ('\n;|&(){}'.includes(c)) {
      pushCommand();
    } else {
      cur += c;
      has = true;
    }
  }
  pushCommand();
  return commands;
}

/** 語の並びから git の呼び出しを取り出す（先頭の環境変数代入と git 自体のオプションを読み飛ばす） */
function parseGit(words) {
  let i = 0;
  while (i < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i])) i++;
  if (words[i] !== 'git') return null;
  i++;
  const configOverrides = [];
  while (i < words.length && words[i].startsWith('-')) {
    if (words[i] === '-c') {
      configOverrides.push(words[i + 1] || '');
      i += 2;
    } else if (words[i] === '-C' || words[i] === '--git-dir' || words[i] === '--work-tree') {
      i += 2;
    } else {
      i++;
    }
  }
  return { sub: words[i], args: words.slice(i + 1), configOverrides };
}

/** 短いオプションの束（-anm など）に flag が含まれるか。値を取るオプション以降は値なので見ない */
function hasShortFlag(args, flag, valueFlags) {
  return args.some((a) => {
    if (!/^-[A-Za-z]/.test(a)) return false;
    for (const ch of a.slice(1)) {
      if (ch === flag) return true;
      if (valueFlags.includes(ch)) return false;
    }
    return false;
  });
}

function isForbiddenFile(p) {
  const base = path.basename(p);
  if (base === '.env.example') return false;
  return (
    base.startsWith('.env') ||
    base === 'google-services.json' ||
    base === 'GoogleService-Info.plist' ||
    /(^|\/)src\/constants\/APIKeys\.ts$/.test(p)
  );
}

function currentBranch(cwd) {
  try {
    return execSync('git rev-parse --abbrev-ref HEAD', { cwd, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
  } catch {
    return '';
  }
}

function check(command, cwd) {
  for (const words of splitCommands(command)) {
    const git = parseGit(words);
    if (!git || !git.sub) continue;
    const { sub, args, configOverrides } = git;

    if (configOverrides.some((c) => /^core\.hookspath=/i.test(c))) {
      return 'git -c core.hooksPath=… はプリコミットの迂回になるため禁止です。フックが落ちる原因（型エラー・lint違反）を直してください。';
    }
    if (sub === 'config' && args.some((a) => /^core\.hookspath$/i.test(a)) && !args.includes('--get')) {
      return 'core.hooksPath の変更はプリコミットの迂回になるため禁止です。設定し直すなら `node scripts/setup-git-hooks.js` をユーザーに依頼してください。';
    }

    if (sub === 'commit' || sub === 'push' || sub === 'merge') {
      const noVerify =
        args.includes('--no-verify') || (sub === 'commit' && hasShortFlag(args, 'n', ['m', 'F', 'C', 'c', 't']));
      if (noVerify) {
        return 'フックを無視する --no-verify（-n）は禁止です（.claude/rules/git-workflow.md）。フックが指摘した内容を直してからやり直してください。';
      }
    }

    if (sub === 'push') {
      const refs = args.filter((a) => !a.startsWith('-'));
      const forced =
        args.some((a) => a === '--force' || a.startsWith('--force-with-lease') || a === '--mirror') ||
        hasShortFlag(args, 'f', ['o', 'u']) ||
        refs.slice(1).some((r) => r.startsWith('+'));
      if (forced) {
        const refspecs = refs.slice(1);
        const namesMain = refspecs.some((r) => /^\+?(.*:)?(refs\/heads\/)?main$/.test(r));
        const implicitMain = refspecs.length === 0 && currentBranch(cwd) === 'main';
        if (namesMain || implicitMain || args.includes('--all') || args.includes('--mirror')) {
          return 'main への強制プッシュは禁止です（.claude/rules/git-workflow.md）。履歴を直したい場合は作業を止めてユーザーに相談してください。';
        }
      }
    }

    if (sub === 'add') {
      const hit = args.filter((a) => !a.startsWith('-') && isForbiddenFile(a));
      if (hit.length) {
        return `コミットしてはいけないファイルです: ${hit.join(', ')}（.claude/rules/security.md）。キー類は keys/ に置き、yarn keys:apply で反映します。`;
      }
    }
  }
  return null;
}

function main() {
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => (raw += d));
  process.stdin.on('end', () => {
    let reason = null;
    try {
      const input = JSON.parse(raw);
      const command = input && input.tool_input && input.tool_input.command;
      if (typeof command === 'string') reason = check(command, input.cwd || process.cwd());
    } catch {
      process.exit(0);
    }
    if (reason) {
      process.stderr.write(`[guard-bash] ${reason}\n`);
      process.exit(2);
    }
    process.exit(0);
  });
}

if (require.main === module) main();
module.exports = { check };
