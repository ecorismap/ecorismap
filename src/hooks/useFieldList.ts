import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSelector } from 'react-redux';
import { FieldType, LayerType } from '../types';
import { RootState } from '../store';
import { cloneDeep } from 'lodash';
import { t } from '../i18n/config';
import { Platform } from 'react-native';
import { decodeUri } from '../utils/File.web';
import * as FileSystem from 'expo-file-system/legacy';
import { getDatabase, isValidTableName } from '../utils/SQLite';
import { clearDictionaryFetchMarks } from '../utils/dictionaryFetchMark';
import { isCodeTargetFormat } from '../utils/Layer';
import { getErrorMessage } from '../utils/errorInfo';
import { ulid } from 'ulid';

export type UseFieldListReturnType = {
  isLoading: boolean;
  isEdited: boolean;
  itemValues: { value: string; isOther: boolean; customFieldValue: string }[];
  pickerValues: string[];
  refLayerIds: string[];
  refLayerNames: string[];
  refFieldNames: string[];
  primaryFieldNames: string[];
  refFieldValues: string[];
  primaryFieldValues: string[];
  customFieldReference: string;
  customFieldPrimary: string;
  useLastValue: boolean;
  codeFieldId: string;
  codeFieldIds: string[];
  codeFieldNames: string[];
  dictionaryData: string[];
  changeUseLastValue: (value: boolean) => void;
  changeCodeFieldId: (value: string) => void;
  changeCodeValue: (index: number, value: string) => void;
  changeCustomFieldReference: (value: string) => void;
  changeCustomFieldPrimary: (value: string) => void;
  changeValue: (index: number, value: string) => void;
  addValue: (isOther?: boolean | undefined) => void;
  deleteValue: (id: number) => void;
  pressListOrder: (index: number) => void;
  importDictionaryFromCSV: (
    uri: string,
    tableName: string
  ) => Promise<{
    isOK: boolean;
    message: string;
  }>;
};

