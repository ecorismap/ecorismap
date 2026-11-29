import React from 'react';
import { Modal, StyleSheet, Switch, Text, View } from 'react-native';
import { COLOR } from '../../constants/AppConstants';
import { useGnssAveraging } from '../../hooks/useGnssAveraging';
import { t } from '../../i18n/config';
import { estimateHorizontalAccuracy, fixQualityColor, fixQualityLabel, formatAccuracy } from '../../lib/gnss/toLocation';
import { Pressable } from '../atoms/Pressable';
import { DialogButton, DialogButtonRow } from '../molecules/DialogButton';

const TARGET_COUNTS = [5, 10, 30, 60];

/** 外部GNSS受信機または内蔵GPSの複数エポックを平均して1点を記録する。requestGnssAveragingAsync で開く */
export const HomeModalGnssAveraging = React.memo(() => {
  const {
    visible,
    source,
    phase,
    targetCount,
    setTargetCount,
    fixOnly,
    setFixOnly,
    latestFix,
    result,
    start,
    stop,
    finish,
    cancel,
  } = useGnssAveraging();

  const count = result?.count ?? 0;
  const progress = Math.min(1, count / targetCount);
  // 収集中に条件を変えると集めたエポックが混ざるので触らせない
  const isCollecting = phase === 'collecting';

  return (
    <Modal animationType="none" transparent={true} visible={visible} onRequestClose={cancel}>
      <View style={styles.centeredView}>
        <View style={styles.frame}>
          <Text style={styles.title}>{`${t('GpsSettings.externalGnss.averaging.title')}`}</Text>

          <View style={styles.row}>
            {latestFix !== null ? (
              <>
                <View style={[styles.badge, { backgroundColor: fixQualityColor(latestFix.fixQuality) }]}>
                  <Text style={styles.badgeText}>
                    {source === 'external'
                      ? fixQualityLabel(latestFix.fixQuality)
                      : `${t('GpsSettings.externalGnss.fallback')}`}
                  </Text>
                </View>
                <Text style={styles.note}>{formatAccuracy(estimateHorizontalAccuracy(latestFix))}</Text>
              </>
            ) : (
              <Text style={styles.note}>{`${t('GpsSettings.externalGnss.waitingPosition')}`}</Text>
            )}
          </View>

          <Text style={styles.label}>{`${t('GpsSettings.externalGnss.averaging.epochs')}`}</Text>
          <View style={[styles.row, isCollecting && styles.disabled]}>
            {TARGET_COUNTS.map((n) => (
              <Pressable
                key={n}
                testID={`home-averaging-count-${n}`}
                style={[styles.segment, targetCount === n && styles.segmentSelected]}
                disabled={isCollecting}
                onPress={() => setTargetCount(n)}
              >
                <Text style={targetCount === n ? styles.segmentTextSelected : undefined}>{n}</Text>
              </Pressable>
            ))}
          </View>

          {source === 'external' && (
            <View style={[styles.row, styles.switchRow, isCollecting && styles.disabled]}>
              <Text style={styles.flex}>{`${t('GpsSettings.externalGnss.averaging.fixOnly')}`}</Text>
              <Switch testID="home-averaging-fix-only" value={fixOnly} disabled={isCollecting} onValueChange={setFixOnly} />
            </View>
          )}

          <View style={styles.progressTrack}>
            <View style={[styles.progressBar, { width: `${progress * 100}%` }]} />
          </View>
          <Text testID="home-averaging-progress" style={styles.progressText}>
            {`${t('GpsSettings.externalGnss.averaging.collected', { count, target: targetCount })}`}
          </Text>
          {result !== null && (
            <Text style={styles.note}>
              {`${t('GpsSettings.externalGnss.averaging.spread')} ${formatAccuracy(result.horizontalSpread)}` +
                (result.verticalSpread !== null ? ` / ${formatAccuracy(result.verticalSpread)}` : '') +
                `  ${t('GpsSettings.externalGnss.accuracy')} ${formatAccuracy(result.location.accuracy)}`}
            </Text>
          )}

          <DialogButtonRow>
            <DialogButton
              testID="home-averaging-cancel"
              label={`${t('common.cancel')}`}
              variant="cancel"
              onPress={cancel}
            />
            {phase === 'idle' && (
              <DialogButton
                testID="home-averaging-start"
                label={`${t('GpsSettings.externalGnss.averaging.start')}`}
                onPress={start}
              />
            )}
            {phase === 'collecting' && (
              <DialogButton
                testID="home-averaging-stop"
                label={`${t('GpsSettings.externalGnss.averaging.stop')}`}
                onPress={stop}
              />
            )}
            {phase === 'done' && (
              <>
                <DialogButton
                  testID="home-averaging-restart"
                  label={`${t('GpsSettings.externalGnss.averaging.restart')}`}
                  variant="secondary"
                  onPress={start}
                />
                <DialogButton
                  testID="home-averaging-record"
                  label={`${t('GpsSettings.externalGnss.averaging.record')}`}
                  onPress={finish}
                />
              </>
            )}
          </DialogButtonRow>
        </View>
      </View>
    </Modal>
  );
});

const styles = StyleSheet.create({
  badge: {
    borderRadius: 4,
    marginRight: 8,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  badgeText: {
    color: COLOR.WHITE,
    fontSize: 12,
    fontWeight: '700',
  },
  centeredView: {
    alignItems: 'center',
    backgroundColor: COLOR.ALFAGRAY,
    flex: 1,
    justifyContent: 'center',
  },
  disabled: {
    opacity: 0.4,
  },
  flex: {
    flex: 1,
  },
  frame: {
    backgroundColor: COLOR.WHITE,
    borderRadius: 16,
    elevation: 5,
    paddingHorizontal: 20,
    paddingVertical: 18,
    width: '90%',
  },
  label: {
    color: COLOR.GRAY4,
    fontSize: 12,
    marginBottom: 4,
    marginTop: 12,
  },
  note: {
    color: COLOR.GRAY4,
    fontSize: 13,
  },
  progressBar: {
    backgroundColor: COLOR.BLUE,
    height: 8,
  },
  progressText: {
    fontSize: 14,
    marginBottom: 4,
    marginTop: 6,
  },
  progressTrack: {
    backgroundColor: COLOR.GRAY1,
    borderRadius: 4,
    height: 8,
    marginTop: 14,
    overflow: 'hidden',
  },
  row: {
    alignItems: 'center',
    flexDirection: 'row',
  },
  segment: {
    alignItems: 'center',
    borderColor: COLOR.GRAY2,
    borderRadius: 5,
    borderWidth: 1,
    marginRight: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  segmentSelected: {
    backgroundColor: COLOR.BLUE,
    borderColor: COLOR.BLUE,
  },
  segmentTextSelected: {
    color: COLOR.WHITE,
  },
  switchRow: {
    marginTop: 12,
  },
  title: {
    fontSize: 18,
    marginBottom: 10,
    textAlign: 'center',
  },
});
