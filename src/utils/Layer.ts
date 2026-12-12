import { cloneDeep } from 'lodash';
import { COLOR } from '../constants/AppConstants';
import { t } from '../i18n/config';
import { RecordType, LayerType, ColorStyle, FieldType, FormatType, LocationType } from '../types';
import { ulid } from 'ulid';
import { getUserColor, hex2rgba } from './Color';
import dayjs from '../i18n/dayjs';
import { TRACK_LAYER_ID } from '../modules/layers';

/**
 * 軌跡をFIX/FLOATの品質色で塗り分けるか。軌跡レイヤのカラータイプ「測位品質」で切り替える。
 * レイヤ未作成（初回の記録中）は単色扱い
 */
export const isGnssQualityColored = (layer: LayerType | undefined): boolean =>
  layer?.id === TRACK_LAYER_ID && layer.colorStyle.colorType === 'GNSS_QUALITY';

/** 記録中の軌跡（レイヤデータになる前）も軌跡レイヤの設定に従う */
export const isTrackGnssQualityColored = (layers: LayerType[]): boolean =>
  isGnssQualityColored(layers.find((layer) => layer.id === TRACK_LAYER_ID));

/**
 * 外部GNSS受信機で記録した軌跡を初めて保存するとき、単色のままの軌跡レイヤを「測位品質」へ切り替える。
 * 以前は品質色を常に重ねていたため、その見た目を引き継ぐ。切り替えないときはundefined
 */
export const toGnssQualityColorLayer = (layer: LayerType, locations: LocationType[]): LayerType | undefined => {
  if (layer.id !== TRACK_LAYER_ID || layer.colorStyle.colorType !== 'SINGLE') return undefined;
  if (!locations.some((location) => location.fixQuality !== undefined)) return undefined;
  return { ...layer, colorStyle: { ...layer.colorStyle, colorType: 'GNSS_QUALITY' } };
};

/**
 * レイヤの色分けを「個別（ストロークごとの_strokeColor）」へ切り替える。
 * 元の色分けフィールドとラベルはcolorStyleへ退避し、戻したときに復元できるようにする。
 * ストロークごとにラベルが出ると描画の邪魔になるのでラベルは非表示にする
 */
export const toIndividualColorLayer = (layer: LayerType): LayerType => ({
  ...layer,
  label: '',
  colorStyle: {
    ...layer.colorStyle,
    colorType: 'INDIVIDUAL' as const,
    fieldName: '__CUSTOM',
    customFieldValue: '_strokeColor',
    savedFieldName: layer.colorStyle.savedFieldName ?? layer.colorStyle.fieldName,
    savedCustomFieldValue: layer.colorStyle.savedCustomFieldValue ?? layer.colorStyle.customFieldValue,
    savedLabel: layer.colorStyle.savedLabel ?? layer.label,
  },
});

/**
 * 色分け「個別」から元の設定へ戻す。退避してある色分けフィールドとラベルを復元し、単色にする
 */
export const restoreColorStyleFromIndividual = (layer: LayerType): LayerType => {
  const { savedFieldName, savedCustomFieldValue, savedLabel, ...rest } = layer.colorStyle;
  return {
    ...layer,
    label: savedLabel ?? layer.label,
    colorStyle: {
      ...rest,
      colorType: 'SINGLE' as const,
      fieldName: savedFieldName ?? rest.fieldName,
      customFieldValue: savedCustomFieldValue ?? rest.customFieldValue,
    },
  };
};

/**
 * 編集したcolorStyleをレイヤに反映する。
 * 「個別」にした際に退避したラベルは、カラータイプが戻された時点で復元する
 * （色分けフィールドの復元はuseFeatureStyle側で行う）。
 */
export const applyColorStyle = (layer: LayerType, colorStyle: ColorStyle): LayerType => {
  if (colorStyle.savedLabel === undefined || colorStyle.colorType === 'INDIVIDUAL') {
    return { ...layer, colorStyle };
  }
  const { savedLabel, ...restored } = colorStyle;
  return { ...layer, colorStyle: restored, label: savedLabel };
};

