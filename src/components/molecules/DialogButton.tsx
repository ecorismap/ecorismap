import React from 'react';
import { StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native';
import { Pressable } from '../atoms/Pressable';
import { COLOR } from '../../constants/AppConstants';

// StyledDialog / TextInputDialog と同じ見た目のモーダル用ボタン。
// 決定=primary(青塗り)、取消=cancel(白地グレー文字)、その他=secondary(青枠)、削除系=destructive(赤枠)。
export type DialogButtonVariant = 'primary' | 'secondary' | 'cancel' | 'destructive';

interface DialogButtonProps {
  label: string;
  onPress: () => void;
  variant?: DialogButtonVariant;
  disabled?: boolean;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

export const DialogButton = React.memo((props: DialogButtonProps) => {
  const { label, onPress, variant = 'primary', disabled = false, testID, style } = props;
  return (
    <Pressable
      testID={testID}
      style={[styles.buttonBase, buttonStyle[variant], disabled && styles.buttonDisabled, style]}
      disabled={disabled}
      onPress={onPress}
    >
      <Text style={[styles.buttonTextBase, textStyle[variant]]}>{label}</Text>
    </Pressable>
  );
});

interface DialogButtonRowProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

// ボタンを横に等幅で並べる。並び順は 取消(左)→決定(右)。
export const DialogButtonRow = (props: DialogButtonRowProps) => {
  return <View style={[styles.buttonRow, props.style]}>{props.children}</View>;
};

const styles = StyleSheet.create({
  buttonBase: {
    alignItems: 'center',
    borderRadius: 12,
    flex: 1,
    justifyContent: 'center',
    minHeight: 48,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  buttonCancel: {
    backgroundColor: COLOR.WHITE,
  },
  buttonDestructive: {
    backgroundColor: COLOR.WHITE,
    borderColor: COLOR.LIGHTRED,
    borderWidth: 1,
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
    marginTop: 20,
    width: '100%',
  },
  buttonSecondary: {
    backgroundColor: COLOR.WHITE,
    borderColor: COLOR.BLUE,
    borderWidth: 1,
  },
  buttonTextBase: {
    fontSize: 16,
    fontWeight: '600',
    textAlign: 'center',
  },
  buttonTextCancel: {
    color: COLOR.GRAY3,
  },
  buttonTextDestructive: {
    color: COLOR.DARKRED,
  },
  buttonTextPrimary: {
    color: COLOR.WHITE,
  },
  buttonTextSecondary: {
    color: COLOR.BLUE,
  },
});

const buttonStyle: Record<DialogButtonVariant, ViewStyle> = {
  primary: styles.buttonPrimary,
  secondary: styles.buttonSecondary,
  cancel: styles.buttonCancel,
  destructive: styles.buttonDestructive,
};

const textStyle = {
  primary: styles.buttonTextPrimary,
  secondary: styles.buttonTextSecondary,
  cancel: styles.buttonTextCancel,
  destructive: styles.buttonTextDestructive,
};
