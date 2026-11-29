import type { DataFS } from './types.js';

/**
 * data doc から、(レイヤ×利用者×公開範囲) ごとに「最新の完全な世代」だけを残す。
 * アプリの selectCompleteGenerationDocs（src/lib/firebase/firestore.ts）を写したもの。規則は同じ:
 * - 世代 = 同じ encryptedAt のアップロード1回分。完全 = doc数が chunkCount と一致し chunkIndex が重複しない
 * - chunkCount の無い古い doc は、グループ内でまとめて1つの完全な世代として扱う
 * - 完全な世代が1つも無いグループは全docを返す
 */
export const selectCompleteGenerationDocs = (docs: DataFS[]): DataFS[] => {
  type Generation = {
    docs: DataFS[];
    isLegacy: boolean;
    chunkCount?: number;
    chunkIndexes: Set<number>;
    ts: [number, number];
  };
  const LEGACY_KEY = '__legacy__';
  const groups = new Map<string, Map<string, Generation>>();
  const isNewer = (a: [number, number], b: [number, number]) => a[0] > b[0] || (a[0] === b[0] && a[1] > b[1]);

  for (const d of docs) {
    const groupKey = groupKeyOf(d);
    const ts: [number, number] = d.encryptedAt ? [d.encryptedAt.seconds, d.encryptedAt.nanoseconds] : [0, 0];
    const isLegacy = d.chunkCount === undefined;
    const genKey = isLegacy ? LEGACY_KEY : `${ts[0]}_${ts[1]}`;

    let generations = groups.get(groupKey);
    if (!generations) {
      generations = new Map();
      groups.set(groupKey, generations);
    }
    let gen = generations.get(genKey);
    if (!gen) {
      gen = { docs: [], isLegacy, chunkCount: d.chunkCount, chunkIndexes: new Set(), ts };
      generations.set(genKey, gen);
    }
    gen.docs.push(d);
    gen.chunkIndexes.add(d.chunkIndex ?? 0);
    if (gen.isLegacy && isNewer(ts, gen.ts)) gen.ts = ts;
    // 同じ世代キーの中で chunkCount が食い違う（世代IDの衝突の兆候）なら不完全扱いにする
    if (!gen.isLegacy && gen.chunkCount !== d.chunkCount) gen.chunkCount = undefined;
  }

  const isComplete = (gen: Generation): boolean =>
    gen.isLegacy ||
    (gen.chunkCount !== undefined && gen.docs.length === gen.chunkCount && gen.chunkIndexes.size === gen.chunkCount);

  const result: DataFS[] = [];
  for (const generations of groups.values()) {
    let selected: Generation | undefined;
    for (const gen of generations.values()) {
      if (!isComplete(gen)) continue;
      const sameTime = selected !== undefined && gen.ts[0] === selected.ts[0] && gen.ts[1] === selected.ts[1];
      if (selected === undefined || isNewer(gen.ts, selected.ts) || (sameTime && selected.isLegacy && !gen.isLegacy)) {
        selected = gen;
      }
    }
    if (selected !== undefined) {
      result.push(...selected.docs);
    } else {
      for (const gen of generations.values()) result.push(...gen.docs);
    }
  }
  return result;
};

const groupKeyOf = (d: DataFS) => `${d.layerId}_${d.userId}_${d.permission}`;

export type ChunkGroup = { layerId: string; userId: string; permission: DataFS['permission']; encdata: string[] };

/** 採用した世代のdocを、グループごとに chunkIndex 順で連結する（復号はこの単位で行う）。 */
export const assembleChunkGroups = (docs: DataFS[]): ChunkGroup[] => {
  const groups = new Map<string, DataFS[]>();
  for (const d of selectCompleteGenerationDocs(docs)) {
    const key = groupKeyOf(d);
    const list = groups.get(key);
    if (list) list.push(d);
    else groups.set(key, [d]);
  }
  return [...groups.values()].map((list) => {
    const sorted = [...list].sort((a, b) => (a.chunkIndex ?? 0) - (b.chunkIndex ?? 0));
    const { layerId, userId, permission } = sorted[0];
    return { layerId, userId, permission, encdata: sorted.flatMap((d) => d.encdata) };
  });
};
