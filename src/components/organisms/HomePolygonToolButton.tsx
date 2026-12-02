import React from 'react';
import { View, StyleSheet } from 'react-native';
import { POLYGONTOOL } from '../../constants/AppConstants';
import { DrawToolType, PolygonToolType } from '../../types';

import { Button } from '../atoms';
import { toolButtonStyle } from '../../utils/toolButtonStyle';
import { t } from 'i18next';

interface Props {
  disabled?: boolean;
  currentDrawTool: DrawToolType;
  //地図移動へ一時的に持ち替えている間の、持ち替え前の道具
  pausedDrawTool?: DrawToolType;
  selectDrawTool: (value: DrawToolType) => void;
  setPolygonTool: React.Dispatch<React.SetStateAction<PolygonToolType>>;
  //ツールパレットがあるレイヤでは、フリーの入口はパレット側に置くのでここでは出さない
  hideHandwriting?: boolean;
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'column',
  },
  button: {
    marginTop: 2,
  },
});

export const HomePolygonToolButton = React.memo((props: Props) => {
  const { disabled, currentDrawTool, pausedDrawTool, selectDrawTool, setPolygonTool, hideHandwriting } = props;

  return (
    <View style={styles.container}>
      <View style={styles.button}>
        <Button
          testID="home-draw-plot-polygon"
          id={'PLOT_POLYGON'}
          name={POLYGONTOOL.PLOT_POLYGON}
          disabled={disabled}
          {...toolButtonStyle({ disabled, active: currentDrawTool === 'PLOT_POLYGON', paused: pausedDrawTool === 'PLOT_POLYGON' })}
          borderRadius={10}
          onPress={() => {
            setPolygonTool('PLOT_POLYGON');
            selectDrawTool('PLOT_POLYGON');
          }}
          labelText={t('Home.label.plotPolygon')}
        />
      </View>
      {!hideHandwriting && (
        <View style={styles.button}>
          <Button
            testID="home-draw-handwriting-polygon"
            id={'HANDWRITING_POLYGON'}
            name={POLYGONTOOL.HANDWRITING_POLYGON}
            disabled={disabled}
            {...toolButtonStyle({ disabled, active: currentDrawTool === 'HANDWRITING_POLYGON', paused: pausedDrawTool === 'HANDWRITING_POLYGON' })}
            borderRadius={10}
            onPress={() => {
              setPolygonTool('HANDWRITING_POLYGON');
              selectDrawTool('HANDWRITING_POLYGON');
            }}
            labelText={t('Home.label.handwritingPolygon')}
          />
        </View>
      )}
    </View>
  );
});
