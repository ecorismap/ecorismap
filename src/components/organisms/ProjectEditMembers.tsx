import React, { useState } from 'react';
import { View, StyleSheet, Text, TextInput, TextInputProps, Modal, Pressable } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';

import { Button } from '../atoms';
import { COLOR } from '../../constants/AppConstants';
import { RoleType } from '../../types';
import { CheckBox } from '../molecules/CheckBox';
import { t } from '../../i18n/config';

interface Props {
  /** メンバー一覧での表示順（E2E用testIDの末尾に使う） */
  index?: number;
  name: string;
  value: string | number | undefined;
  editable: boolean;
  verified: 'OK' | 'HOLD' | 'NO_ACCOUNT';
  /** 鍵リセット済みでラップが古い（本人が開けない）＝再共有が必要 */
  keyStale: boolean;
  role: RoleType;
  visibleMinus: boolean;
  visibleReshareKey: boolean;
  enableReshareKey: boolean;
  onChangeText: (name: string, value: string) => void;
  onCheckAdmin: (checked: boolean) => void;
  pressDeleteMember: () => void;
  pressReshareMemberKey: () => void;
}

export const ProjectEditMembers = (props: Props) => {
  const {
    index,
    name,
    value,
    editable,
    verified,
    keyStale,
    role,
    visibleMinus,
    visibleReshareKey,
    enableReshareKey,
    onCheckAdmin,
    onChangeText,
    pressDeleteMember,
    pressReshareMemberKey,
  } = props;

  // 稀にしか使わない「暗号化キーの再共有」は3点リーダー(⋮)メニューに集約してUIをすっきりさせる。
  const [menuVisible, setMenuVisible] = useState(false);

  return (
    <View style={styles.tr}>
      <View style={[styles.td, { flex: 12 }]}>
        <MemberTextInput
          testID={index === undefined ? undefined : `projectedit-member-email-${index}`}
          style={styles.input}
          label={name}
          verified={verified}
          keyStale={keyStale}
          value={value ? value.toString() : ''}
          onChangeText={onChangeText}
          editable={editable}
        />
      </View>

      <View style={[styles.td, { flex: 2 }]}>
        <CheckBox
          testID={index === undefined ? undefined : `projectedit-member-admin-${index}`}
          disabled={!editable}
          label={t('common.admin')}
          width={100}
          labelAlign={'column'}
          checked={role === 'ADMIN' || role === 'OWNER'}
          onCheck={(checked) => onCheckAdmin(checked)}
        />
      </View>

      <View style={[styles.td, { flex: 1 }]}>
        <Button
          testID={index === undefined ? undefined : `projectedit-member-delete-${index}`}
          style={{
            backgroundColor: visibleMinus ? COLOR.DARKRED : COLOR.GRAY2,
            padding: 0,
          }}
          disabled={!visibleMinus}
          name="minus"
          size={14}
          onPress={pressDeleteMember}
        />
      </View>

      {/* 3点リーダーは最終列に配置。DEK方式のプロジェクトでのみ表示し、列ズレ防止のため全行同じ幅の枠を確保する。 */}
      {visibleReshareKey && (
        <View style={[styles.td, { flex: 1 }]}>
          <Button
            testID={index === undefined ? undefined : `projectedit-member-menu-${index}`}
            style={{ backgroundColor: COLOR.TRANSPARENT, padding: 0 }}
            color={enableReshareKey ? COLOR.GRAY3 : COLOR.GRAY2}
            disabled={!enableReshareKey}
            name="dots-vertical"
            size={18}
            onPress={() => setMenuVisible(true)}
          />
          <Modal visible={menuVisible} transparent animationType="fade" onRequestClose={() => setMenuVisible(false)}>
            <Pressable style={styles.menuBackdrop} onPress={() => setMenuVisible(false)}>
              <View style={styles.menuCard}>
                {!!value && <Text style={styles.menuHeader}>{value.toString()}</Text>}
                <Pressable
                  testID={index === undefined ? undefined : `projectedit-member-reshare-key-${index}`}
                  style={styles.menuItem}
                  onPress={() => {
                    setMenuVisible(false);
                    pressReshareMemberKey();
                  }}
                >
                  <MaterialCommunityIcons name="key-change" size={18} color={COLOR.BLUE} />
                  <Text style={styles.menuItemText}>{t('ProjectEdit.label.reshareKey')}</Text>
                </Pressable>
              </View>
            </Pressable>
          </Modal>
        </View>
      )}
    </View>
  );
};

type MemberTextInputProps = Omit<TextInputProps, 'onChangeText'> & {
  label: string;
  verified: Props['verified'];
  keyStale: boolean;
  //Propsの宣言は (name, value) => void だが、TextInputから実際に渡されるのはtextだけ
  onChangeText?: (text: string, ...rest: never[]) => void;
};

const MemberTextInput = React.memo((props: MemberTextInputProps) => {
  const { label, verified, keyStale } = props;
  return (
    <View style={styles.tr2}>
      <View style={{ flexDirection: 'row' }}>
        <Text style={styles.title}>{label}</Text>
        {/* 押せるボタンではなく状態表示。Buttonのdisabledは中身を薄くするため、白いアイコンが背景色に溶けてしまう */}
        <View
          style={[
            styles.statusBadge,
            {
              backgroundColor:
                verified === 'OK' ? COLOR.DARKGREEN : verified === 'HOLD' ? COLOR.ORANGE : COLOR.RED,
            },
          ]}
        >
          <MaterialCommunityIcons name={verified === 'OK' ? 'account-check' : 'account-alert'} size={18} color={COLOR.WHITE} />
        </View>
        {keyStale && (
          <View style={styles.staleBadge}>
            <MaterialCommunityIcons name="key-alert" size={12} color={COLOR.WHITE} />
            <Text style={styles.staleBadgeText}>{t('ProjectEdit.label.keyChanged')}</Text>
          </View>
        )}
      </View>
      <TextInput {...props} />
    </View>
  );
});

const styles = StyleSheet.create({
  input: {
    flex: 2,
    fontSize: 16,
    height: 40,
    paddingHorizontal: 12,
  },
  menuBackdrop: {
    alignItems: 'center',
    backgroundColor: COLOR.ALFAGRAY,
    flex: 1,
    justifyContent: 'center',
  },
  menuCard: {
    backgroundColor: COLOR.WHITE,
    borderRadius: 8,
    elevation: 5,
    minWidth: 240,
    paddingVertical: 6,
    shadowColor: COLOR.BLACK,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
  },
  menuHeader: {
    color: COLOR.GRAY3,
    fontSize: 12,
    paddingHorizontal: 16,
    paddingVertical: 6,
  },
  menuItem: {
    alignItems: 'center',
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  menuItemText: {
    color: COLOR.TEXT_DARK,
    fontSize: 15,
    marginLeft: 12,
  },
  statusBadge: {
    alignItems: 'center',
    borderRadius: 14,
    height: 28,
    justifyContent: 'center',
    width: 28,
  },
  staleBadge: {
    alignItems: 'center',
    backgroundColor: COLOR.DARKRED,
    borderRadius: 4,
    flexDirection: 'row',
    marginLeft: 8,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  staleBadgeText: {
    color: COLOR.WHITE,
    fontSize: 10,
    marginLeft: 3,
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
  title: {
    color: COLOR.GRAY3,
    //flex: 1,
    fontSize: 12,
    marginRight: 10,
  },
  tr: {
    flexDirection: 'row',
    height: 70,
  },
  tr2: {
    flex: 1,
    flexDirection: 'column',
    height: 60,
    margin: 5,
  },
});
