import React, { useContext, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { COLOR } from '../../constants/AppConstants';
import { Button } from '../atoms';
import { DrawingToolsContext } from '../../contexts/DrawingTools';
import { MapMemoContext } from '../../contexts/MapMemo';
import { isEraserTool, isHandwritingTool } from '../../utils/General';
import { hsv2rgbaString } from '../../utils/Color';
import { ConfirmAsync } from '../molecules/AlertAsync';
import { t } from '../../i18n/config';
import { FeatureButtonType, ToolPaletteItemType } from '../../types';
import { HomeModalCategoryPicker } from './HomeModalCategoryPicker';
import { HomeModalSubToolPicker } from './HomeModalSubToolPicker';
import { getFieldOptions } from '../../constants/ToolPalette';
import { resolveCodeField } from '../../utils/Layer';
import { toolButtonStyle } from '../../utils/toolButtonStyle';

interface Props {
  items: ToolPaletteItemType[];
  featureType: FeatureButtonType;
}

/**
 * 編集レイヤの用途に合わせたツールパレット。1タップで持ち替えられるようボタンを縦に並べる
 * （展開も設定モーダルも挟まない）。2種類ある。
 * - 道具を持ち替える（飛翔図）: ペン・ブラシ・スタンプの設定を焼き込んだボタン
 * - 区分を持ち替える（植生図）: 次に描くオブジェクトの区分を決めるボタン。描き方（手書き／
 *   プロット）は従来のツールボタンで選ぶので、どちらでも同じ区分で描ける
 */
export const HomeToolPalette = React.memo(({ items, featureType }: Props) => {
  const {
    currentDrawTool,
    currentLineTool,
    currentPolygonTool,
    isSelectedDraw,
    isEditingDraw,
    isEditingObject,
    isAreaSelected,
    hasStandaloneSymbol,
    selectDrawTool,
    setLineTool,
    setPolygonTool,
    handwritingSubTool,
    setHandwritingSubTool,
    symbolDetailField,
    selectSymbolDetail,
    editingLayer,
    selectFieldValues,
    addFieldValue,
    updateFieldValue,
    deleteFieldValue,
    pendingPaletteDrawTool,
    setPendingPaletteDrawTool,
  } = useContext(DrawingToolsContext);
  const {
    currentPenWidth,
    setPenWidth,
    arrowStyle,
    setArrowStyle,
    penColor,
    selectPenColor,
    currentMapMemoTool,
    selectMapMemoTool,
  } = useContext(MapMemoContext);

  const eraserActive = isEraserTool(currentMapMemoTool);
  //地図移動ツールへ持ち替えている間も手書きセッションは続いているため、
  //持ち替え前のツール（currentLineTool/currentPolygonTool）で判定する。
  //ツール名だけで見ると全ボタンが未選択に見え、押すと再変換が走ってスタイルが戻る
  const handwritingActive =
    isHandwritingTool(currentDrawTool) ||
    (currentDrawTool === 'MOVE' && isHandwritingTool(featureType === 'POLYGON' ? currentPolygonTool : currentLineTool));
  //ポリゴンの手書き（フリー）はペン固定なので、持ち替えの対象は太さと色だけになる
  const isPolygon = featureType === 'POLYGON';

  const itemColor = (item: ToolPaletteItemType) =>
    item.colorHex ??
    (item.color === undefined
      ? undefined
      : hsv2rgbaString(item.color.hue, item.color.sat, item.color.val, item.color.alpha));

  //属性ボタンで開く選択肢（種名・性別・齢はタブで切り替える／区分は1つ）と、
  //道具ボタンで開く選択肢（行動範囲・行動位置）
  const [pickerFields, setPickerFields] = useState<string[] | undefined>(undefined);
  //属性が未選択のまま道具を選んだとき、属性を選び終えてから実行する道具
  const [pendingItem, setPendingItem] = useState<ToolPaletteItemType | undefined>(undefined);
  const [pickerOptions, setPickerOptions] = useState<ToolPaletteItemType[] | undefined>(undefined);

  //そのフィールドで今選んでいる値（＝次に描くオブジェクトへ入る値）
  const fieldValueOf = (fieldName: string) => {
    const value = editingLayer?.field.find((f) => f.name === fieldName)?.defaultValue;
    return typeof value === 'string' ? value : undefined;
  };
  const isColorField = (fieldName: string) => editingLayer?.colorStyle.fieldName === fieldName;

  //パレットのボタンは設定込みで1つの道具を表す。指定した設定が現在値と一致したときだけ有効表示にする
  //属性をまとめたボタンか（中身がフィールドの選択ボタン）
  const fieldNamesOf = (item: ToolPaletteItemType) => {
    if (item.fieldName !== undefined) return [item.fieldName];
    const names = (item.options ?? []).flatMap((option) => (option.fieldName === undefined ? [] : [option.fieldName]));
    return names.length > 0 ? names : undefined;
  };

  //パレットが持つ属性の一覧と、色を決める属性が未選択か（未選択なら描く前に選んでもらう）
  const paletteFieldNames = items.flatMap((item) => fieldNamesOf(item) ?? []);
  const colorFieldName = paletteFieldNames.find((name) => isColorField(name));
  const needsAttributes = colorFieldName !== undefined && (fieldValueOf(colorFieldName) ?? '') === '';

  //区分未選択のままツール（追加・手書き）を押したとき、先に選択モーダルを開く。
  //選び終えたら保留中のツールを有効にする（selectDrawTool側で保留をセットする）
  useEffect(() => {
    if (pendingPaletteDrawTool === undefined) return;
    if (paletteFieldNames.length === 0) {
      setPendingPaletteDrawTool(undefined);
      return;
    }
    setPickerFields((prev) => prev ?? paletteFieldNames);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingPaletteDrawTool]);

  const isItemActive = (item: ToolPaletteItemType) => {
    //属性ボタンは道具ではないので有効・無効の色分けはしない
    if (fieldNamesOf(item) !== undefined) return false;
    if (item.options !== undefined) {
      return handwritingActive && item.options.some((option) => option.subTool === handwritingSubTool);
    }
    if (item.eraser !== undefined) return currentMapMemoTool === item.eraser;
    if (!handwritingActive) return false;
    if (!isPolygon && handwritingSubTool !== item.subTool) return false;
    //ペンは「描いている道具」が一致していれば有効表示にする。太さ・矢印は後から変えられる設定で、
    //一致を求めると編集選択で入ったときに有効に見えない
    if (item.subTool !== 'PEN') {
      if (item.penWidth !== undefined && currentPenWidth !== item.penWidth) return false;
      if (item.arrowStyle !== undefined && arrowStyle !== item.arrowStyle) return false;
    }
    const color = itemColor(item);
    if (color !== undefined && penColor !== color) return false;
    return true;
  };

  //行動範囲・行動位置は飛翔線に付ける記号なので、線を描いている（編集している）間だけ使える
  //まとめた道具（行動範囲・行動位置）と行動削除は、編集中の線にしか使えないので普段は無効。
  //allowWithoutObjectが付いたものは線が無くても使える（単独のレコードになる）
  const isOptionGroupDisabled = (item: ToolPaletteItemType) =>
    (item.options !== undefined || item.subTool === 'ERASER') &&
    fieldNamesOf(item) === undefined &&
    item.allowWithoutObject !== true &&
    !isEditingDraw &&
    !isEditingObject;

  //飛翔線に紐づかない行動位置は、それ1つで1件の記録になる。置いた後に他の道具へ持ち替えると
  //1件のつもりの記録に別のものが混ざるため、確定・キャンセルするまで道具は固定する
  //（属性ボタンは記録の中身なので選び直せるままにする）
  const isLockedByStandaloneSymbol = (item: ToolPaletteItemType) =>
    hasStandaloneSymbol && fieldNamesOf(item) === undefined;

  //なげなわで選んで移動・回転している間は、道具も属性も今の操作とは関係ないので押せないようにする
  //（確定・キャンセルで抜ける。undo/削除/地図移動は移動中も使うので対象外）
  const isItemDisabled = (item: ToolPaletteItemType) =>
    isOptionGroupDisabled(item) || isLockedByStandaloneSymbol(item) || isAreaSelected;

  const pressItem = async (item: ToolPaletteItemType, skipAttributeCheck = false) => {
    if (isItemDisabled(item)) return;
    const fieldNames = fieldNamesOf(item);
    //属性が未選択のまま描き始めないよう、先に選んでもらう（選び終えたらこの道具を有効にする）
    if (
      !skipAttributeCheck &&
      fieldNames === undefined &&
      item.eraser === undefined &&
      item.subTool !== 'ERASER' &&
      needsAttributes
    ) {
      setPendingItem(item);
      setPickerFields(paletteFieldNames);
      return;
    }
    if (fieldNames !== undefined) {
      //属性は描き方を変えない。選択肢から選び直すだけ
      setPickerFields(fieldNames);
      return;
    }
    if (item.options !== undefined) {
      //行動範囲・行動位置はまとめたボタン。中の道具を選んでから持ち替える
      setPickerOptions(item.options);
      return;
    }
    if (isItemActive(item)) {
      //有効中の再タップは解除（編集選択中は解除しない。抜けるのはキャンセルで）
      if (item.eraser !== undefined) selectMapMemoTool(undefined);
      else if (!isSelectedDraw) selectDrawTool(currentDrawTool);
      return;
    }
    if (item.eraser !== undefined) {
      //消しゴムはメモのツールとして動き、手書きセッションは解除される。描きかけがあれば確認する
      if (isEditingDraw || isEditingObject) {
        const ret = await ConfirmAsync(t('Home.confirm.discard'));
        if (!ret) return;
      }
      selectMapMemoTool(item.eraser);
      return;
    }
    if (eraserActive) selectMapMemoTool(undefined);
    if (!handwritingActive) {
      if (isPolygon) {
        setPolygonTool('HANDWRITING_POLYGON');
        selectDrawTool('HANDWRITING_POLYGON');
      } else {
        setLineTool('HANDWRITING_LINE');
        selectDrawTool('HANDWRITING_LINE');
      }
    }
    if (item.subTool !== undefined) setHandwritingSubTool(item.subTool);
    if (item.penWidth !== undefined) setPenWidth(item.penWidth);
    if (item.arrowStyle !== undefined) setArrowStyle(item.arrowStyle);
    if (item.color !== undefined) {
      const { hue, sat, val, alpha } = item.color;
      selectPenColor(hue, sat, val, alpha);
    }
  };

  const styles = StyleSheet.create({
    button: {
      alignSelf: 'flex-start',
      marginTop: 2,
      width: 40,
    },
  });

  //属性ボタンは今選んでいる値を表示する。まとめたボタンは代表（先頭＝色を決める属性）を出す
  const fieldButtonProps = (fieldNames: string[], item: ToolPaletteItemType) => {
    const fieldName = fieldNames[0];
    const value = fieldValueOf(fieldName);
    const options = editingLayer === undefined ? [] : getFieldOptions(editingLayer, fieldName);
    const selected = options.find((option) => option.fieldValue === value);
    return {
      //アイコンはパレット定義のものを使い、色分けに使う属性は選んだ値の色で塗る。
      //半透明の区分色がボタンの青と紛れないよう、白い台座に載せて凡例と同じ見え方にする。
      //未選択（白アイコン）のまま台座に載せると白に白で見えなくなるので、色があるときだけ
      icon: item.icon,
      color: selected?.colorHex ?? COLOR.WHITE,
      label: selected?.label ?? item.label,
      iconBackgroundColor: selected?.colorHex === undefined ? undefined : COLOR.WHITE,
    };
  };

  //道具をまとめたボタンは、今選んでいる道具のアイコンを出す
  const optionButtonProps = (item: ToolPaletteItemType) => {
    const selected = item.options?.find((option) => option.subTool === handwritingSubTool);
    const active = handwritingActive && selected !== undefined;
    //ボタンは幅40pxなので、長い名前は短縮名を使う（一覧では正式名を出す）
    return {
      icon: active ? selected!.icon : item.icon,
      label: active ? (selected!.shortLabel ?? selected!.label) : item.label,
    };
  };

  return (
    <>
      {items.map((item) => {
        const fieldNames = fieldNamesOf(item);
        const buttonProps: { icon: string; color: string; label: string; iconBackgroundColor?: string } =
          fieldNames !== undefined
            ? fieldButtonProps(fieldNames, item)
            : item.options !== undefined
            ? { ...optionButtonProps(item), color: COLOR.WHITE }
            : { icon: item.icon, color: itemColor(item) ?? COLOR.WHITE, label: item.label };
        //長い区分名でもボタン幅（40px）に収まるよう文字サイズを縮める。それでも溢れる分は末尾を省略
        const labelFontSize = Math.min(9, Math.max(6, 38 / buttonProps.label.length));
        return (
          <View key={item.id} style={styles.button}>
            <Button
              testID={`home-palette-${item.id}`}
              // @ts-ignore アイコン名はパレット定義が持つ
              name={buttonProps.icon}
              //値ごとに色を変えるパレットは、どの色で描くのかをアイコンの色で示す
              color={buttonProps.color}
              iconBackgroundColor={buttonProps.iconBackgroundColor}
              disabled={isItemDisabled(item)}
              //地図移動へ持ち替え中は、選択中の道具を赤ではなく「一時停止中」の見た目にする
              {...toolButtonStyle({
                disabled: isItemDisabled(item),
                active: isItemActive(item) && currentDrawTool !== 'MOVE',
                paused: isItemActive(item) && currentDrawTool === 'MOVE',
              })}
              borderRadius={10}
              onPress={() => pressItem(item)}
              labelText={buttonProps.label}
              labelFontSize={labelFontSize}
              labelNumberOfLines={1}
            />
          </View>
        );
      })}

      {/* 属性の選択肢。複数あればタブで切り替える。色分けに使うフィールドは色も決められる */}
      <HomeModalCategoryPicker
        visible={pickerFields !== undefined}
        fields={pickerFields ?? []}
        optionsOf={(fieldName: string) => (editingLayer === undefined ? [] : getFieldOptions(editingLayer, fieldName))}
        isColorField={isColorField}
        withCode={(fieldName: string) => {
          if (editingLayer === undefined) return false;
          const field = editingLayer.field.find((f) => f.name === fieldName);
          return field !== undefined && resolveCodeField(editingLayer, field) !== undefined;
        }}
        select={(values: { [fieldName: string]: string }) => {
          selectFieldValues(values);
          //属性が未選択のまま押した道具があれば、選び終えたところで有効にする
          const next = pendingItem;
          setPendingItem(undefined);
          if (next !== undefined) pressItem(next, true);
          //ツールボタン（追加・手書き）から来た場合も、選び終えたところでそのツールを有効にする
          const nextTool = pendingPaletteDrawTool;
          if (nextTool !== undefined) {
            setPendingPaletteDrawTool(undefined);
            selectDrawTool(nextTool);
          }
        }}
        add={addFieldValue}
        update={updateFieldValue}
        remove={deleteFieldValue}
        close={() => {
          setPendingItem(undefined);
          setPendingPaletteDrawTool(undefined);
          setPickerFields(undefined);
        }}
      />

      {/* 記号を置いた直後に選ぶ詳細（とまり詳細・誇示詳細など）。
          記号だけでは中身が分からないので、その場で1タップ入れてもらう。
          選ばずに閉じれば詳細なしのまま保存される */}
      <HomeModalCategoryPicker
        visible={symbolDetailField !== undefined}
        fields={symbolDetailField === undefined ? [] : [symbolDetailField]}
        optionsOf={(fieldName: string) => (editingLayer === undefined ? [] : getFieldOptions(editingLayer, fieldName))}
        isColorField={isColorField}
        withCode={(fieldName: string) => {
          if (editingLayer === undefined) return false;
          const field = editingLayer.field.find((f) => f.name === fieldName);
          return field !== undefined && resolveCodeField(editingLayer, field) !== undefined;
        }}
        select={(values: { [fieldName: string]: string }) =>
          selectSymbolDetail(symbolDetailField === undefined ? undefined : values[symbolDetailField])
        }
        add={addFieldValue}
        update={updateFieldValue}
        remove={deleteFieldValue}
        close={() => selectSymbolDetail(undefined)}
      />

      {/* 行動範囲・行動位置の道具。選ぶとその道具に持ち替える */}
      <HomeModalSubToolPicker
        visible={pickerOptions !== undefined}
        items={pickerOptions ?? []}
        selectedSubTool={handwritingActive ? handwritingSubTool : undefined}
        select={(option: ToolPaletteItemType) => {
          setPickerOptions(undefined);
          //描いている途中で今の道具を選び直しただけなら、解除（＝描きかけの破棄）とみなさない。
          //地図移動へ持ち替えている間は、選び直しで元の道具へ戻す
          if (currentDrawTool !== 'MOVE' && isItemActive(option) && (isEditingDraw || isEditingObject)) return;
          pressItem(option);
        }}
        close={() => setPickerOptions(undefined)}
      />
    </>
  );
});
