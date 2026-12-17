import React, { useContext } from 'react';
import { View, StyleSheet } from 'react-native';
import { COLOR, LAYEREDIT_BTN } from '../../constants/AppConstants';
import { ColorTable } from '../organisms/FeatureStyleColorTable';
import { SimplePicker } from '../molecules/SimplePicker';
import { SingleColorSelect } from '../organisms/FeatureStyleSingleColorSelect';
import { GnssQualityLegend } from '../organisms/FeatureStyleGnssQualityLegend';
import Slider from '../atoms/Slider';
import { t } from '../../i18n/config';
import { LayerEditFeatureStyleContext } from '../../contexts/LayerEditFeatureStyle';
import { TextInput } from '../atoms';
import { ScrollView } from 'react-native-gesture-handler';
import HeaderRightButton from '../molecules/HeaderRightButton';
import { HomeModalColorPicker } from '../organisms/HomeModalColorPicker';
import { CheckBox } from '../molecules/CheckBox';
import { BottomSheetHeader } from '../molecules/BottomSheetHeader';

export default function LayerEditFeatureStyleScreen() {
  const {
    isCustom,
    customFieldValue,
    colorStyle,
    colorTypes,
    colorTypeLabels,
    fieldValues,
    fieldLabels,
    colorRamps,
    colorRampLabels,
    layerType,
    modalVisible,
    isStyleChangeOnly,
    isEdited,
    changeCustomFieldValue,
    changeColorType,
    changeTransparency,
    changeLineWidth,
    colorListTransparency,
    changeColorListTransparency,
    changeFieldName,
    changeColorRamp,
    pressSelectSingleColor,
    gotoBack,
    pressSelectColorOK,
    pressSelectColorCancel,
    saveColorStyle,
  } = useContext(LayerEditFeatureStyleContext);

  const rightComponent = isStyleChangeOnly ? (
    <HeaderRightButton
      testID="featurestyle-save"
      name={LAYEREDIT_BTN.SAVE}
      onPress={saveColorStyle}
      backgroundColor={isEdited ? COLOR.BLUE : COLOR.LIGHTBLUE}
      disabled={!isEdited}
    />
  ) : undefined;

  return (
    <View style={styles.container}>
      <BottomSheetHeader
        title={t('LayerEditFeatureStyle.navigation.title')}
        showBackButton
        onBack={gotoBack}
        rightComponent={rightComponent}
      />
      <ScrollView>
        {/* 太さは個別以外のスタイルでデフォルト（レイヤ一律）を設定する。個別ではストロークごとの太さを使う */}
        {(layerType === 'LINE' || layerType === 'POLYGON') && colorStyle.colorType !== 'INDIVIDUAL' && (
          <View style={{ paddingHorizontal: 10, borderBottomWidth: 1, borderColor: COLOR.GRAY2 }}>
            <Slider
              style={{ paddingHorizontal: 10 }}
              testID="featurestyle-width"
              label={t('common.width')}
              labelColor={COLOR.BLACK}
              initialValue={colorStyle.lineWidth ?? 1.5}
              step={0.5}
              minimumValue={1}
              maximumValue={5}
              onSlidingComplete={changeLineWidth}
            />
          </View>
        )}
        <SimplePicker
          style={{ flex: 2, borderTopWidth: 1, borderColor: COLOR.GRAY2 }}
          testID="featurestyle-color-type"
          label={t('common.colorType')}
          value={colorStyle.colorType}
          onValueChange={changeColorType}
          itemValueArray={colorTypes}
          itemLabelArray={colorTypeLabels}
        />
        {layerType === 'POLYGON' && (
          <View style={{ paddingHorizontal: 10, borderBottomWidth: 1, borderColor: COLOR.GRAY2 }}>
            <View style={styles.checkbox}>
              <CheckBox
                testID="featurestyle-outline"
                label={t('common.useOutline')}
                labelSize={14}
                labelColor="black"
                width={300}
                checked={Boolean(colorStyle.transparency)} //数値だった頃の互換性のためBoolean()を使用
                onCheck={changeTransparency}
              />
            </View>
          </View>
        )}
        {colorStyle.colorType === 'GNSS_QUALITY' && <GnssQualityLegend />}
        {(colorStyle.colorType === 'SINGLE' || colorStyle.colorType === 'GNSS_QUALITY') && (
          <SingleColorSelect
            testID="featurestyle-single-color"
            value={colorStyle.color}
            onPressColorSelect={pressSelectSingleColor}
          />
        )}

        {(colorStyle.colorType === 'CATEGORIZED' || colorStyle.colorType === 'USER') && (
          <View>
            <SimplePicker
              testID="featurestyle-field-name"
              label={t('common.fieldName')}
              value={colorStyle.fieldName}
              onValueChange={changeFieldName}
              itemValueArray={fieldValues}
              itemLabelArray={fieldLabels}
            />

            {isCustom && (
              <View style={styles.td}>
                <TextInput
                  testID="featurestyle-custom-field"
                  label={t('common.customField')}
                  placeholder={'field1|field2'}
                  placeholderTextColor={COLOR.GRAY3}
                  value={customFieldValue}
                  onChangeText={changeCustomFieldValue}
                  style={styles.input}
                  editable={true}
                />
              </View>
            )}
            <SimplePicker
              testID="featurestyle-color-ramp"
              label={t('common.colorLamp')}
              value={colorStyle.colorRamp}
              onValueChange={changeColorRamp}
              itemValueArray={colorRamps}
              itemLabelArray={colorRampLabels}
            />
            {colorStyle.colorList.length > 0 && (
              <View style={{ paddingHorizontal: 10, borderBottomWidth: 1, borderColor: COLOR.GRAY2 }}>
                <Slider
                  style={{ paddingHorizontal: 10 }}
                  testID="featurestyle-all-transparency"
                  label={t('common.allTransparency')}
                  labelColor={COLOR.BLACK}
                  initialValue={colorListTransparency}
                  step={0.1}
                  minimumValue={0}
                  maximumValue={1}
                  onSlidingComplete={changeColorListTransparency}
                />
              </View>
            )}
            <ColorTable />
          </View>
        )}
        {/* 個別はストローク自身の色（_strokeColor）参照の固定運用のため、フィールド名の選択UIは出さない */}
      </ScrollView>

      <HomeModalColorPicker
        color={colorStyle.color}
        withAlpha={true}
        modalVisible={modalVisible}
        pressSelectColorOK={pressSelectColorOK}
        pressSelectColorCancel={pressSelectColorCancel}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  checkbox: {
    flexDirection: 'column',
    height: 45,
    margin: 2,
    width: 180,
  },
  container: {
    flex: 1,
    justifyContent: 'flex-end',
  },

  input: {
    backgroundColor: COLOR.GRAY0,
    borderRadius: 5,
    flex: 2,
    fontSize: 16,
    height: 40,
    paddingHorizontal: 12,
    paddingLeft: 10,
  },
  td: {
    alignItems: 'center',
    borderBottomWidth: 1,
    borderColor: COLOR.GRAY2,
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'center',
    paddingHorizontal: 10,
    paddingVertical: 0,
  },
});
