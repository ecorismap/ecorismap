import React, { useCallback, useContext, useMemo, useRef } from 'react';
import { View, Text, StyleSheet, ScrollView, GestureResponderEvent, ViewStyle } from 'react-native';
import { Pressable } from '../atoms/Pressable';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { COLOR } from '../../constants/AppConstants';
import { Button } from '../atoms';
import { RecordType, FormatType, LayerType } from '../../types';
import { DataContext } from '../../contexts/Data';
import { SortOrderType, getFieldDisplayValue, getHeaderToggleState } from '../../utils/Data';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  DragEndEvent,
} from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy, arrayMove } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

// Web（react-native-web）はCSSのcursor値をそのまま受け付けるが、React Nativeの型は'auto'|'pointer'しか持たない
const webCursor = (value: string) => value as ViewStyle['cursor'];
const CURSOR_GRAB = webCursor('grab');

// ドラッグ可能なデータ行コンポーネント
const SortableDataRow = React.memo(
  ({
    item,
    index,
    checked,
    projectId,
    layer,
    isMapMemoLayer,
    changeChecked,
    changeVisible,
    gotoDataEdit,
    isDragDisabled,
  }: {
    item: RecordType;
    index: number;
    isDragDisabled: boolean;
    checked: boolean;
    projectId: string | undefined;
    layer: LayerType;
    isMapMemoLayer: boolean;
    changeChecked: (recordId: string, checked: boolean) => void;
    changeVisible: (item: RecordType) => void;
    gotoDataEdit: (index: number) => void;
  }) => {
    const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({
      id: item.id,
      //絞り込み中の並べ替えはストアのレコードを丸ごと置き換えてしまうため禁止する。
      //列ソート中はドロップしても何も起きず元に戻るだけなので、ネイティブと同じく無効化する
      disabled: isDragDisabled,
    });
    //ドラッグできないときにgrabカーソルを出すと、掴めるのに戻されるように見えるため外す
    const dragCursor = isDragDisabled ? undefined : CURSOR_GRAB;
    //ドラッグ無効の行では掴んで動かしても dnd-kit が受け取らず、離した瞬間にただのクリックとして
    //編集画面が開いてしまう。押した位置から一定以上動いていたらクリックとして扱わない
    const pressStartRef = useRef<{ x: number; y: number } | null>(null);
    const onPressInRow = (e: GestureResponderEvent) => {
      pressStartRef.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY };
    };
    const onPressRow = (e: GestureResponderEvent) => {
      const start = pressStartRef.current;
      pressStartRef.current = null;
      if (start !== null && Math.hypot(e.nativeEvent.pageX - start.x, e.nativeEvent.pageY - start.y) > 5) return;
      gotoDataEdit(index);
    };

    const style = {
      transform: CSS.Transform.toString(transform),
      transition,
      opacity: isDragging ? 0.5 : 1,
    };

    const isGroupParent = item.field._group ? item.field._group === '' : true;
    if (!isGroupParent) return null;
    //位置なしのレコードの背景を薄くし、位置ありのレコードが相対的に目立つようにする
    const backgroundColor = isDragging || item.coords === undefined ? COLOR.WHITE : COLOR.MAIN;

    return (
      <div ref={setNodeRef} style={style}>
        <View style={{ flex: 1, height: 45, flexDirection: 'row', backgroundColor }}>
          <View style={[styles.td, { width: 50 }]}>
            <Button
              testID={`data-visible-${index}`}
              name={item.visible ? 'eye' : 'eye-off-outline'}
              onPress={() => changeVisible(item)}
              color={COLOR.GRAY4}
              style={{ backgroundColor }}
            />
          </View>
          <View style={[styles.td, { width: 60 }]}>
            <Button
              testID={`data-check-${index}`}
              color={COLOR.GRAY4}
              style={{ backgroundColor }}
              borderRadius={0}
              name={checked ? 'checkbox-marked-outline' : 'checkbox-blank-outline'}
              onPress={() => changeChecked(item.id, !checked)}
              size={20}
            />
          </View>

          {projectId !== undefined && layer.permission !== 'COMMON' && (
            <Pressable
              testID={`data-user-${index}`}
              style={[styles.td, { flex: 2, width: 100, cursor: dragCursor }]}
              onPressIn={onPressInRow}
              onPress={onPressRow}
              {...listeners}
            >
              <Text numberOfLines={2} style={{ textAlign: 'center' }}>
                {item.displayName}
              </Text>
            </Pressable>
          )}
          {projectId === undefined && layer.field.length === 0 ? (
            <View style={[styles.td, { width: 60 }]}>
              <Button
                testID={`data-row-${index}`}
                color={COLOR.GRAY4}
                style={{ backgroundColor }}
                borderRadius={0}
                name={'menu-right'}
                onPress={() => gotoDataEdit(index)}
              />
            </View>
          ) : (
            layer.field.map(({ name, format }, field_index) => (
              <Pressable
                key={field_index}
                testID={field_index === 0 ? `data-row-${index}` : `data-cell-${index}-${field_index}`}
                style={[styles.td, { flex: 2, width: 120, cursor: dragCursor }]}
                onPressIn={onPressInRow}
                onPress={onPressRow}
                {...listeners}
              >
                <Text numberOfLines={2}>{getFieldDisplayValue(item.field[name], format)}</Text>
              </Pressable>
            ))
          )}
          {isMapMemoLayer &&
            ['_strokeColor', '_strokeWidth'].map((name, field_index) => (
              <View key={field_index} style={[styles.td, { flex: 2, width: 120 }]}>
                <Text numberOfLines={2}>{item.field[name] === undefined ? '' : (item.field[name] as string)}</Text>
              </View>
            ))}
        </View>
      </div>
    );
  },
  (prevProps, nextProps) => {
    //coordsの有無は文字色に影響するため、更新日時が変わらないケースに備えて明示的に比較する
    const isItemEqual =
      prevProps.item.id === nextProps.item.id &&
      prevProps.item.visible === nextProps.item.visible &&
      prevProps.item.displayName === nextProps.item.displayName &&
      prevProps.item.updatedAt === nextProps.item.updatedAt &&
      (prevProps.item.coords === undefined) === (nextProps.item.coords === undefined);

    return (
      isItemEqual &&
      prevProps.index === nextProps.index &&
      prevProps.isDragDisabled === nextProps.isDragDisabled &&
      prevProps.checked === nextProps.checked
    );
  }
);

