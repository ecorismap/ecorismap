import React from 'react';
import { View, Text, TextInput as RNTextInput, StyleSheet, TextInputProps } from 'react-native';

import { COLOR } from '../../constants/AppConstants';

type Props = Omit<TextInputProps, 'onChangeText'> & {
  label?: string;
  //使う側（EditString・DataEditString）が (name, value) => void と宣言したハンドラを渡してくるため、余分な引数を持つ関数も受け取れるようにしている。
  //実際に渡されるのはtextだけ
  onChangeText?: (text: string, ...rest: never[]) => void;
};

const TextInput = React.memo((props: Props) => {
  const { label, multiline } = props;

  const styles = StyleSheet.create({
    title: {
      color: COLOR.GRAY3,
      fontSize: 12,
      height: 20,
    },
    tr2: {
      flex: 1,
      flexDirection: 'column',
      height: multiline ? 120 : 60,
      justifyContent: 'center',
      margin: 5,
    },
  });

  return (
    <View style={styles.tr2}>
      {label && <Text style={styles.title}>{label}</Text>}
      <RNTextInput {...props} />
    </View>
  );
});

export default TextInput;