export const useFieldList = (
  targetLayer: LayerType,
  fieldItem: FieldType,
  fieldIndex: number,
  isEdited_: boolean
): UseFieldListReturnType => {
  const layers = useSelector((state: RootState) => state.layers);

  const [pickerValues, setPickerValues] = useState(['', '', '']);
  const [itemValues, setItemValues] = useState<{ value: string; isOther: boolean; customFieldValue: string }[]>([]);
  const [isEdited, setIsEdited] = useState(isEdited_);

  const [customFieldReference, setCustomFieldReference] = useState('');
  const [customFieldPrimary, setCustomFieldPrimary] = useState('');
  const [useLastValue, setUseLastValue] = useState(false);
  const [codeFieldId, setCodeFieldId] = useState('');
  const [redraw, setRedraw] = useState(ulid());
  const [isLoading, setIsLoading] = useState(false);

  const format = useMemo(() => targetLayer.field[fieldIndex].format, [fieldIndex, targetLayer.field]);

  const refLayerIds = useMemo(
    () => ['', ...layers.filter((layer) => layer.id !== targetLayer.id).map((layer) => layer.id)],
    [layers, targetLayer.id]
  );
  const refLayerNames = useMemo(
    () => ['', ...layers.filter((layer) => layer.id !== targetLayer.id).map((layer) => layer.name)],
    [layers, targetLayer.id]
  );

  const refFieldNames = useMemo(() => {
    const layerId = pickerValues[0];
    const refLayer = layers.find((layer) => layer.id === layerId);
    return ['', ...(refLayer?.field.map((l) => l.name) ?? ['']), t('common.custom')];
  }, [layers, pickerValues]);

  const refFieldValues = useMemo(() => [...refFieldNames.slice(0, -1), '__CUSTOM'], [refFieldNames]);
  const primaryFieldNames = useMemo(
    () => ['', '_id', ...targetLayer.field.map((f) => f.name), t('common.custom')],
    [targetLayer.field]
  );
  const primaryFieldValues = useMemo(() => [...primaryFieldNames.slice(0, -1), '__CUSTOM'], [primaryFieldNames]);

  //コードの入れ先にできるフィールド（自分以外・名前あり・文字/数値）。先頭は「（なし）＝連動しない」
  const codeFieldCandidates = useMemo(
    () =>
      targetLayer.field.filter((f, i) => i !== fieldIndex && f.name !== '' && isCodeTargetFormat(f.format)),
    [fieldIndex, targetLayer.field]
  );
  const codeFieldIds = useMemo(() => ['', ...codeFieldCandidates.map((f) => f.id)], [codeFieldCandidates]);
  const codeFieldNames = useMemo(
    () => [t('common.none'), ...codeFieldCandidates.map((f) => f.name)],
    [codeFieldCandidates]
  );

  const [dictionaryData, setDictionaryData] = useState<string[]>([]);

  useEffect(() => {
    //辞書の一覧を表示するのは辞書型の項目だけ。他の型は表が無いので照会すると毎回 no such table になる
    if (fieldItem.format !== 'STRING_DICTIONARY') return;
    (async () => {
      try {
        setIsLoading(true);
        const tableName = `_${targetLayer.id}_${fieldItem.id}`;
        if (!isValidTableName(tableName)) return;
        const db = await getDatabase();
        //辞書型にしたばかりで CSV をまだ取り込んでいない項目は表が無い。空の一覧として扱う
        const tables = db.getAllSync("SELECT name FROM sqlite_master WHERE type='table' AND name=?", [
          tableName,
        ]) as { name: string }[];
        if (tables.length === 0) {
          setDictionaryData([]);
          return;
        }
        const allRows = db.getAllSync(`SELECT value FROM "${tableName}"`) as { value: string }[];
        setDictionaryData(allRows.map((row) => row.value));
      } catch (e) {
        console.log(e);
      } finally {
        setIsLoading(false);
      }
    })();
  }, [fieldItem.format, fieldItem.id, targetLayer.id, redraw]);

  useEffect(() => {
    setIsEdited(isEdited_);
  }, [isEdited_]);

  useEffect(() => {
    let listItems: { value: string; isOther: boolean; customFieldValue: string }[] | undefined;
    if (
      format === 'STRING' ||
      format === 'STRING_MULTI' ||
      format === 'INTEGER' ||
      format === 'DECIMAL' ||
      format === 'DATESTRING' ||
      format === 'TIMERANGE'
    ) {
      listItems =
        targetLayer.field[fieldIndex].defaultValue !== undefined
          ? [{ value: String(targetLayer.field[fieldIndex].defaultValue), isOther: false, customFieldValue: '' }]
          : undefined;
    } else if (format === 'REFERENCE') {
      listItems = targetLayer.field[fieldIndex].list;
      if (listItems !== undefined && listItems.length === 3) {
        setPickerValues([listItems[0].value, listItems[1].value, listItems[2].value]);
        if (listItems[1].value === '__CUSTOM') {
          setCustomFieldReference(listItems[1].customFieldValue);
        }
        if (listItems[2].value === '__CUSTOM') {
          setCustomFieldPrimary(listItems[2].customFieldValue);
        }
      } else {
        setPickerValues(['', '', '']);
        listItems = [
          { value: '', isOther: false, customFieldValue: '' },
          { value: '', isOther: false, customFieldValue: '' },
          { value: '', isOther: false, customFieldValue: '' },
        ];
      }
    } else {
      listItems = targetLayer.field[fieldIndex].list;
    }
    setItemValues(listItems === undefined ? [] : listItems);

    if (
      format === 'STRING' ||
      format === 'INTEGER' ||
      format === 'LIST' ||
      format === 'TIMERANGE' ||
      format === 'DATESTRING'
    ) {
      setUseLastValue(targetLayer.field[fieldIndex].useLastValue ?? false);
    }

    //連動先が消えた・形式が変わった場合は「（なし）」に戻す（選択肢に無い値をPickerへ渡さない）
    const savedCodeFieldId = targetLayer.field[fieldIndex].codeFieldId ?? '';
    const isValid = targetLayer.field.some(
      (f, i) => f.id === savedCodeFieldId && i !== fieldIndex && f.name !== '' && isCodeTargetFormat(f.format)
    );
    setCodeFieldId(isValid ? savedCodeFieldId : '');
  }, [fieldIndex, format, targetLayer]);

  const changeUseLastValue = useCallback(
    (value: boolean) => {
      setUseLastValue(value);
      setIsEdited(true);
    },
    [setUseLastValue]
  );
  const changeCodeFieldId = useCallback((value: string) => {
    setCodeFieldId(value);
    setIsEdited(true);
  }, []);

  //選択肢ごとのコード。連動先のフィールドへ入れる値になる
  const changeCodeValue = useCallback(
    (index: number, value: string) => {
      const newItemValues = cloneDeep(itemValues);
      newItemValues[index] = { ...itemValues[index], customFieldValue: value };
      setItemValues(newItemValues);
      setIsEdited(true);
    },
    [itemValues]
  );

  const changeValue = useCallback(
    (index: number, value: string) => {
      if (format === 'REFERENCE') {
        const newValues = cloneDeep(pickerValues);
        //console.log('valu', value);
        newValues[index] = value;
        setPickerValues(newValues);

        const newItemValues = cloneDeep(itemValues);
        //console.log('new', newItemValues);
        newItemValues[index].value = value;
        setItemValues(newItemValues);
      } else {
        const newItemValues = cloneDeep(itemValues);
        if (!itemValues[index].isOther) {
          //customFieldValue（コード）は消さない。選択肢の文字を直すたびにコードが消えてしまうため
          newItemValues[index] = { ...itemValues[index], value };
        }
        setItemValues(newItemValues);
      }
      setIsEdited(true);
    },
    [format, itemValues, pickerValues]
  );

  const changeCustomFieldReference = useCallback(
    (value: string) => {
      const newItemValues = cloneDeep(itemValues);
      newItemValues[1] = { ...itemValues[1], customFieldValue: value };
      setItemValues(newItemValues);
      setCustomFieldReference(value);
    },
    [itemValues]
  );

  const changeCustomFieldPrimary = useCallback(
    (value: string) => {
      const newItemValues = cloneDeep(itemValues);
      newItemValues[2] = { ...itemValues[2], customFieldValue: value };
      setItemValues(newItemValues);
      setCustomFieldPrimary(value);
    },
    [itemValues]
  );

  const addValue = useCallback(
    (isOther?: boolean) => {
      const newItemValues = cloneDeep(itemValues);
      if (isOther === undefined || isOther === false) {
        newItemValues.push({ value: '', isOther: false, customFieldValue: '' });
      } else if (isOther === true && itemValues.every((v) => !v.isOther)) {
        newItemValues.push({ value: t('common.other'), isOther: true, customFieldValue: '' });
      }
      setItemValues(newItemValues);
      setIsEdited(true);
    },
    [itemValues]
  );

  const deleteValue = useCallback(
    (id: number) => {
      const newItemValues = cloneDeep(itemValues);
      newItemValues.splice(id, 1);
      setItemValues(newItemValues);
      setIsEdited(true);
    },
    [itemValues]
  );

  const pressListOrder = useCallback(
    (index: number) => {
      const newItemValues = cloneDeep(itemValues);
      if (index === 0) return;
      [newItemValues[index], newItemValues[index - 1]] = [newItemValues[index - 1], newItemValues[index]];
      setItemValues(newItemValues);
      setIsEdited(true);
    },
    [itemValues]
  );

  const importDictionaryFromCSV = useCallback(async (uri: string, tableName: string) => {
    try {
      if (!isValidTableName(tableName)) throw new Error(t('hooks.message.cannotOpenDB'));
      const db = await getDatabase();
      if (!db) throw new Error(t('hooks.message.cannotOpenDB'));
      setIsLoading(true);
      // CSVファイルを読み込む
      const csvStrings = Platform.OS === 'web' ? await decodeUri(uri) : await FileSystem.readAsStringAsync(uri);
      const values = csvStrings.split('\n');
      // 手元の辞書を書き換えるので、取得済みの印を消す（残すと、プロジェクトを開き直してもクラウドの内容に戻らない）
      await clearDictionaryFetchMarks();
      // テーブルを削除する（存在する場合）
      await db.execAsync(`DROP TABLE IF EXISTS "${tableName}"`);
      console.log(`Table ${tableName} dropped (if it existed).`);

      // 新しいテーブルを作成する
      const createTableSQL = `CREATE TABLE "${tableName}" (value TEXT)`;
      await db.execAsync(createTableSQL);
      console.log(`Table ${tableName} created.`);
      // データを挿入する
      await db.withTransactionAsync(async () => {
        const insertSQL = `INSERT INTO "${tableName}" (value) VALUES (?)`;
        for (const value of values) {
          await db.runAsync(insertSQL, [value.trim()]);
        }
      });
      setRedraw(ulid());
      return { isOK: true, message: t('hooks.message.receiveFile') };
    } catch (e) {
      console.log(e);
      return { isOK: false, message: getErrorMessage(e) + '\n' + t('hooks.message.failReceiveFile') };
    } finally {
      setIsLoading(false);
    }
  }, []);

  return {
    isLoading,
    isEdited,
    itemValues,
    pickerValues,
    refLayerIds,
    refLayerNames,
    refFieldNames,
    primaryFieldNames,
    refFieldValues,
    primaryFieldValues,
    customFieldReference,
    customFieldPrimary,
    useLastValue,
    codeFieldId,
    codeFieldIds,
    codeFieldNames,
    dictionaryData,
    changeUseLastValue,
    changeCodeFieldId,
    changeCodeValue,
    changeCustomFieldReference,
    changeCustomFieldPrimary,
    changeValue,
    addValue,
    deleteValue,
    pressListOrder,
    importDictionaryFromCSV,
  };
};