/**
 * 属性の削除・名前の変更をレイヤ内の名前参照（ラベル・色分け・並び替え）へ反映する。
 * - 削除した属性を指すラベルは解除し、色分けは単色に戻す（消えた名前を別の属性へ付け直すと、
 *   無関係な属性で色分けされてしまうため）
 * - 名前を変えた属性への参照は新しい名前へ付け替える。入れ替え（A→B, B→A）でも崩れないよう対応表で一度に置き換える
 * 保存済みのレイヤ（original）から変わっていない参照は変更前の名前で書かれているので対応表で解決し、
 * 編集中に設定し直した参照はすでに新しい名前なので、今ある属性かどうかだけを見る。
 * レコードの値は属性名をキーに持つため、データ側の付け替えはrenameRecordFieldsで行う。
 */
export const updateFieldReferences = (
  layer: LayerType,
  original: LayerType | undefined,
  deleted: Set<string>,
  renames: Map<string, string>
): LayerType => {
  if (original === undefined || (deleted.size === 0 && renames.size === 0)) return layer;
  const currentNames = new Set(layer.field.map(({ name }) => name));
  //参照先の今の名前。消えた属性ならundefined
  const resolve = (name: string, edited: boolean) =>
    edited ? (currentNames.has(name) ? name : undefined) : deleted.has(name) ? undefined : renames.get(name) ?? name;
  //「名前|名前」形式。どれか1つでも消えていればundefined
  const resolveList = (value: string, edited: boolean) => {
    const names = value.split('|').map((part) => resolve(part.trim(), edited));
    return names.some((n) => n === undefined) ? undefined : names.join('|');
  };
  //カスタムラベルの引用符付き部分は固定文字なので一致しない。消えた属性は空欄で表示されるだけなので残す
  const renameList = (value: string) =>
    value
      .split('|')
      .map((part) => {
        const to = renames.get(part.trim());
        return to !== undefined ? part.replace(part.trim(), to) : part;
      })
      .join('|');
  //ラベルの''（なし）とカスタムは属性名ではない
  const resolveLabel = (label: string, edited: boolean) =>
    label === '' || label === t('common.custom') ? label : resolve(label, edited) ?? '';

  //未設定の項目はundefinedのキーを作らない（Firestoreへの保存で弾かれるため）
  const newLayer = cloneDeep(layer);
  const { colorStyle } = newLayer;
  const originalStyle = original.colorStyle;

  newLayer.label = resolveLabel(layer.label, layer.label !== original.label);
  if (colorStyle.savedLabel !== undefined)
    colorStyle.savedLabel = resolveLabel(colorStyle.savedLabel, colorStyle.savedLabel !== originalStyle.savedLabel);
  if (layer.customLabel !== undefined && layer.customLabel === original.customLabel)
    newLayer.customLabel = renameList(layer.customLabel);
  if (layer.sortedName !== undefined && layer.sortedName === original.sortedName) {
    if (deleted.has(layer.sortedName)) {
      //消えた列のソートが残ると、並べ替えないのにソート中の扱いになってドラッグもできなくなる
      delete newLayer.sortedName;
      newLayer.sortedOrder = 'UNSORTED';
    } else {
      newLayer.sortedName = renames.get(layer.sortedName) ?? layer.sortedName;
    }
  }

  //色分けの参照先。__CUSTOMは複数の属性を「|」でつないだもの
  const resolveColorField = (fieldName: string, customFieldValue: string, edited: boolean) => {
    if (fieldName !== '__CUSTOM') {
      const resolved = resolve(fieldName, edited);
      return resolved === undefined ? undefined : { fieldName: resolved, customFieldValue };
    }
    const resolved = resolveList(customFieldValue, edited);
    return resolved === undefined ? undefined : { fieldName, customFieldValue: resolved };
  };

  //「個別」はストローク自身の色（_strokeColor、属性一覧には無い）を参照する固定運用なので対象外
  if (colorStyle.colorType === 'CATEGORIZED') {
    const edited =
      colorStyle.fieldName !== originalStyle.fieldName ||
      colorStyle.customFieldValue !== originalStyle.customFieldValue;
    const resolved = resolveColorField(colorStyle.fieldName, colorStyle.customFieldValue, edited);
    if (resolved === undefined) {
      colorStyle.colorType = 'SINGLE';
      colorStyle.fieldName = '';
      colorStyle.customFieldValue = '';
      colorStyle.colorList = [];
    } else {
      colorStyle.fieldName = resolved.fieldName;
      colorStyle.customFieldValue = resolved.customFieldValue;
    }
  } else if (
    colorStyle.fieldName === originalStyle.fieldName &&
    colorStyle.customFieldValue === originalStyle.customFieldValue
  ) {
    //単色などでは使わないが、カラータイプを戻したときに備えて名前だけ付け替えておく
    colorStyle.fieldName = renames.get(colorStyle.fieldName) ?? colorStyle.fieldName;
    colorStyle.customFieldValue = renameList(colorStyle.customFieldValue);
  }
  //「個別」へ切り替える前の色分け。戻したときに消えた属性で色分けされないよう、ここも解除する
  if (colorStyle.savedFieldName !== undefined) {
    const edited =
      colorStyle.savedFieldName !== originalStyle.savedFieldName ||
      colorStyle.savedCustomFieldValue !== originalStyle.savedCustomFieldValue;
    const resolved = resolveColorField(colorStyle.savedFieldName, colorStyle.savedCustomFieldValue ?? '', edited);
    colorStyle.savedFieldName = resolved?.fieldName ?? '';
    if (colorStyle.savedCustomFieldValue !== undefined)
      colorStyle.savedCustomFieldValue = resolved?.customFieldValue ?? '';
  }
  return newLayer;
};

