import { execFileSync } from 'child_process';
import fs from 'fs';
import { expect, test } from '@playwright/test';
import {
  dataRows,
  dialogButton,
  fixture,
  importLayerFile,
  layerNames,
  layerRowIndex,
  okIfShown,
  openApp,
  openLayers,
} from '../support/app';

test.describe('12. ファイルの入出力', () => {
  test.beforeEach(async ({ page }) => {
    await openApp(page);
  });

  test('FILE-1 GeoJSONを取り込むと、レイヤと記録ができる', async ({ page }) => {
    await importLayerFile(page, '植物調査.geojson');
    expect(await layerNames(page)).toContain('植物調査.geojson');
    const i = await layerRowIndex(page, '植物調査.geojson');
    await page.getByTestId(`layers-row-${i}`).click();
    await expect(dataRows(page)).toHaveCount(8);
    // 属性が列になっている
    await expect(page.getByTestId('data-sort-種名')).toBeVisible();
    await expect(page.getByText('ブナ', { exact: true }).first()).toBeVisible();
  });

  test('FILE-4 エクスポート形式のZIP（レイヤ設定＋データ）を取り込める', async ({ page }) => {
    await importLayerFile(page, '植物調査.zip');
    expect(await layerNames(page)).toContain('植物調査');
    const i = await layerRowIndex(page, '植物調査');
    await page.getByTestId(`layers-row-${i}`).click();
    await expect(dataRows(page)).toHaveCount(8);
  });

  test('FILE-1b ライン・ポリゴンのGeoJSONを取り込める', async ({ page }) => {
    await importLayerFile(page, '調査ルート.geojson');
    await page.getByTestId('sheet-close').click();
    await importLayerFile(page, '植生区画.geojson');
    const names = await layerNames(page);
    expect(names).toContain('調査ルート.geojson');
    expect(names).toContain('植生区画.geojson');
    let i = await layerRowIndex(page, '調査ルート.geojson');
    await page.getByTestId(`layers-row-${i}`).click();
    await expect(dataRows(page)).toHaveCount(2);
    await page.getByTestId('sheet-back').click();
    i = await layerRowIndex(page, '植生区画.geojson');
    await page.getByTestId(`layers-row-${i}`).click();
    await expect(dataRows(page)).toHaveCount(4);
  });

  test('FILE-6 データ一覧からエクスポートでき、内容が合っている', async ({ page }) => {
    await importLayerFile(page, '植物調査.zip');
    const i = await layerRowIndex(page, '植物調査');
    await page.getByTestId(`layers-row-${i}`).click();
    await page.getByTestId('data-check-all').click();
    const downloadPromise = page.waitForEvent('download', { timeout: 60_000 });
    await page.getByTestId('data-export').click();
    // 開始前に件数の確認が出る
    await expect(page.getByTestId('dialog-message')).toHaveText('8件のデータをエクスポートします。');
    await dialogButton(page, 'OK').click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.zip$/);
    const file = await download.path();
    expect(fs.statSync(file).size).toBeGreaterThan(500);
    // ZIPの中に、レイヤ設定とデータ（GeoJSON・CSV）が入っている
    const entries = execFileSync('unzip', ['-Z1', file], { encoding: 'utf8' });
    expect(entries).toMatch(/\.json/);
    expect(entries).toMatch(/\.geojson/);
    expect(entries).toMatch(/\.csv/);
  });

  test('FILE-12 グループを中身ごとエクスポートし、取り込み直せる', async ({ page }) => {
    await importLayerFile(page, '植物調査.zip');
    await importLayerFile(page, '調査ルート.zip');
    // グループを作り、一覧の先頭2つのレイヤを入れる
    await page.getByTestId('layers-add-group').click();
    await page.getByTestId('textdialog-input').fill('調査A');
    await page.getByTestId('textdialog-ok').click();
    await expect.poll(async () => (await layerNames(page))[0]).toBe('調査A');
    for (const [position, name] of ['植物調査', '調査ルート'].entries()) {
      let i = await layerRowIndex(page, name);
      // 1つずつ上げて、グループのすぐ下まで動かす
      while (i > position + 1) {
        await page.getByTestId(`layers-up-${i}`).click();
        await expect.poll(() => layerRowIndex(page, name)).toBeLessThan(i);
        i = await layerRowIndex(page, name);
      }
      // すぐ下に着いてからもう一度上げると、位置は変わらずグループに入る
      await page.getByTestId(`layers-up-${i}`).click();
    }
    const before = await layerNames(page);
    expect(before.slice(0, 3)).toEqual(['調査A', '植物調査', '調査ルート']);

    await page.getByTestId('layers-settings-0').click();
    const exportGroup = async (choice: string) => {
      await page.getByTestId('layeredit-export').click();
      await expect(page.getByTestId('dialog-message')).toHaveText(
        'グループ「調査A」を、中の2個のレイヤごとエクスポートします。'
      );
      const downloadPromise = page.waitForEvent('download', { timeout: 60_000 });
      await dialogButton(page, choice).click();
      const download = await downloadPromise;
      expect(download.suggestedFilename()).toMatch(/^group_調査A_.*\.zip$/);
      await expect(page.getByTestId('dialog-message')).toHaveText('データを保存しました。');
      await page.getByTestId('dialog-button-0').click();
      await expect(page.getByTestId('dialog-message')).toBeHidden();
      return download.path();
    };
    const settingsOnly = execFileSync('unzip', ['-Z1', await exportGroup('設定のみ')], { encoding: 'utf8' });
    expect(settingsOnly).not.toMatch(/\.(geojson|csv)/);
    const file = await exportGroup('データも含める');
    await page.getByTestId('sheet-back').click();

    // 元のグループを残したまま取り込むと、同じ構成のグループが末尾に増える（置き換えの確認は出ない）
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('layers-import').click()]);
    await chooser.setFiles({ name: 'group.zip', mimeType: 'application/zip', buffer: fs.readFileSync(file) });
    await expect(page.getByTestId('dialog-message')).toHaveText('ファイルをインポートしました。', { timeout: 30_000 });
    await page.getByTestId('dialog-button-0').click();
    await expect.poll(() => layerNames(page)).toEqual([...before, '調査A', '植物調査', '調査ルート']);

    // 取り込んだ側のレイヤにもデータが入っている
    await page.getByTestId(`layers-row-${before.length + 1}`).click();
    await expect(dataRows(page)).toHaveCount(8);
    await page.getByTestId('sheet-back').click();
    // 取り込んだグループを閉じると、中の2つが隠れる（グループに入っている）
    await page.getByTestId(`layers-row-${before.length}`).click();
    await expect.poll(() => layerNames(page)).toEqual([...before, '調査A']);
  });

  test('FILE-13 レイヤ設定から、データも含めるか設定のみかを選んでエクスポートできる', async ({ page }) => {
    await importLayerFile(page, '植物調査.zip');
    const exportLayer = async (choice?: string) => {
      const downloadPromise = page.waitForEvent('download', { timeout: 60_000 });
      await page.getByTestId('layeredit-export').click();
      if (choice !== undefined) {
        await expect(page.getByTestId('dialog-message')).toHaveText(
          'レイヤ「植物調査」をエクスポートします。記録は8件です。'
        );
        await dialogButton(page, choice).click();
      }
      const download = await downloadPromise;
      expect(download.suggestedFilename()).toMatch(/^layer_.*\.zip$/);
      await expect(page.getByTestId('dialog-message')).toHaveText('データを保存しました。');
      await page.getByTestId('dialog-button-0').click();
      await expect(page.getByTestId('dialog-message')).toBeHidden();
      return download.path();
    };
    const entries = (file: string) => execFileSync('unzip', ['-Z1', file], { encoding: 'utf8' });

    await page.getByTestId(`layers-settings-${await layerRowIndex(page, '植物調査')}`).click();
    const settingsOnly = entries(await exportLayer('設定のみ'));
    expect(settingsOnly).toMatch(/\.json/);
    expect(settingsOnly).not.toMatch(/\.(geojson|csv)/);
    const file = await exportLayer('データも含める');
    expect(entries(file)).toMatch(/\.csv/);
    const geojson = execFileSync('unzip', ['-p', file, '*.geojson'], { encoding: 'utf8' });
    expect(JSON.parse(geojson).features).toHaveLength(8);
    await page.getByTestId('sheet-back').click();

    // 記録が無いレイヤは、聞かずに設定だけを書き出す
    await page.getByTestId(`layers-settings-${await layerRowIndex(page, 'ポイント')}`).click();
    expect(entries(await exportLayer())).not.toMatch(/\.(geojson|csv)/);
  });

  test('ERR-1 対応していない内容のファイルを取り込むと、エラーが出てレイヤは増えない', async ({ page }) => {
    await openLayers(page);
    const before = await layerNames(page);
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('layers-import').click()]);
    await chooser.setFiles({ name: 'broken.geojson', mimeType: 'application/geo+json', buffer: Buffer.from('{"type": "Feat') });
    await expect(page.getByTestId('dialog-message')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('dialog-message')).not.toHaveText('ファイルをインポートしました。');
    await page.getByTestId('dialog-button-0').click();
    expect(await layerNames(page)).toEqual(before);
  });

  test('FILE-5 地図へファイルをドラッグ＆ドロップして取り込める', async ({ page }) => {
    // ファイルを持った DataTransfer を作り、地図の上に落とす
    const content = fs.readFileSync(fixture('植物調査.geojson'), 'utf-8');
    const dataTransfer = await page.evaluateHandle((text) => {
      const dt = new DataTransfer();
      dt.items.add(new File([text], '植物調査.geojson', { type: 'application/geo+json' }));
      return dt;
    }, content);
    for (const type of ['dragenter', 'dragover', 'drop']) {
      await page.dispatchEvent('.dropzone', type, { dataTransfer });
    }
    await okIfShown(page, 30_000);
    await openLayers(page);
    await expect.poll(() => layerNames(page)).toContain('植物調査.geojson');
    const i = await layerRowIndex(page, '植物調査.geojson');
    await page.getByTestId(`layers-row-${i}`).click();
    await expect(dataRows(page)).toHaveCount(8);
  });
});
