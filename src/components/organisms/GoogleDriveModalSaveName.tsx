import React, { useState, useEffect } from 'react';
import { View, Modal, Text, StyleSheet } from 'react-native';
import { COLOR } from '../../constants/AppConstants';
import { useWindow } from '../../hooks/useWindow';
import { useModalYieldingToDialog } from '../molecules/StyledDialog';
import { DialogButton, DialogButtonRow } from '../molecules/DialogButton';
import { t } from '../../i18n/config';
import { TextInput } from '../atoms';

interface Props {
  defaultName: string;
  visible: boolean;
  pressOK: (name: string) => void;
  pressCancel: () => void;
}

export const GoogleDriveModalSaveName = React.memo((props: Props) => {
  const { defaultName, visible, pressOK, pressCancel } = props;
  //実行中プロジェクトの確認ダイアログの直後に開くため、dismiss完了を待ってから表示する
  const shown = useModalYieldingToDialog(visible);
  const [value, setValue] = useState('');
  const { windowWidth } = useWindow();
  const modalWidthScale = 0.7;

  useEffect(() => {
    if (visible) setValue(defaultName);
  }, [defaultName, visible]);

  const styles = StyleSheet.create({
    input: {
      backgroundColor: COLOR.WHITE,
      borderColor: COLOR.GRAY1,
      borderWidth: 1,
      fontSize: 16,
      height: 40,
      paddingHorizontal: 12,
      width: windowWidth * modalWidthScale,
    },
    modalCenteredView: {
      alignItems: 'center',
      flex: 1,
      justifyContent: 'center',
    },
    modalContents: {
      alignItems: 'center',
      width: windowWidth * modalWidthScale,
    },
    modalFrameView: {
      alignItems: 'center',
      backgroundColor: COLOR.WHITE,
      borderRadius: 20,
      elevation: 5,
      margin: 0,
      paddingHorizontal: 35,
      paddingVertical: 25,
      shadowColor: COLOR.BLACK,
      shadowOffset: {
        width: 0,
        height: 2,
      },
      shadowOpacity: 0.25,
      shadowRadius: 3.84,
    },
    modalTitle: {
      fontSize: 20,
      marginBottom: 10,
      textAlign: 'center',
    },
    saveNote: {
      color: COLOR.GRAY4,
      fontSize: 12,
      marginTop: 8,
      width: windowWidth * modalWidthScale,
    },
  });

  return (
    <Modal animationType="none" transparent={true} visible={shown}>
      <View style={styles.modalCenteredView}>
        <View style={styles.modalFrameView}>
          <View style={styles.modalContents}>
            <Text style={styles.modalTitle}>{`${t('GoogleDriveProjects.modal.saveTitle')}`} </Text>

            <View style={{ flexDirection: 'row' }}>
              <TextInput
                testID="gdrive-save-name"
                placeholder={t('GoogleDriveProjects.modal.savePlaceholder')}
                value={value}
                style={styles.input}
                onChangeText={setValue}
              />
            </View>

            <Text style={styles.saveNote}>{`${t('GoogleDriveProjects.modal.saveNote')}`}</Text>

            <DialogButtonRow>
              <DialogButton
                testID="gdrive-save-cancel"
                label={t('common.cancel')}
                variant="cancel"
                onPress={pressCancel}
              />
              <DialogButton testID="gdrive-save-ok" label="OK" variant="primary" onPress={() => pressOK(value)} />
            </DialogButtonRow>
          </View>
        </View>
      </View>
    </Modal>
  );
});