/**
 * 既存の属性のうち、名前か型を変えたものの名前（変更前の名前）を返す。追加・削除・選択肢だけの変更は含めない。
 * 共有プロジェクトでは保存時に手元のデータだけが移行され、メンバーのクラウドデータは移行されないため、
 * 保存前の警告に使う（同期監査 M12）
 */
export const getRenamedOrRetypedFieldNames = (initialFields: FieldType[], updatedFields: FieldType[]): string[] =>
  initialFields.flatMap((before) => {
    const after = updatedFields.find((f) => f.id === before.id);
    if (after === undefined) return [];
    return after.name !== before.name || after.format !== before.format ? [before.name] : [];
  });

/**
 * 属性名の変更に合わせてレコードの値のキーを付け替える（元の値を読み切ってから書くので入れ替えにも対応）
 */
export const renameRecordFields = (field: RecordType['field'], renames: Map<string, string>): RecordType['field'] => {
  const renamed = { ...field };
  renames.forEach((_, from) => delete renamed[from]);
  renames.forEach((to, from) => {
    if (from in field) renamed[to] = field[from];
  });
  return renamed;
};

/**
 * 線の太さを決める。
 * ストロークごとの太さ（_strokeWidth）は色分けが「個別」のレイヤでのみ使う。
 * それ以外のスタイルではレイヤ一律の太さ（デフォルト）に従う。
 */
export const getLineWidth = (layer: LayerType, feature: RecordType): number => {
  //エクスポート済みGeoJSONの再インポートでは_strokeWidthが空文字のことがあるため、数値のみ採用する
  if (layer.colorStyle.colorType === 'INDIVIDUAL' && typeof feature.field._strokeWidth === 'number') {
    return feature.field._strokeWidth;
  }
  return layer.colorStyle.lineWidth ?? 1.5;
};

/**
 * ズームに応じた線の太さ。
 * _zoomはマップメモが描画時に記録したズームレベル。描画時よりズームアウトした場合のみ
 * 2^(zoom - _zoom)倍で地理的に縮小し、ズームアウトで線が地図を覆い尽くすのを防ぐ。
 * ズームイン側は画面上の太さを維持する。
 * _zoomを持たない旧レコードやマップメモ以外のレコードは常に固定幅。
 */
