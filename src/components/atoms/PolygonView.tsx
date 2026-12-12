import React from 'react';
import { ColorValue, StyleProp, View, ViewStyle } from 'react-native';

interface Props {
  style?: StyleProp<ViewStyle>;
  color?: ColorValue;
}

const PolygonView = React.memo((props: Props) => {
  const { style, color } = props;
  return (
    <View
      style={[
        {
          alignItems: 'center',
          width: 18,
          height: 18,
          borderWidth: 2,
          borderColor: color,
        },
        style,
      ]}
    />
  );
});

export default PolygonView;
