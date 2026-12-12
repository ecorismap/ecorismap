import React from 'react';
import { ColorValue, StyleProp, View, ViewStyle } from 'react-native';

import { COLOR } from '../../constants/AppConstants';

interface Props {
  style?: StyleProp<ViewStyle>;
  color?: ColorValue;
}

const LineView = React.memo((props: Props) => {
  const { style, color } = props;
  return (
    <View
      style={[
        {
          alignItems: 'center',
          width: 18,
          height: 4,
          backgroundColor: COLOR.WHITE,
          borderWidth: 2,
          borderColor: color,
        },
        style,
      ]}
    />
  );
});

export default LineView;
