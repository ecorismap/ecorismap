import React, { useContext, useCallback, useMemo } from 'react';
import { View, Text, StyleSheet, ScrollView, ViewStyle } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { COLOR } from '../../constants/AppConstants';
import { Button } from '../atoms';
import { Pressable } from '../atoms/Pressable';
import { MapsContext } from '../../contexts/Maps';
import { isPdfTileMap } from '../../utils/pdfTileMap';
import { TileMapType } from '../../types';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  DragEndEvent,
} from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { t } from 'i18next';

// Web（react-native-web）はCSSのcursor値をそのまま受け付けるが、React Nativeの型は'auto'|'pointer'しか持たない
const webCursor = (value: string) => value as ViewStyle['cursor'];
const CURSOR_GRAB = webCursor('grab');

// タイトル行
const MapTableTitle = () => (
  <View style={{ flexDirection: 'row', height: 45 }}>
    <View style={[styles.th, { flex: 1, width: 80 }]}>
      <Text>{t('common.visible')}</Text>
    </View>
    <View style={[styles.th, { flex: 6 }]}>
      <Text>{t('common.name')}</Text>
    </View>

    <View style={[styles.th, { flex: 2, width: 80 }]}>
      <Text>{t('common.move')}</Text>
    </View>
  </View>
);

// ドラッグ可能な行コンポーネント
const SortableMapRow = React.memo(
  ({
    item,
    index,
    changeVisible,
    pressDownloadMap,
    gotoMapEdit,
    jumpToBoundary,
    changeExpand,
    pressMapOrder,
  }: {
    item: TileMapType;
    /** 表示順（0始まり）。E2E用のtestIDに使う */
    index: number;
    changeVisible: (visible: boolean, item: TileMapType) => void;
    pressDownloadMap: (item: TileMapType) => void;
    gotoMapEdit: (item: TileMapType) => void;
    jumpToBoundary: (item: TileMapType) => void;
    changeExpand: (expanded: boolean, item: TileMapType) => void;
    pressMapOrder: (item: TileMapType, direction: 'up' | 'down') => void;
  }) => {
    const isGroupExpanded = item.isGroup && item.expanded;
    const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({
      id: item.id,
      disabled: isGroupExpanded,
    });

    const style = {
      transform: CSS.Transform.toString(transform),
      transition,
      opacity: isDragging ? 0.5 : 1,
    };

    const isParent = item.isGroup;
    const backgroundColor = isDragging
      ? COLOR.WHITE
      : isParent
      ? COLOR.GROUP_PARENT_BG
      : item.groupId
      ? COLOR.GROUP_CHILD_BG
      : COLOR.MAIN;
    // 親行の文字・アイコン色。ドラッグ中は白背景になるため濃色に戻す
    const parentFg = isDragging ? COLOR.GRAY4 : COLOR.WHITE;

    return (
      <div ref={setNodeRef} style={style}>
        <View style={[styles.tr, { backgroundColor }]}>
          {!!item.groupId && !isDragging && <View style={styles.childAccent} />}
          <View style={[styles.td, { flex: 1, width: 80 }]}>
            <View style={{ alignItems: 'center', height: 56, justifyContent: 'center', flex: 1 }}>
              {isParent ? (
                <Button
                  testID={`maps-expand-${index}`}
                  name={item.expanded ? 'chevron-down' : 'chevron-right'}
                  onPress={() => changeExpand(!item.expanded, item)}
                  color={parentFg}
                  size={25}
                  style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor }}
                />
              ) : (
                <Button
                  testID={`maps-visible-${index}`}
                  name={item.visible ? 'eye' : 'eye-off-outline'}
                  onPress={() => changeVisible(!item.visible, item)}
                  color={COLOR.GRAY4}
                  size={25}
                  style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor }}
                />
              )}
            </View>
          </View>
          <Pressable
            testID={`maps-row-${index}`}
            style={[styles.td, { flex: 4, cursor: CURSOR_GRAB }]}
            onPress={() => {
              if (item.isGroup) {
                changeExpand(!item.expanded, item);
              } else {
                jumpToBoundary(item);
              }
            }}
            {...listeners}
          >
            <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center' }}>
              {isParent && (
                <MaterialCommunityIcons
                  name={item.expanded ? 'folder-open' : 'folder'}
                  size={18}
                  color={parentFg}
                  style={{ marginRight: 4 }}
                  selectable={undefined}
                />
              )}
              <Text style={isParent ? { color: parentFg, fontWeight: 'bold', flexShrink: 1 } : undefined}>
                {item.name}
              </Text>
            </View>
          </Pressable>
          <View style={[styles.td, { flex: 1, width: 80 }]}>
            {item.id !== 'standard' &&
              item.id !== 'hybrid' &&
              !item.isGroup &&
              isPdfTileMap(item) && (
                <Button
                  testID={`maps-download-${index}`}
                  name="download"
                  onPress={() => pressDownloadMap(item)}
                  borderRadius={5}
                  backgroundColor={COLOR.GRAY3}
                  size={18}
                  labelText={t('Maps.label.pdf')}
                />
              )}
          </View>
          <View style={[styles.td, { flex: 1, width: 80 }]}>
            {item.id !== 'standard' && item.id !== 'hybrid' && (
              <Button
                testID={`maps-edit-${index}`}
                name="pencil"
                onPress={() => gotoMapEdit(item)}
                backgroundColor={COLOR.GRAY3}
                size={18}
                labelText={t('Maps.label.edit')}
                borderRadius={5}
              />
            )}
          </View>
          <View style={[styles.td, { flex: 2, width: 80, flexDirection: 'row', justifyContent: 'center' }]}>
            {item.id !== 'standard' && item.id !== 'hybrid' && (
              <>
                <Button
                  testID={`maps-up-${index}`}
                  name="chevron-up"
                  onPress={() => pressMapOrder(item, 'up')}
                  color={isParent ? parentFg : COLOR.GRAY2}
                  style={{ backgroundColor }}
                />
                <Button
                  testID={`maps-down-${index}`}
                  name="chevron-down"
                  onPress={() => pressMapOrder(item, 'down')}
                  color={isParent ? parentFg : COLOR.GRAY2}
                  style={{ backgroundColor }}
                />
              </>
            )}
          </View>
        </View>
      </div>
    );
  }
);

