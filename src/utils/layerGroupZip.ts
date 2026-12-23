import { LayerType, RecordType } from '../types';
import { getBaseName, getExt, truncateMiddle } from './General';

/**
 * グループを中身ごと書き出したZIPの構成
 *
 *   調査A_日時.json          … グループ自体の設定（type: LAYERGROUP）
 *   01_植物/植物.json 等     … 中のレイヤ。1レイヤ1フォルダ
 *   02_動物/動物.json 等
 *
 * フォルダ名の先頭の番号が一覧での並び順。ZIP内の順番は作り方（圧縮し直し等）で変わるので当てにしない。
 */
export const layerGroupFolderName = (index: number, layerName: string): string =>
  `${String(index + 1).padStart(2, '0')}_${truncateMiddle(layerName.normalize('NFC'))}`;

// macOSのFinderで圧縮すると、本体と同じ拡張子のAppleDouble（__MACOSX/配下や._で始まるファイル）が入る。
// 中身は拡張属性のバイナリで、本体として読むと解析に失敗する
export const isMacMetadataEntry = (path: string): boolean =>
  path.split('/').includes('__MACOSX') || getBaseName(path).startsWith('._');

const dirOf = (path: string): string => path.slice(0, path.lastIndexOf('/') + 1);

const orderOf = (path: string, baseDir: string): number => {
  const order = parseInt(path.slice(baseDir.length), 10);
  return Number.isNaN(order) ? Number.MAX_SAFE_INTEGER : order;
};

/**
 * グループの設定と、中のレイヤの設定がありそうな場所を返す。中のレイヤが無いZIPは undefined。
 * 解凍して圧縮し直すと全体が1つのフォルダに入ることがあるので、一番浅い json をグループの設定とみなす
 */
export const findLayerGroupEntries = (
  paths: string[]
): { groupJson: string; layers: { json: string; folder: string }[] } | undefined => {
  const jsons = paths.filter((path) => getExt(path)?.toLowerCase() === 'json' && !isMacMetadataEntry(path));
  if (jsons.length < 2) return undefined;
  const depth = (path: string) => path.split('/').length;
  const groupJson = jsons.reduce((shallowest, path) => (depth(path) < depth(shallowest) ? path : shallowest));
  const baseDir = dirOf(groupJson);
  const layers = jsons
    .filter((path) => path.startsWith(baseDir) && depth(path) === depth(groupJson) + 1)
    .map((json) => ({ json, folder: dirOf(json) }))
    .sort((a, b) => orderOf(a.json, baseDir) - orderOf(b.json, baseDir));
  return layers.length === 0 ? undefined : { groupJson, layers };
};

/**
 * 参照（REFERENCE）の参照先を、取り込みで振り直したレイヤのidへ付け替える。
 * グループの外のレイヤを指す参照はそのまま残す
 */
export const remapReferenceLayerIds = (layer: LayerType, layerIdMap: Record<string, string>): LayerType => ({
  ...layer,
  field: layer.field.map((field) => {
    const target = field.format === 'REFERENCE' ? field.list?.[0] : undefined;
    if (field.list === undefined || target === undefined || layerIdMap[target.value] === undefined) return field;
    return { ...field, list: [{ ...target, value: layerIdMap[target.value] }, ...field.list.slice(1)] };
  }),
});

type ImportedLayer = {
  layer: LayerType;
  records: RecordType[];
  // 書き出し時のレコードid → 取り込んだレコードのid
  recordIdMap: Map<string, string>;
};

const remapValue = (record: RecordType, name: string, idMap: Map<string, string>) => {
  const value = record.field[name];
  const newId = typeof value === 'string' ? idMap.get(value) : undefined;
  if (newId !== undefined) record.field[name] = newId;
};

/**
 * 主キーが _id の参照は、子の項目に親のレコードidが入っている。idを振り直したときは子の値も付け替える
 * （付け替えないと、取り込んだ親から子が見えなくなる）。layerの参照先は付け替え済みであること
 */
export const remapReferenceRecordIds = (imported: ImportedLayer[]): void => {
  for (const { layer, records, recordIdMap } of imported) {
    for (const { format, name, list } of layer.field) {
      if (format !== 'REFERENCE' || list?.[2]?.value !== '_id') continue;
      // 参照の項目自身にも主キー（自分のid）が入る
      records.forEach((record) => remapValue(record, name, recordIdMap));
      const child = imported.find((item) => item.layer.id === list[0]?.value);
      const refField = list[1]?.value === '__CUSTOM' ? list[1].customFieldValue.split('|')[0] : list[1]?.value;
      if (child === undefined || !refField) continue;
      child.records.forEach((record) => remapValue(record, refField, recordIdMap));
    }
  }
};