export const getLineWidthAtZoom = (layer: LayerType, feature: RecordType, zoom: number): number => {
  const width = getLineWidth(layer, feature);
  //レイヤ一律の太さ（個別以外）はズーム連動させない
  if (layer.colorStyle.colorType !== 'INDIVIDUAL') return width;
  const drawnZoom = feature.field._zoom;
  if (typeof drawnZoom !== 'number' || drawnZoom <= 0) return width;
  if (zoom >= drawnZoom) return width;
  return width * 2 ** (zoom - drawnZoom);
};

//行動記号（スタンプ・ブラシ）の基準。どのズームで描いても基準ズームでの大きさを基準にする。
//大きさを変えたいときはSYMBOL_BASE_SIZE_PXだけを変える（プレビューと保存後の両方に効く）
export const SYMBOL_BASE_SIZE_PX = 26;
export const SYMBOL_BASE_ZOOM = 14;

/**
 * ズームに応じたマップメモ記号（スタンプ・ブラシ）の縮小率。
 * 基準ズームより引いたときだけ2^(zoom - 基準)倍に縮小し、寄ったときは1倍（画面上の大きさを保つ）。
 * 描画時のズーム（_zoom）ではなく基準ズームで揃えるので、どのズームで描いても同じ大きさになる。
 */
export const getMapMemoSymbolScaleAtZoom = (zoom: number): number =>
  zoom >= SYMBOL_BASE_ZOOM ? 1 : 2 ** (zoom - SYMBOL_BASE_ZOOM);

export const getColor = (layer: LayerType, feature: RecordType) => {
  //colorは以前はhexで保存していたが、rgbaで保存するように変更したため、hexの場合はrgbaに変換する。
  //rgbaになっている場合は、hex2rgbaの中でレイヤの透過率を反映する。
  const colorStyle = layer.colorStyle;

  let color = COLOR.WHITE;
  //測位品質の線そのものは単色。FIX/FLOAT区間の品質色は描画側で上に重ねる
  if (colorStyle.colorType === 'SINGLE' || colorStyle.colorType === 'GNSS_QUALITY') {
    color = hex2rgba(colorStyle.color);
  } else if (colorStyle.colorType === 'CATEGORIZED') {
    //未設定（列を後から追加したレコードなど）は空欄のカテゴリに一致させる
    if (colorStyle.fieldName === '__CUSTOM') {
      const fieldNames = colorStyle.customFieldValue.split('|');
      const customValue = fieldNames.map((name) => feature.field[name] ?? '').join('|');
      const colorObj = colorStyle.colorList.find(({ value }) => value === customValue);
      color = colorObj ? hex2rgba(colorObj.color) : 'rgba(0,0,0,0)';
    } else {
      const fieldValue = feature.field[colorStyle.fieldName] ?? '';
      const colorObj = colorStyle.colorList.find(({ value }) => value === fieldValue);
      color = colorObj ? hex2rgba(colorObj.color) : 'rgba(0,0,0,0)';
    }
  } else if (colorStyle.colorType === 'INDIVIDUAL') {
    const individualColorField =
      layer.colorStyle.fieldName === '__CUSTOM' ? layer.colorStyle.customFieldValue : layer.colorStyle.fieldName;
    color = (feature.field[individualColorField] as string) ?? 'rgba(0,0,0,1)';
  } else if (colorStyle.colorType === 'USER') {
    const colorObj = colorStyle.colorList.find(({ value }) => value === feature.displayName);
    // colorListに無いユーザー（色設定後に参加したメンバー等）は透明で見えなくなるため、
    // displayNameから決定的に生成した色でフォールバックする（全端末で同じ色になる）
    color = colorObj
      ? hex2rgba(colorObj.color)
      : feature.displayName
      ? getUserColor(feature.displayName)
      : 'rgba(0,0,0,0)';
  }
  return color;
};

// maplibreのスタイル式（['match', ['get', 'x'], ...] のような入れ子の配列）か、色の文字列
type ColorRuleExpression = (string | number | undefined | ColorRuleExpression)[];