export const DataTable = React.memo(() => {
  const {
    sortedRecordSet,
    checkList,
    projectId,
    layer,
    isMapMemoLayer,
    sortedOrder,
    sortedName,
    gotoDataEdit,
    changeChecked,
    changeVisible,
    updateRecordSetOrder,
    changeOrder,
    changeCheckedAll,
    changeVisibleAll,
    isFiltering,
    filterFieldName,
    openFilterDialog,
  } = useContext(DataContext);

  //見出しの全選択・全表示は実際の状態から決める。画面内で反転だけを覚えると、削除・追加・行ごとの操作の後に
  //表示が食い違い、1回目のタップが空振りする
  const { checkedAll, visibleAll } = useMemo(() => getHeaderToggleState(checkList, sortedRecordSet), [
    checkList,
    sortedRecordSet,
  ]);
  const onCheckAll = useCallback(() => changeCheckedAll(!checkedAll), [changeCheckedAll, checkedAll]);
  const onVisibleAll = useCallback(() => changeVisibleAll(!visibleAll), [changeVisibleAll, visibleAll]);
  const checkedIds = useMemo(() => new Set(checkList.filter((c) => c.checked).map((c) => c.recordId)), [checkList]);

  const onChangeOrder = useCallback(
    (colName: string, format: FormatType | '_user_') => {
      if (format === 'PHOTO') return;
      const sortOrder =
        colName === sortedName
          ? sortedOrder === 'UNSORTED'
            ? 'DESCENDING'
            : sortedOrder === 'DESCENDING'
              ? 'ASCENDING'
              : 'UNSORTED'
          : 'DESCENDING';
      changeOrder(colName, sortOrder);
    },
    [changeOrder, sortedName, sortedOrder]
  );

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor)
  );

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const { active, over } = event;

      if (over && active.id !== over.id) {
        const oldIndex = sortedRecordSet.findIndex((record) => record.id === active.id);
        const newIndex = sortedRecordSet.findIndex((record) => record.id === over.id);

        if (oldIndex !== -1 && newIndex !== -1) {
          const newData = arrayMove(sortedRecordSet, oldIndex, newIndex);
          updateRecordSetOrder(newData);
        }
      }
    },
    [sortedRecordSet, updateRecordSetOrder]
  );

  const itemIds = useMemo(() => sortedRecordSet.map((record) => record.id), [sortedRecordSet]);


  return sortedRecordSet.length !== 0 ? (
    <View style={styles.container}>
      {/* stickyHeaderIndices={[0]}で先頭の子（ヘッダー行）をposition:stickyにする。
          ネイティブのFlatListのstickyHeaderIndicesと同じ見た目にするための対応 */}
      <ScrollView style={styles.container} stickyHeaderIndices={[0]}>
        <DataTitle
          isMapMemoLayer={isMapMemoLayer}
          visibleAll={visibleAll}
          onVisibleAll={onVisibleAll}
          checkedAll={checkedAll}
          onCheckAll={onCheckAll}
          onChangeOrder={onChangeOrder}
          sortedName={sortedName}
          sortedOrder={sortedOrder}
          projectId={projectId}
          layer={layer}
          filterFieldName={filterFieldName}
          onFilterField={openFilterDialog}
        />
        {/* @ts-ignore - dnd-kit is not compatible with React 19 types */}
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
          {/* @ts-ignore - dnd-kit is not compatible with React 19 types */}
          <SortableContext items={itemIds} strategy={verticalListSortingStrategy}>
            {sortedRecordSet.map((item, index) => {
              const isGroupParent = item.field._group ? item.field._group === '' : true;
              if (!isGroupParent) return null;
              return (
                <SortableDataRow
                  key={item.id}
                  item={item}
                  index={index}
                  checked={checkedIds.has(item.id)}
                  projectId={projectId}
                  layer={layer}
                  isMapMemoLayer={isMapMemoLayer}
                  changeChecked={changeChecked}
                  changeVisible={changeVisible}
                  gotoDataEdit={gotoDataEdit}
                  isDragDisabled={isFiltering || sortedOrder !== 'UNSORTED'}
                />
              );
            })}
          </SortableContext>
        </DndContext>
      </ScrollView>
    </View>
  ) : (
    <View style={styles.container}>
      <DataTitle
        isMapMemoLayer={isMapMemoLayer}
        visibleAll={visibleAll}
        onVisibleAll={onVisibleAll}
        checkedAll={checkedAll}
        onCheckAll={onCheckAll}
        onChangeOrder={onChangeOrder}
        sortedName={sortedName}
        sortedOrder={sortedOrder}
        projectId={projectId}
        layer={layer}
        filterFieldName={filterFieldName}
        onFilterField={openFilterDialog}
      />
    </View>
  );
});