export const MapTable = React.memo(() => {
  const {
    filterdMaps,
    changeVisible,
    pressDownloadMap,
    gotoMapEdit,
    jumpToBoundary,
    changeExpand,
    pressMapOrder,
    updateMapOrder,
    onDragBegin,
  } = useContext(MapsContext);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor)
  );

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const { active, over } = event;

      if (over && active.id !== over.id) {
        const oldIndex = filterdMaps.findIndex((map) => map.id === active.id);
        const newIndex = filterdMaps.findIndex((map) => map.id === over.id);

        if (oldIndex !== -1 && newIndex !== -1) {
          updateMapOrder(filterdMaps, oldIndex, newIndex > oldIndex ? newIndex + 1 : newIndex);
        }
      }
    },
    [filterdMaps, updateMapOrder]
  );

  const handleDragStart = useCallback(
    (event: { active: { id: string | number } }) => {
      const map = filterdMaps.find((m) => m.id === event.active.id);
      if (map) {
        onDragBegin(map);
      }
    },
    [filterdMaps, onDragBegin]
  );

  const itemIds = useMemo(() => filterdMaps.map((map) => map.id), [filterdMaps]);

  return (
    <View style={styles.container}>
      {/* stickyHeaderIndices={[0]}で先頭の子（ヘッダー行）をposition:stickyにする。
          ネイティブのFlatListのstickyHeaderIndicesと同じ見た目にするための対応 */}
      <ScrollView style={styles.container} stickyHeaderIndices={[0]}>
        <MapTableTitle />
        {/* @ts-ignore - dnd-kit is not compatible with React 19 types */}
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
          onDragStart={handleDragStart}
        >
          {/* @ts-ignore - dnd-kit is not compatible with React 19 types */}
          <SortableContext items={itemIds} strategy={verticalListSortingStrategy}>
            {filterdMaps.map((item, index) => (
              <SortableMapRow
                key={item.id}
                item={item}
                index={index}
                changeVisible={changeVisible}
                pressDownloadMap={pressDownloadMap}
                gotoMapEdit={gotoMapEdit}
                jumpToBoundary={jumpToBoundary}
                changeExpand={changeExpand}
                pressMapOrder={pressMapOrder}
              />
            ))}
          </SortableContext>
        </DndContext>
      </ScrollView>
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    flex: 1,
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
  tr: {
    flexDirection: 'row',
    height: 60,
  },
  childAccent: {
    backgroundColor: COLOR.GROUP_ACCENT,
    borderRadius: 2,
    bottom: 8,
    left: 6,
    position: 'absolute',
    top: 8,
    width: 3,
    zIndex: 1,
  },
  th: {
    alignItems: 'center',
    backgroundColor: COLOR.GRAY1,
    borderColor: COLOR.GRAY2,
    borderRightWidth: 1,
    justifyContent: 'center',
    paddingHorizontal: 10,
    paddingVertical: 0,
  },
});
