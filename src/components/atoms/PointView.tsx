import React from 'react';
import { ColorValue, StyleProp, View, ViewStyle } from 'react-native';

interface Props {
  style?: StyleProp<ViewStyle>;
  size?: number;
  color?: ColorValue;
  borderColor?: ColorValue;
}

const PointView = React.memo((props: Props) => {
  //console.log('render PointView');
  const { style, size, color, borderColor } = props;

  return (
    <View
      style={[
        {
          alignItems: 'center',
          width: size,
          height: size,
          borderRadius: size,
          backgroundColor: color,
          borderColor: borderColor,
          borderWidth: 1,
        },
        style,
      ]}
    />
  );
});

export default PointView;
