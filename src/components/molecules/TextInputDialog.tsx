import React, { useCallback, useEffect, useState } from 'react';
import {
  KeyboardAvoidingView,
  KeyboardTypeOptions,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Pressable } from '../atoms/Pressable';
import { COLOR } from '../../constants/AppConstants';
import { useDialogPresence } from './StyledDialog';
import { t } from '../../i18n/config';

interface Props {
  visible: boolean;
  title: string;
  placeholder?: string;
  keyboardType?: KeyboardTypeOptions;
  /** 題の下に出す説明（何を入力すればよいか） */
  message?: string;
  /** 確認コードの入力欄にする（SMSで届いたコードをキーボードの候補に出す） */
  oneTimeCode?: boolean;
  /** 題と入力欄の間に出す中身（QRコードなど） */
  content?: React.ReactNode;
  //ダイアログ協調機構(useDialogPresence)のキー。画面ごとに一意にする
  presenceKey: string;
  onSubmit: (text: string) => void;
  onCancel: () => void;
}

export const TextInputDialog = React.memo((props: Props) => {
  const { visible, title, placeholder, keyboardType, message, oneTimeCode, content, presenceKey, onSubmit, onCancel } =
    props;
  const shown = useDialogPresence(presenceKey, visible);
  const [text, setText] = useState('');

  useEffect(() => {
    if (visible) setText('');
  }, [visible]);

  const submit = useCallback(() => {
    const trimmed = text.trim();
    if (trimmed === '') return;
    onSubmit(trimmed);
  }, [onSubmit, text]);

  const submitDisabled = text.trim() === '';

  return (
    <Modal animationType="fade" visible={shown} transparent={true} onRequestClose={onCancel}>
      {/* キーボードの分だけ表示域を縮める（iOS）。小さい画面（iPhone SEなど）でOKボタンがキーボードに隠れないようにする。
          Androidは窓が自動で縮むので何もしない */}
      <KeyboardAvoidingView style={styles.avoider} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {/* accessible={false}: 既定ではiOSで中身が1つの要素にまとまり、ボタンをVoiceOverやE2Eから個別に押せない */}
        <Pressable style={styles.modalOverlay} onPress={onCancel} disablePressedAnimation accessible={false}>
          <Pressable style={styles.modalCard} onPress={() => null} disablePressedAnimation accessible={false}>
            <Text style={styles.title}>{title}</Text>
            {/* 収まらないときは説明とQRコードの側を縮めてスクロールさせ、入力欄とボタンは常に見せる */}
            <ScrollView
              style={styles.body}
              contentContainerStyle={styles.bodyContent}
              keyboardShouldPersistTaps="handled"
            >
              {message !== undefined && (
                <Text testID="textdialog-message" style={styles.message}>
                  {message}
                </Text>
              )}
              {content}
            </ScrollView>
            <TextInput
              testID="textdialog-input"
              style={styles.textInput}
              value={text}
              placeholder={placeholder}
              placeholderTextColor={COLOR.GRAY3}
              keyboardType={keyboardType}
              textContentType={oneTimeCode ? 'oneTimeCode' : undefined}
              autoComplete={oneTimeCode ? (Platform.OS === 'android' ? 'sms-otp' : 'one-time-code') : undefined}
              autoFocus={true}
              onChangeText={setText}
              onSubmitEditing={submit}
            />
            <View style={styles.buttonRow}>
              <Pressable testID="textdialog-cancel" style={[styles.buttonBase, styles.buttonCancel]} onPress={onCancel}>
                <Text style={[styles.buttonTextBase, styles.buttonTextCancel]}>{t('common.cancel')}</Text>
              </Pressable>
              <Pressable
                testID="textdialog-ok"
                style={[styles.buttonBase, styles.buttonPrimary, submitDisabled && styles.buttonDisabled]}
                disabled={submitDisabled}
                onPress={submit}
              >
                <Text style={[styles.buttonTextBase, styles.buttonTextPrimary]}>OK</Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
});

const styles = StyleSheet.create({
  avoider: {
    flex: 1,
  },
  body: {
    flexGrow: 0,
    flexShrink: 1,
    width: '100%',
  },
  bodyContent: {
    alignItems: 'center',
  },
  buttonBase: {
    alignItems: 'center',
    borderRadius: 12,
    flex: 1,
    justifyContent: 'center',
    marginTop: 8,
    minHeight: 48,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  buttonCancel: {
    backgroundColor: COLOR.WHITE,
  },
  buttonDisabled: {
    opacity: 0.4,
  },
  buttonPrimary: {
    backgroundColor: COLOR.BLUE,
  },
  buttonRow: {
    flexDirection: 'row',
    gap: 10,
    width: '100%',
  },
  buttonTextBase: {
    fontSize: 16,
    fontWeight: '600',
    textAlign: 'center',
  },
  buttonTextCancel: {
    color: COLOR.GRAY3,
  },
  buttonTextPrimary: {
    color: COLOR.WHITE,
  },
  message: {
    color: COLOR.GRAY4,
    fontSize: 14,
    lineHeight: 20,
    marginBottom: 12,
    textAlign: 'left',
    width: '100%',
  },
  modalCard: {
    alignItems: 'center',
    backgroundColor: COLOR.WHITE,
    borderRadius: 20,
    elevation: 5,
    maxHeight: '100%',
    maxWidth: 360,
    paddingHorizontal: 20,
    paddingVertical: 24,
    shadowColor: COLOR.BLACK,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 12,
    width: '85%',
  },
  modalOverlay: {
    alignItems: 'center',
    backgroundColor: COLOR.MODAL_OVERLAY,
    flex: 1,
    justifyContent: 'center',
    paddingVertical: 24,
  },
  textInput: {
    borderColor: COLOR.GRAY2,
    borderRadius: 8,
    borderWidth: 1,
    fontSize: 16,
    marginBottom: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    width: '100%',
  },
  title: {
    color: COLOR.BLACK,
    fontSize: 18,
    fontWeight: 'bold',
    marginBottom: 12,
    textAlign: 'center',
  },
});
