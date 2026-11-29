import { createInterface, type Interface } from 'node:readline';

/**
 * 入力を受け取る。hidden のときは打った文字を画面に出さない（質問文は出す）。
 *
 * - readline は1つを使い回す。質問ごとに作り直すと、Enter で送られた「\r\n」の「\n」だけが次の
 *   readline に残り、次の質問（パスワード）が空の入力で即座に終わってしまう。
 * - 隠す質問でも、質問文は readline 自身に書かせる。readline は行を書き直すたびに画面制御の文字列
 *   （行頭へ戻る・以降を消す）を直接出すので、質問文を自分で先に書くと、それに消されて見えなくなる。
 *   書き直しのたびに「質問文＋打った文字」が渡ってくるので、質問文の部分だけを通す。
 */
let rl: Interface | undefined;
let hiddenPrompt: string | undefined;

const getInterface = (): Interface => {
  if (!rl) {
    rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const writable = rl as unknown as { _writeToOutput: (text: string) => void };
    const original = writable._writeToOutput.bind(rl);
    writable._writeToOutput = (text: string) => {
      if (hiddenPrompt === undefined) {
        original(text);
      } else if (text.startsWith(hiddenPrompt)) {
        original(hiddenPrompt);
      }
      // それ以外（打った文字の再表示）は出さない
    };
  }
  return rl;
};

export const ask = (label: string, hidden = false): Promise<string> =>
  new Promise((resolvePromise) => {
    const iface = getInterface();
    hiddenPrompt = hidden ? label : undefined;
    iface.question(label, (answer) => {
      if (hidden) {
        hiddenPrompt = undefined;
        process.stdout.write('\n');
      }
      resolvePromise(answer.trim());
    });
  });

/** 入力が終わったら呼ぶ（呼ばないとプロセスが入力待ちのまま終わらない）。 */
export const closePrompt = (): void => {
  rl?.close();
  rl = undefined;
};
