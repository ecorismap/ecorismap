import React, { useCallback, useEffect, useState } from 'react';
import { KeyboardTypeOptions } from 'react-native';
import { TextInputDialog } from './TextInputDialog';

type PromptOptions = {
  title: string;
  placeholder?: string;
  keyboardType?: KeyboardTypeOptions;
  /** 題の下に出す説明（何を入力すればよいか） */
  message?: string;
  /** 確認コードの入力欄にする */
  oneTimeCode?: boolean;
  /** 題と入力欄の間に出す中身（QRコードなど） */
  content?: React.ReactNode;
};
type PromptRequest = PromptOptions & { resolve: (text: string | undefined) => void };

// 画面に置いた TextPromptHost が受け口。置かれていなければ、取り消しと同じ undefined を返す
let present: ((request: PromptRequest) => void) | undefined;

/** 1行の入力を求めるダイアログを出し、入力（取り消しなら undefined）を返す */
export const TextPromptAsync = (options: PromptOptions): Promise<string | undefined> =>
  new Promise((resolve) => {
    if (present === undefined) {
      resolve(undefined);
      return;
    }
    present({ ...options, resolve });
  });

export const TextPromptHost = React.memo(() => {
  const [request, setRequest] = useState<PromptRequest | undefined>(undefined);

  useEffect(() => {
    present = setRequest;
    return () => {
      present = undefined;
    };
  }, []);

  const onSubmit = useCallback(
    (text: string) => {
      request?.resolve(text);
      setRequest(undefined);
    },
    [request]
  );
  const onCancel = useCallback(() => {
    request?.resolve(undefined);
    setRequest(undefined);
  }, [request]);

  return (
    <TextInputDialog
      visible={request !== undefined}
      title={request?.title ?? ''}
      placeholder={request?.placeholder}
      keyboardType={request?.keyboardType}
      message={request?.message}
      oneTimeCode={request?.oneTimeCode}
      content={request?.content}
      presenceKey="text-prompt-async"
      onSubmit={onSubmit}
      onCancel={onCancel}
    />
  );
});
