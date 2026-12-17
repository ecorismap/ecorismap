import React, { useContext } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { COLOR } from '../../constants/AppConstants';
import { Picker } from '../atoms';
import { t } from '../../i18n/config';
import { LayerEditContext } from '../../contexts/LayerEdit';
import { ToolPaletteType } from '../../types';
import { hasToolPalette } from '../../constants/ToolPalette';
import { useFeatureFlags } from '../../hooks/useFeatureFlags';

/**
 * プリセットの野帳（植生図・飛翔図）に付いている専用ツールの入／切。
 * 入れると作図画面にツールパレット（設定を焼き込んだボタン）が出て、色分けに「個別」を選べる。
 * プリセットから作ったレイヤにだけ出す。飛翔図は組織アカウント限定
 */
export const LayerEditToolPalette = () => {
  const { layer, availableToolPalette, onChangeToolPalette } = useContext(LayerEditContext);
  const { hisyouTool } = useFeatureFlags();

  //型を変えたレイヤなど、そのタブで使えない専用ツールは出さない
  if (!hasToolPalette(availableToolPalette, layer.type, hisyouTool)) return null;

  const isHisyou = availableToolPalette === 'HISYOU';
  const labels = [t('common.none'), isHisyou ? t('common.hisyouMap') : t('common.vegetationMap')];
  const values = ['NONE', availableToolPalette as ToolPaletteType];
  const help =
    layer.toolPalette === undefined
      ? t('common.dedicatedToolHelpNone')
      : isHisyou
      ? t('common.dedicatedToolHelpHisyou')
      : t('common.dedicatedToolHelpVegetation');

  return (
    <View style={styles.container}>
      <View style={styles.td}>
        <Picker
          testID="layeredit-purpose"
          label={t('common.dedicatedTool')}
          selectedValue={layer.toolPalette ?? 'NONE'}
          onValueChange={(itemValue) =>
            onChangeToolPalette(itemValue === 'NONE' ? undefined : (itemValue as ToolPaletteType))
          }
          itemLabelArray={labels}
          itemValueArray={values}
          maxIndex={1}
        />
      </View>
      <Text style={styles.help} testID="layeredit-purpose-help">
        {help}
      </Text>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    borderBottomWidth: 1,
    borderColor: COLOR.GRAY2,
  },
  help: {
    color: COLOR.GRAY4,
    fontSize: 12,
    lineHeight: 18,
    paddingBottom: 8,
    paddingHorizontal: 11,
  },
  td: {
    alignItems: 'center',
    flexDirection: 'row',
    height: 60,
    justifyContent: 'space-between',
    paddingHorizontal: 5,
  },
});