interface Props {
  isMapMemoLayer: boolean;
  visibleAll: boolean;
  onVisibleAll: () => void;
  checkedAll: boolean;
  onCheckAll: () => void;
  onChangeOrder: (colName: string, format: FormatType | '_user_') => void;
  sortedName: string;
  sortedOrder: SortOrderType;
  projectId: string | undefined;
  layer: LayerType;
  filterFieldName: string;
  onFilterField: (fieldName: string) => void;
}

const DataTitle = React.memo((props: Props) => {
  const {
    isMapMemoLayer,
    visibleAll,
    onVisibleAll,
    checkedAll,
    onCheckAll,
    onChangeOrder,
    sortedName,
    sortedOrder,
    projectId,
    layer,
    filterFieldName,
    onFilterField,
  } = props;

  return (
    <View style={{ flexDirection: 'row', height: 45 }}>
      <View style={[styles.th, { width: 50 }]}>
        <Button
          testID="data-visible-all"
          name={visibleAll ? 'eye' : 'eye-off-outline'}
          size={20}
          onPress={onVisibleAll}
          color={COLOR.GRAY4}
          style={{ backgroundColor: COLOR.GRAY1 }}
        />
      </View>
      <View style={[styles.th, { width: 60 }]}>
        <Button
          testID="data-check-all"
          color={COLOR.GRAY4}
          style={{ backgroundColor: COLOR.GRAY1 }}
          borderRadius={0}
          name={checkedAll ? 'checkbox-marked-outline' : 'checkbox-blank-outline'}
          onPress={onCheckAll}
          size={22}
        />
      </View>
      {projectId !== undefined && layer.permission !== 'COMMON' && (
        <Pressable
          testID="data-sort-_user_"
          style={[styles.th, { flex: 2, width: 100 }]}
          onPress={() => onChangeOrder('_user_', '_user_')}
          onLongPress={() => onFilterField('_user_')}
        >
          <Text numberOfLines={2}>User</Text>
          {filterFieldName === '_user_' && <MaterialCommunityIcons name="filter" size={14} color={COLOR.BLUE} />}
          {sortedName === '_user_' && sortedOrder === 'ASCENDING' && (
            <MaterialCommunityIcons name="sort-alphabetical-ascending" size={16} color="black" />
          )}
          {sortedName === '_user_' && sortedOrder === 'DESCENDING' && (
            <MaterialCommunityIcons name="sort-alphabetical-descending" size={16} color="black" />
          )}
        </Pressable>
      )}
      {projectId === undefined && layer.field.length === 0 ? (
        <View style={[styles.th, { width: 60 }]} />
      ) : (
        layer.field.map(({ name, format }, field_index) => (
          <Pressable
            key={field_index}
            testID={`data-sort-${name}`}
            style={[styles.th, { flex: 2, width: 120 }]}
            onPress={() => onChangeOrder(name, format)}
            onLongPress={() => onFilterField(name)}
          >
            <Text>{name}</Text>
            {filterFieldName === name && <MaterialCommunityIcons name="filter" size={14} color={COLOR.BLUE} />}
            {sortedName === name && sortedOrder === 'ASCENDING' && (
              <MaterialCommunityIcons name="sort-alphabetical-ascending" size={16} color="black" />
            )}
            {sortedName === name && sortedOrder === 'DESCENDING' && (
              <MaterialCommunityIcons name="sort-alphabetical-descending" size={16} color="black" />
            )}
          </Pressable>
        ))
      )}
      {isMapMemoLayer &&
        ['_strokeColor', '_strokeWidth'].map((name, field_index) => (
          <View key={field_index} style={[styles.th, { flex: 2, width: 120 }]}>
            <Text>{name}</Text>
          </View>
        ))}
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
    flexDirection: 'row',
    justifyContent: 'center',
    paddingHorizontal: 10,
    paddingVertical: 0,
  },
  th: {
    alignItems: 'center',
    backgroundColor: COLOR.GRAY1,
    borderColor: COLOR.GRAY2,
    borderRightWidth: 1,
    flexDirection: 'row',
    justifyContent: 'center',
    paddingHorizontal: 10,
    paddingVertical: 0,
  },
});
