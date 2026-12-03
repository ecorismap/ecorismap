import React, { useEffect, useState, useContext } from 'react';
import { View, TextInput, Text, StyleSheet, Image, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Pressable } from '../atoms/Pressable';
import { COLOR } from '../../constants/AppConstants';
import { AccountContext } from '../../contexts/Account';
import { t } from '../../i18n/config';
import { Button } from '../atoms';
import { Loading } from '../molecules/Loading';
import { MaterialCommunityIcons } from '@expo/vector-icons';

export default function Account() {
  const {
    user,
    accountFormState,
    message,
    isLoading,
    changeResetPasswordForm,
    changeResetEncryptForm,
    isResumingKeyBackup,
    changeSignUpForm,
    changeLoginForm,
    changeSelectLoginMethodForm,
    pressConnectGoogle,
    pressLoginUserAccount,
    pressSignupUserAccount,
    pressResetUserPassword,
    pressUpdateUserProfile,
    pressChangeUserPassword,
    pressDeleteUserAccount,
    pressChangeEncryptPassword,
    pressRestoreEncryptKey,
    pressRegistEncryptPassword,
    pressBackupEncryptPassword,
    pressMigrateEncryptPassword,
    pressResetEncryptKey,
    pressDeleteAllProjects,
    pressClose,
  } = useContext(AccountContext);

  const insets = useSafeAreaInsets();
  const [displayName, setDisplayName] = useState(user.displayName ? user.displayName : '');
  const [photoURL, setPhotoURL] = useState(user.photoURL ? user.photoURL : '');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [oldPassword, setOldPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showOldPassword, setShowOldPassword] = useState(false);

  const styles = StyleSheet.create({
    container: {
      backgroundColor: COLOR.WHITE,
      flex: 1,
      justifyContent: 'flex-start',
    },
    message: {
      alignSelf: 'flex-end',
      justifyContent: 'space-between',
    },
    messageText: {
      color: COLOR.RED,
    },
    modalButtonContainer: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginTop: 60,
      width: 250,
    },
    modalCenteredView: {
      alignItems: 'center',
      flex: 1,
      justifyContent: 'flex-start',
      paddingTop: 0,
    },
    modalFrameView: {
      alignItems: 'center',
      backgroundColor: COLOR.WHITE,
      borderColor: COLOR.GRAY1,
      borderRadius: 8,
      borderWidth: 1,
      //elevation: 5,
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
    modalOKCancelButton: {
      alignItems: 'center',
      backgroundColor: COLOR.GRAY1,
      borderRadius: 5,
      elevation: 2,
      height: 48,
      justifyContent: 'center',
      padding: 10,
      width: 80,
    },
    modalTextInput: {
      backgroundColor: COLOR.WHITE,
      borderColor: COLOR.BLUE,
      borderRadius: 5,
      borderWidth: 1,
      height: 40,
      marginVertical: 5,
      paddingHorizontal: 5,
      width: 250,
    },
    modalTitle: {
      color: COLOR.BLACK,
      fontSize: 20,
      marginBottom: 15,
      textAlign: 'center',
    },
    resetText: {
      alignSelf: 'flex-end',
      justifyContent: 'space-between',
      marginVertical: 5,
    },
    underline: {
      color: COLOR.BLUE,
      textDecorationLine: 'underline',
    },
    passwordContainer: {
      flexDirection: 'row',
      alignItems: 'center',
      width: 250,
    },
    passwordInput: {
      flex: 1,
    },
    eyeIcon: {
      position: 'absolute',
      right: 10,
      padding: 5,
    },
    googleButton: {
      alignItems: 'center',
      backgroundColor: COLOR.WHITE,
      borderColor: COLOR.GRAY2,
      borderRadius: 5,
      borderWidth: 1,
      flexDirection: 'row',
      height: 48,
      justifyContent: 'center',
      marginTop: 10,
      width: 250,
    },
    googleButtonText: {
      color: COLOR.BLACK,
      fontSize: 16,
      marginLeft: 10,
    },
    infoText: {
      color: COLOR.GRAY3,
      fontSize: 12,
      marginTop: 8,
      textAlign: 'center',
      width: 250,
    },
    divider: {
      backgroundColor: COLOR.GRAY1,
      height: 1,
      marginVertical: 20,
      width: 250,
    },
    noteText: {
      color: COLOR.GRAY3,
      fontSize: 12,
      marginTop: 5,
      width: 250,
    },
  });

  useEffect(() => {
    setPassword('');
    setOldPassword('');
    setShowPassword(false);
    setShowOldPassword(false);
  }, [accountFormState]);

  return (
    <View style={styles.container}>
      <View
        style={{
          alignSelf: 'flex-end',
          margin: 10,
          marginTop: insets.top + 10,
          elevation: 5,
          zIndex: 5,
        }}
      >
        <Button testID="account-close" name="window-close" backgroundColor={COLOR.GRAY1} onPress={pressClose} />
      </View>

      <ScrollView
        contentContainerStyle={styles.modalCenteredView}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.modalFrameView}>
          <Image style={{ width: 60, height: 60 }} source={require('../../assets/icon.png')} />
          <Text style={styles.modalTitle}>{'EcorisMap'}</Text>
          <Text testID="account-title" style={styles.modalTitle}>
            {accountFormState === 'selectLoginMethod'
              ? `${t('Account.title.selectLoginMethod')}`
              : accountFormState === 'loginUserAccount'
              ? `${t('Account.title.login')}`
              : accountFormState === 'resetUserPassword'
              ? `${t('Account.title.resetUserPassword')}`
              : accountFormState === 'updateUserProfile'
              ? `${t('Account.title.updateUserProfile')}`
              : accountFormState === 'changeUserPassword'
              ? `${t('Account.title.changeUserPassword')}`
              : accountFormState === 'registEncryptPassword'
              ? `${t('Account.title.registEncryptPassword')}`
              : accountFormState === 'backupEncryptPassword'
              ? `${t('Account.title.backupEncryptPassword')}`
              : accountFormState === 'restoreEncryptKey'
              ? `${t('Account.title.restoreEncryptKey')}`
              : accountFormState === 'migrateEncryptPassword'
              ? `${t('Account.title.migrateEncryptPassword')}`
              : accountFormState === 'resetEncryptKey'
              ? `${t('Account.title.resetEncryptKey')}`
              : accountFormState === 'changeEncryptPassword'
              ? `${t('Account.title.changeEncryptPassword')}`
              : accountFormState === 'deleteUserAccount'
              ? `${t('Account.title.deleteUserAccount')}`
              : accountFormState === 'deleteAllProjects'
              ? `${t('Account.title.deleteAllProjects')}`
              : `${t('Account.title.createUserAccount')}`}
          </Text>

          {accountFormState === 'selectLoginMethod' && (
            <View style={{ alignItems: 'center' }}>
              <Pressable testID="account-connect-google" style={styles.googleButton} onPress={pressConnectGoogle}>
                <MaterialCommunityIcons name="google" size={20} color={COLOR.BLACK} />
                <Text style={styles.googleButtonText}>{`${t('Account.text.connectGoogle')}`}</Text>
              </Pressable>
              <Text style={styles.infoText}>{`${t('Account.text.connectGoogleInfo')}`}</Text>
              <View style={styles.divider} />
              <Pressable testID="account-org-login" onPress={changeLoginForm}>
                <Text style={styles.underline}>{`${t('Account.text.orgAccountLogin')}`}</Text>
              </Pressable>
              <Text style={styles.infoText}>{`${t('Account.text.orgAccountLoginInfo')}`}</Text>
            </View>
          )}

          {(accountFormState === 'signupUserAccount' ||
            accountFormState === 'loginUserAccount' ||
            accountFormState === 'resetUserPassword') && (
            <TextInput
              testID="account-email"
              style={[styles.modalTextInput, { borderColor: message === '' ? COLOR.BLUE : COLOR.RED }]}
              placeholder="email"
              placeholderTextColor={COLOR.GRAY3}
              autoComplete={'email'}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              textContentType="emailAddress"
              spellCheck={false}
              value={email}
              onChangeText={(text) => setEmail(text)}
            />
          )}
          {(accountFormState === 'changeUserPassword' || accountFormState === 'changeEncryptPassword') && (
            <View style={styles.passwordContainer}>
              <TextInput
                testID={accountFormState === 'changeEncryptPassword' ? 'account-old-pin' : 'account-old-password'}
                style={[styles.modalTextInput, styles.passwordInput, { borderColor: message === '' ? COLOR.BLUE : COLOR.RED }]}
                secureTextEntry={!showOldPassword}
                autoComplete={'password'}
                placeholder={t('Account.placeholder.changePassword')}
                placeholderTextColor={COLOR.GRAY3}
                value={oldPassword}
                onChangeText={(text) => setOldPassword(text)}
              />
              <Pressable testID="account-toggle-old-password" style={styles.eyeIcon} onPress={() => setShowOldPassword(!showOldPassword)}>
                <MaterialCommunityIcons name={showOldPassword ? 'eye-off' : 'eye'} size={20} color={COLOR.GRAY3} />
              </Pressable>
            </View>
          )}
          {accountFormState === 'signupUserAccount' && (
            <TextInput
              testID="account-password"
              style={[styles.modalTextInput, { borderColor: message === '' ? COLOR.BLUE : COLOR.RED }]}
              secureTextEntry={true}
              autoComplete={'new-password'}
              textContentType="newPassword"
              placeholder={t('Account.placeholder.password')}
              placeholderTextColor={COLOR.GRAY3}
              value={password}
              onChangeText={(text) => setPassword(text)}
            />
          )}
          {accountFormState === 'signupUserAccount' && (
            <Text style={styles.noteText}>{`${t('Account.text.signupOrgNote')}`}</Text>
          )}
          {(accountFormState === 'loginUserAccount' ||
            accountFormState === 'changeUserPassword' ||
            accountFormState === 'deleteUserAccount' ||
            accountFormState === 'changeEncryptPassword' ||
            accountFormState === 'registEncryptPassword' ||
            accountFormState === 'backupEncryptPassword' ||
            accountFormState === 'restoreEncryptKey' ||
            accountFormState === 'migrateEncryptPassword' ||
            accountFormState === 'resetEncryptKey' ||
            accountFormState === 'deleteAllProjects') && (
            <View style={styles.passwordContainer}>
              <TextInput
                testID={
                  accountFormState === 'loginUserAccount' ||
                  accountFormState === 'changeUserPassword' ||
                  accountFormState === 'deleteUserAccount' ||
                  accountFormState === 'resetEncryptKey' ||
                  accountFormState === 'deleteAllProjects'
                    ? 'account-password'
                    : 'account-pin'
                }
                style={[styles.modalTextInput, styles.passwordInput, { borderColor: message === '' ? COLOR.BLUE : COLOR.RED }]}
                secureTextEntry={!showPassword}
                autoComplete={'password'}
                placeholder={
                  accountFormState === 'changeUserPassword'
                    ? t('Account.placeholder.newPassword')
                    : accountFormState === 'loginUserAccount' ||
                      accountFormState === 'deleteUserAccount' ||
                      accountFormState === 'resetEncryptKey' ||
                      accountFormState === 'deleteAllProjects'
                    ? 'password'
                    : accountFormState === 'restoreEncryptKey' || accountFormState === 'migrateEncryptPassword'
                    ? t('Account.placeholder.pin')
                    : t('Account.placeholder.newPin')
                }
                placeholderTextColor={COLOR.GRAY3}
                value={password}
                onChangeText={(text) => setPassword(text)}
              />
              <Pressable testID="account-toggle-password" style={styles.eyeIcon} onPress={() => setShowPassword(!showPassword)}>
                <MaterialCommunityIcons name={showPassword ? 'eye-off' : 'eye'} size={20} color={COLOR.GRAY3} />
              </Pressable>
            </View>
          )}

          {accountFormState === 'updateUserProfile' && (
            <TextInput
              testID="account-display-name"
              style={[styles.modalTextInput, { borderColor: message === '' ? COLOR.BLUE : COLOR.RED }]}
              placeholder={t('Account.placeholder.displayName')}
              placeholderTextColor={COLOR.GRAY3}
              autoComplete={'name'}
              value={displayName}
              onChangeText={(text) => setDisplayName(text)}
            />
          )}
          {accountFormState === 'updateUserProfile' && (
            <TextInput
              testID="account-photo-url"
              style={[styles.modalTextInput, { borderColor: message === '' ? COLOR.BLUE : COLOR.RED }]}
              placeholder={t('Account.placeholder.iconURL')}
              placeholderTextColor={COLOR.GRAY3}
              value={photoURL}
              onChangeText={(text) => setPhotoURL(text)}
            />
          )}
          {message !== '' && (
            <View style={styles.message}>
              <Text testID="account-message" style={styles.messageText}>{message}</Text>
            </View>
          )}
          {(accountFormState === 'loginUserAccount' ||
            accountFormState === 'restoreEncryptKey' ||
            // 中断した登録（鍵リセット後のバックアップ）の続きで、前回のPINを思い出せないとき、リセットをやり直せるようにする。
            // 新しい鍵を作った直後の登録では出さない（これから決めるPINを「お忘れですか？」と尋ねることになる）
            (accountFormState === 'backupEncryptPassword' && isResumingKeyBackup)) && (
            <Pressable
              testID={accountFormState === 'loginUserAccount' ? 'account-reset-password' : 'account-reset-encrypt-key'}
              style={styles.resetText}
              onPress={accountFormState === 'loginUserAccount' ? changeResetPasswordForm : changeResetEncryptForm}
            >
              <Text style={{ fontSize: 12, color: COLOR.BLUE }}>{accountFormState === 'loginUserAccount' ? t('Account.text.forgetPassword') : t('Account.text.forgetEncryptPassword')}</Text>
            </Pressable>
          )}
          <Loading visible={isLoading} text="" />

          {accountFormState !== 'selectLoginMethod' && (
          <View style={styles.modalButtonContainer}>
            {accountFormState === 'loginUserAccount' ? (
              <Pressable testID="account-goto-signup" style={styles.resetText} onPress={changeSignUpForm}>
                <Text style={styles.underline}>{`${t('Account.text.createAccount')}`}</Text>
              </Pressable>
            ) : (
              <Text />
            )}
            <Pressable
              testID={
                accountFormState === 'loginUserAccount'
                  ? 'account-login'
                  : accountFormState === 'signupUserAccount'
                  ? 'account-signup'
                  : 'account-submit'
              }
              style={[styles.modalOKCancelButton, { backgroundColor: COLOR.BLUE }]}
              onPress={() =>
                accountFormState === 'loginUserAccount'
                  ? pressLoginUserAccount(email, password)
                  : accountFormState === 'changeUserPassword'
                  ? pressChangeUserPassword(oldPassword, password)
                  : accountFormState === 'resetUserPassword'
                  ? pressResetUserPassword(email)
                  : accountFormState === 'updateUserProfile'
                  ? pressUpdateUserProfile(displayName, photoURL)
                  : accountFormState === 'deleteUserAccount'
                  ? pressDeleteUserAccount(password)
                  : accountFormState === 'registEncryptPassword'
                  ? pressRegistEncryptPassword(password)
                  : accountFormState === 'changeEncryptPassword'
                  ? pressChangeEncryptPassword(oldPassword, password)
                  : accountFormState === 'backupEncryptPassword'
                  ? pressBackupEncryptPassword(password)
                  : accountFormState === 'restoreEncryptKey'
                  ? pressRestoreEncryptKey(password)
                  : accountFormState === 'migrateEncryptPassword'
                  ? pressMigrateEncryptPassword(password)
                  : accountFormState === 'resetEncryptKey'
                  ? pressResetEncryptKey(password)
                  : accountFormState === 'deleteAllProjects'
                  ? pressDeleteAllProjects(password)
                  : pressSignupUserAccount(email, password)
              }
            >
              <Text style={{ color: COLOR.WHITE }}>{`${t('Account.text.next')}`}</Text>
            </Pressable>
          </View>
          )}

          {(accountFormState === 'loginUserAccount' || accountFormState === 'signupUserAccount') && (
            <Pressable testID="account-back-to-select" style={{ marginTop: 20 }} onPress={changeSelectLoginMethodForm}>
              <Text style={{ fontSize: 12, color: COLOR.BLUE }}>{`${t('Account.text.backToSelectLogin')}`}</Text>
            </Pressable>
          )}
        </View>
      </ScrollView>
    </View>
  );
}
