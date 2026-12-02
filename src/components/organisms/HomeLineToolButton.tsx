import React from 'react';
import { View, StyleSheet } from 'react-native';
import { LINETOOL } from '../../constants/AppConstants';
import { DrawToolType, LineToolType } from '../../types';

import { Button } from '../atoms';
import { toolButtonStyle } from '../../utils/toolButtonStyle';
import { t } from 'i18next';

interface Props {
  disabled?: boolean;
  currentDrawTool: DrawToolType;
  //地図移動へ一時的に持ち替えている間の、持ち替え前の道具
  pausedDrawTool?: DrawToolType;
  selectDrawTool: (value: DrawToolType) => void;
  setLineTool: React.Dispatch<React.SetStateAction<LineToolType>>;
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'column',
  },
  button: {
    marginTop: 2,
  },
});

export const HomeLineToolButton = React.memo((props: Props) => {
  const { disabled, currentDrawTool, pausedDrawTool, selectDrawTool, setLineTool } = props;

  return (
    <View style={styles.container}>
      <View style={styles.button}>
        <Button
          testID="home-draw-plot-line"
          id={'PLOT_LINE'}
          name={LINETOOL.PLOT_LINE}
          disabled={disabled}
          {...toolButtonStyle({ disabled, active: currentDrawTool === 'PLOT_LINE', paused: pausedDrawTool === 'PLOT_LINE' })}
          borderRadius={10}
          onPress={() => {
            setLineTool('PLOT_LINE');
            selectDrawTool('PLOT_LINE');
          }}
          labelText={t('Home.label.plotLine')}
        />
      </View>
    </View>
  );
});