export function getColorRule(layer_: LayerType, displayName?: string) {
  let colorRule: string | ColorRuleExpression | undefined;
  //const colorStyle = layer_.colorStyle;
  const colorType = layer_.colorStyle.colorType;
  const fieldName = layer_.colorStyle.fieldName;
  const colorList = layer_.colorStyle.colorList;
  const customFieldValue = layer_.colorStyle.customFieldValue;
  const color = layer_.colorStyle.color;
  if (colorType === 'SINGLE' || colorType === 'GNSS_QUALITY') {
    colorRule = hex2rgba(color) ?? 'rgba(255,0,0,0)';
  } else if (colorType === 'CATEGORIZED') {
    if (fieldName === '__CUSTOM') {
      const fieldNames = customFieldValue.split('|');
      const defaultColor = 'rgba(0,0,0,0)';
      const conditionalColors = colorList
        .map(({ value, color: c }) => {
          const colorValue = hex2rgba(c) ?? defaultColor;
          return [value + '|', colorValue];
        })
        .flat();
      //値が無い項目はnullになりconcatで評価できないため、空文字に置き換える
      const field = fieldNames.map((f) => [['coalesce', ['get', f], ''], '|']).flat();
      colorRule = ['match', ['concat', ...field], ...conditionalColors, defaultColor];
    } else {
      const defaultColor = 'rgba(0,0,0,0)';

      const conditionalColors = colorList
        .map(({ value, color: c }) => {
          const colorValue = hex2rgba(c) ?? defaultColor;
          return [value, colorValue];
        })
        .flat();
      //未設定（列を後から追加したレコードなど）は空欄のカテゴリに一致させる
      colorRule = ['match', ['coalesce', ['get', fieldName], ''], ...conditionalColors, defaultColor];
    }
  } else if (colorType === 'INDIVIDUAL') {
    const individualColorField =
      layer_.colorStyle.fieldName === '__CUSTOM' ? layer_.colorStyle.customFieldValue : layer_.colorStyle.fieldName;
    colorRule = [
      'coalesce',
      layer_.colorStyle.colorType === 'INDIVIDUAL' ? ['get', individualColorField] : 'rgba(0,0,0,1)',
      'rgba(0,0,0,1)',
    ];
  } else if (colorType === 'USER') {
    // colorListに無いユーザーは決定的な色でフォールバックする（getColorのUSER分岐と同じ扱い）
    const defaultColor = displayName ? getUserColor(displayName) : 'rgba(0,0,0,0)';
    const colorObj = colorList.find(({ value }) => value === displayName);
    colorRule = colorObj !== undefined ? hex2rgba(colorObj.color) ?? defaultColor : defaultColor;
  }
  return colorRule;
}

export const getPhotoFields = (layer: LayerType) => {
  return layer.field.filter((f) => f.format === 'PHOTO');
};

/**
 * コードの入れ先にできる形式。コードは数字でも文字列でもありうるので、数値型も許す
 */
export const isCodeTargetFormat = (format: FormatType) =>
  format === 'STRING' || format === 'STRING_MULTI' || format === 'INTEGER' || format === 'DECIMAL';

/**
 * コードの入れ先を決められる形式か。CHECKは複数選択でコードが1つに定まらないので含めない
 */
export const hasCodeLink = (format: FormatType) => format === 'LIST' || format === 'RADIO';

/**
 * 選択肢フィールドに紐づく「コードの入れ先」フィールドを返す。
 * 種名と種コード、区分と区分コードのように、選んだ文字列とは別に符号を残したいときに使う。
 * 連動先が消えた・形式が変わった場合はundefinedを返して黙って無効にする（保存時にcheckLayerInputsで気づける）
 */
export const resolveCodeField = (layer: LayerType, field: FieldType): FieldType | undefined => {
  if (!hasCodeLink(field.format)) return undefined;
  if (field.codeFieldId === undefined || field.codeFieldId === '') return undefined;
  if (field.codeFieldId === field.id) return undefined;
  const codeField = layer.field.find((f) => f.id === field.codeFieldId);
  if (codeField === undefined || !isCodeTargetFormat(codeField.format)) return undefined;
  return codeField;
};

/**
 * 選択肢のコード（customFieldValue）を、入れ先の形式に合わせた値にする。
 * コードが無い選択肢・「その他」は空値にする（前のコードが残ると表記と実体が食い違うため）
 */
export const toCodeFieldValue = (code: string | undefined, format: FormatType): string | number => {
  const value = code ?? '';
  if (format === 'INTEGER') {
    const num = parseInt(value, 10);
    return isNaN(num) ? 0 : num;
  }
  if (format === 'DECIMAL') {
    const num = parseFloat(value);
    return isNaN(num) ? 0 : num;
  }
  return value;
};

/**
 * 値設定の画面で入れた数値の既定値。数値にならない（空欄や「abc」）ときは既定値なしにする。
 * NaNを既定値にすると、そのセッションで作る記録にNaNが入り、データ編集で保存できなくなる
 */
export const parseNumberDefaultValue = (value: string, format: 'INTEGER' | 'DECIMAL'): number | undefined => {
  const parsed = format === 'INTEGER' ? parseInt(value, 10) : parseFloat(value);
  return Number.isFinite(parsed) ? parsed : undefined;
};

/**
 * 属性の形式を変えたときに、既定値を新しい形式で使えるなら残し、使えないなら外す。
 * 形式に合わない既定値が残ると、作図で作る記録に不正な値が入り、データ編集で保存できなくなる。
 * 既定値を入れる欄の無い形式（TIMESTRINGなど）では利用者が消すこともできない
 */
export const adaptDefaultValueToFormat = (
  value: string | number | undefined,
  from: FormatType,
  to: FormatType,
  options?: {
    list?: { value: string }[];
    //保存済みのレイヤでの形式と既定値。形式を行き来して元へ戻したとき、途中で外れた既定値を戻すため
    saved?: { format: FormatType; defaultValue?: string | number };
  }
): string | number | undefined => {
  if (from === to) return value;
  const text = String(value ?? '').trim();
  const adapted = (() => {
    if (value === undefined) return undefined;
    switch (to) {
      case 'STRING':
      case 'STRING_MULTI':
        return value;
      case 'INTEGER':
        return /^[+-]?\d+$/.test(text) ? parseInt(text, 10) : undefined;
      case 'DECIMAL':
        return /^[+-]?\d+(?:\.\d+)?$/.test(text) ? parseFloat(text) : undefined;
      case 'LIST':
      case 'RADIO':
        //選択肢の既定値（区分パレットで選んだ区分など）は選択肢の形式どうしか、選択肢にある値なら引き継ぐ
        if (from === 'LIST' || from === 'RADIO') return value;
        return options?.list?.some((item) => item.value === String(value)) ? value : undefined;
      default:
        return undefined;
    }
  })();
  if (adapted !== undefined) return adapted;
  const saved = options?.saved;
  return saved !== undefined && saved.format === to ? saved.defaultValue : undefined;
};

export const checkLayerInputs = (layer: LayerType) => {
  if (layer.name === '') {
    return { isOK: false, message: t('utils.Layer.message.inputLayerName') };
  }
  if (layer.field.find(({ name }) => name === '')) {
    return { isOK: false, message: t('utils.Layer.message.inputFieldName') };
  }
  if (layer.field.find(({ name }) => name === '_id')) {
    return { isOK: false, message: t('utils.Layer.message._id') };
  }
  //値は属性名をキーに持つので、同じ名前が並ぶと値を取り合って上書きしてしまう
  const duplicateField = layer.field.find((f, i) => layer.field.findIndex(({ name }) => name === f.name) !== i);
  if (duplicateField !== undefined) {
    return { isOK: false, message: t('utils.Layer.message.duplicateFieldName', { name: duplicateField.name }) };
  }
  if (layer.field.find((f) => f.format === 'LIST' && f.list === undefined)) {
    //console.log(layer);
    return { isOK: false, message: t('utils.Layer.message.inputListItem') };
  }
  if (
    layer.field.find(
      (f) =>
        f.format === 'LIST' &&
        f.list !== undefined &&
        f.list.find((l) => l.isOther) &&
        f.list.find((l) => !l.isOther && l.value === '')
    )
  ) {
    return { isOK: false, message: t('utils.Layer.message.listItemsWarning') };
  }
  if (layer.field.find((f) => f.format === 'RADIO' && f.list === undefined)) {
    return { isOK: false, message: t('utils.Layer.message.inputRadioItem') };
  }
  if (layer.field.find((f) => f.format === 'CHECK' && f.list === undefined)) {
    return { isOK: false, message: t('utils.Layer.message.inputCheckItem') };
  }
  if (layer.field.find((f) => f.format === 'TABLE' && f.list === undefined)) {
    return { isOK: false, message: t('utils.Layer.message.inputTableItem') };
  }
  if (layer.field.find((f) => f.format === 'LISTTABLE' && f.list === undefined)) {
    return { isOK: false, message: t('utils.Layer.message.inputListTableItem') };
  }
  //選択肢とコードの重複チェック。同じ名前・同じコードが並ぶと、どれを選んだのか区別できない。
  //空欄は入力途中のこともあるので対象外（「その他」と空欄の組み合わせは上で弾いている）
  for (const f of layer.field) {
    if (f.list === undefined) continue;
    if (f.format !== 'LIST' && f.format !== 'RADIO' && f.format !== 'CHECK') continue;
    const values = f.list.filter((l) => !l.isOther && l.value !== '').map((l) => l.value);
    if (new Set(values).size !== values.length) {
      return { isOK: false, message: `${t('utils.Layer.message.duplicateListValue')}: ${f.name}` };
    }
    //コードを持てるのは選択肢から1つ選ぶ形式だけ
    if (!hasCodeLink(f.format)) continue;
    const codes = f.list.filter((l) => !l.isOther && (l.customFieldValue ?? '') !== '').map((l) => l.customFieldValue);
    if (new Set(codes).size !== codes.length) {
      return { isOK: false, message: `${t('utils.Layer.message.duplicateListCode')}: ${f.name}` };
    }
  }

  //コードの入れ先の検証。壊れたまま保存すると、描いてもコードが入らない理由が分からなくなる
  const codeTargetIds: string[] = [];
  for (const f of layer.field) {
    if (f.codeFieldId === undefined || f.codeFieldId === '') continue;
    const codeField = layer.field.find((c) => c.id === f.codeFieldId);
    if (
      !hasCodeLink(f.format) ||
      f.codeFieldId === f.id ||
      codeField === undefined ||
      !isCodeTargetFormat(codeField.format)
    ) {
      return { isOK: false, message: t('utils.Layer.message.invalidCodeField') };
    }
    if (codeTargetIds.includes(f.codeFieldId)) {
      return { isOK: false, message: t('utils.Layer.message.duplicateCodeField') };
    }
    codeTargetIds.push(f.codeFieldId);
  }

  //重複チェック
  const duplicateCleanedField = Array.from(new Set(layer.field.map(({ name }) => name)));
  if (layer.field.length !== duplicateCleanedField.length) {
    return { isOK: false, message: t('utils.Layer.message.duplicateFieldName') };
  }

  return { isOK: true, message: '' };
};

export const getTargetLayers = (
  layers: LayerType[],
  uploadType: 'All' | 'PublicAndPrivate' | 'Common' | 'Template'
) => {
  let withCommonData = false;
  let withPublicData = false;
  let withPrivateData = false;
  switch (uploadType) {
    case 'All':
      withCommonData = true;
      withPublicData = true;
      withPrivateData = true;
      break;
    case 'PublicAndPrivate':
      withPublicData = true;
      withPrivateData = true;
      break;
    case 'Common':
      withCommonData = true;
      break;
    case 'Template':
      withPublicData = true;
      withPrivateData = true;
      break;
  }

  const targetLayers = layers.filter((layer) => {
    const result =
      (withCommonData && layer.permission === 'COMMON') ||
      (withPublicData && layer.permission === 'PUBLIC') ||
      (withPrivateData && layer.permission === 'PRIVATE');
    //console.log(result, layer.name, layer.permission);
    return result;
  });
  return targetLayers;
};

export function changeLayerId(layer: LayerType) {
  const newLayer = cloneDeep(layer);
  newLayer.active = false;
  newLayer.id = ulid();
  newLayer.groupId = undefined;
  newLayer.expanded = undefined;
  newLayer.sortedName = undefined;
  newLayer.sortedOrder = undefined;
  
  // dictionaryFieldIdの初期化
  let newDictionaryFieldId: string | undefined;
  const oldDictionaryFieldId = newLayer.dictionaryFieldId;
  newLayer.dictionaryFieldId = undefined;

  //コードの入れ先は他のフィールドのidを指すので、採番が全部終わってから付け替える
  const oldCodeFieldIds = newLayer.field.map((f) => f.codeFieldId);

  const fieldIdMap: { [key: string]: string } = {};
  newLayer.field.forEach((f) => {
    const newId = ulid();
    fieldIdMap[f.id] = newId;

    // 元のdictionaryFieldIdと一致する場合は、新しいIDを記録（辞書型・動的辞書型のみ有効）
    if (oldDictionaryFieldId === f.id && (f.format === 'STRING_DICTIONARY' || f.format === 'STRING_DYNAMIC')) {
      newDictionaryFieldId = newId;
    }

    f.id = newId;
    // 辞書型・動的辞書型以外に残留したuseDictionaryAddは無効なので解除する
    if (f.format !== 'STRING_DICTIONARY' && f.format !== 'STRING_DYNAMIC' && f.useDictionaryAdd) {
      f.useDictionaryAdd = false;
    }
  });

  newLayer.field.forEach((f, i) => {
    const oldCodeFieldId = oldCodeFieldIds[i];
    f.codeFieldId = oldCodeFieldId === undefined ? undefined : fieldIdMap[oldCodeFieldId];
  });

  // useDictionaryAddがtrueの辞書型・動的辞書型フィールドがある場合、そのIDをdictionaryFieldIdに設定
  const dictionaryField = newLayer.field.find(
    (f) => f.useDictionaryAdd && (f.format === 'STRING_DICTIONARY' || f.format === 'STRING_DYNAMIC')
  );
  if (dictionaryField) {
    newLayer.dictionaryFieldId = dictionaryField.id;
  } else if (newDictionaryFieldId) {
    // 元のdictionaryFieldIdがあった場合は、新しいIDに更新
    newLayer.dictionaryFieldId = newDictionaryFieldId;
  }
  
  //新旧のレイヤーIDの対応と、新旧のフィールドIDの対応を保存する
  return {
    layer: newLayer,
    layerIdMap: { [layer.id]: newLayer.id },
    fieldIdMap: fieldIdMap,
  };
}

export const isLayerType = (value: unknown): value is LayerType => {
  if (value === null || typeof value !== 'object') return false;
  const object = value as Record<string, unknown>;
  return (
    typeof object.id === 'string' &&
    typeof object.name === 'string' &&
    typeof object.type === 'string' &&
    typeof object.permission === 'string' &&
    typeof object.colorStyle === 'object' && // You may want to perform a deeper check here
    typeof object.label === 'string' &&
    (object.customLabel === undefined || typeof object.customLabel === 'string') &&
    typeof object.visible === 'boolean' &&
    typeof object.active === 'boolean' &&
    Array.isArray(object.field)
  ); // You may want to perform a deeper check here
};

export function generateLabel(layer: LayerType, feature: RecordType) {
  return layer.label === t('common.custom')
    ? layer.customLabel
        ?.split('|')
        .map((f) => {
          const fieldName = f.trim(); // Remove leading and trailing whitespaces
          if (fieldName.startsWith('"') || fieldName.startsWith("'")) {
            return fieldName.substring(1, fieldName.length - 1); // Remove quotes
          } else {
            return feature.field[fieldName];
          }
        })
        .join('') || '' // Remove space between joined items
    : layer.label === ''
    ? ''
    : // 数値の0もラベルとして表示するため、真偽値ではなく未入力（null/undefined/空文字）かで判定する
    feature.field[layer.label] != null && feature.field[layer.label] !== ''
    ? layer.field.find((f) => f.name === layer.label)?.format === 'DATETIME'
      ? dayjs(feature.field[layer.label].toString()).format('L HH:mm')
      : feature.field[layer.label].toString()
    : '';
}
