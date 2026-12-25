# Change Log

## [0.7.2]　- Unreleased

- Added optional two-step verification for organization accounts, using SMS (Japanese mobile numbers) or an authenticator app. Set it up from "Two-step verification" in the account settings. On a new device, accounts with two-step verification normally receive the encryption key without entering the PIN. Versions 0.7.1 and earlier cannot sign in to an account that has it set up, so update every device first
- Exporting from the layer settings screen now lets you choose between including the data (records and photos) and the settings only. Exporting a layer group writes out the layers inside it together, and importing the file restores the whole group
- Layers with common project data can now also be exported from the data list
- Added a control to the style settings that changes the transparency of all category colors at once. Also fixed fully transparent colors turning opaque when picked in the color picker
- The project list appears faster, and loading it can be cancelled. Projects also open faster, and dictionaries that have not changed are no longer downloaded again
- "Purpose" in the layer settings is now called "Dedicated tools" and is shown only for layers created from the vegetation map and raptor flight presets
- Added recording and export of a diagnostic log for location tracking (GPS settings, iOS/Android), to help investigate missing tracks. It is off by default and is never sent automatically
- Added shapefile (shp) import on the web, including projected coordinate systems and Shift-JIS attributes
- Fixed large data (around one million vertices) not being saved on the web and disappearing after a reload
- Fixed polygon labels and lines being hidden behind polygon fills on the web
- Fixed the map no longer responding to touch on iOS after opening a project that loads quickly, or after the update information was shown at startup
- Fixed dictionaries failing to download on newly installed devices
- Fixed a common layer staying selected as the editing layer after opening a project, and an unnecessary edit mode confirmation when editing common layers in setting mode
- Fixed the OK button of input dialogs being hidden by the keyboard on small screens
- Fixed an encryption error being shown instead of a prompt to log in again when the login session had been invalidated

- 組織アカウントで二段階認証を使えるようになりました（任意）。SMS（日本の携帯電話番号）か認証アプリを、アカウントの設定の「二段階認証」から登録します。登録すると、新しい端末では原則PINを入力せずに暗号化キーを受け取れます。0.7.1以前の版では、登録したアカウントでログインできません。先にすべての端末を更新してください
- レイヤ設定のエクスポートで、データ（記録と写真）も含めるか、設定のみかを選べるようになりました。レイヤグループは、中のレイヤごとまとめて書き出し、取り込むとグループごと戻せます
- 共通データのレイヤを、データ一覧からもエクスポートできるようにしました
- スタイル設定で、色分けの透明度をまとめて変更できるようになりました。カラーピッカーで完全な透明を選ぶと不透明になる不具合も修正しました
- プロジェクト一覧の表示を速くし、取得中にキャンセルできるようにしました。プロジェクトを開く処理も速くし、変わっていない辞書は取り直さないようにしました
- レイヤ設定の「用途」を「専用ツール」に改め、植生図・猛禽類の飛翔のプリセットから作ったレイヤだけに表示するようにしました
- 位置情報の診断ログを記録・書き出しできるようにしました（GPS設定、iOS・Android）。軌跡が記録されないときの調査用です。既定ではオフで、自動で送信されることはありません
- Web版で、シェープファイル（shp）を取り込めるようになりました。平面直角座標系などの座標や、Shift-JISの属性にも対応しています
- Web版で、大きなデータ（100万頂点ほど）が保存されず、再読み込みで消える不具合を修正しました
- Web版で、ポリゴンのラベルやラインが、ポリゴンの塗りに隠れる不具合を修正しました
- iOSで、すぐに開けるプロジェクトを開いたあとや、起動時に更新情報が出たあとに、地図が操作を受け付けなくなる不具合を修正しました
- インストールしたばかりの端末で、辞書を取得できない不具合を修正しました
- プロジェクトを開いたあと共通レイヤが編集レイヤのまま残る不具合と、設定モードで共通レイヤを編集すると編集モードの確認が余計に出る不具合を修正しました
- 小さい画面で、入力ダイアログのOKボタンがキーボードに隠れる不具合を修正しました
- ログインが無効になっているときに、ログインし直しの案内ではなく暗号化のエラーが出る不具合を修正しました

## [0.7.1]　- 2026-12-06

- The app no longer communicates with the external encryption service used by earlier versions (Virgil Security). Encryption keys are managed entirely with EcorisMap's own servers and your device. As a result:
  - Encryption keys registered only with the previous method can no longer be restored. At login, the app asks you to register a new encryption key; shared projects open again after an administrator re-shares the key
  - Projects still using the previous encryption scheme cannot be opened. "Migrate encryption scheme" and "Convert old data" have been removed from the project list
  - Records left in the previous encryption format are skipped without a warning when a project is opened
- External GNSS receivers can now also be used on iOS, connected over Bluetooth LE (Nordic UART), with RTK positioning through the built-in NTRIP client. USB and classic Bluetooth (SPP) connections remain Android only
- On iOS, converting voice input to its reading (katakana) in dictionary fields now uses the OS, and the bundled Japanese dictionary (about 50 MB) has been removed, making the app smaller
- Fixed the Bluetooth LE connection to an external GNSS receiver being dropped as soon as NTRIP corrections were sent to the receiver, on Android 14 and later
- Fixed "Forgot your PIN?" being shown on the screen for registering a new encryption key, where the PIN is yet to be chosen. It is now shown only when resuming a registration that was interrupted
- Fixed the closed bottom sheet coming back on the web, with its close button no longer working, when keyboard focus moved to the close button

- 以前のバージョンで使っていた外部の暗号サービス（Virgil Security）との通信をやめました。暗号化キーは、EcorisMapのサーバーと端末だけで管理します。これに伴い、次の点が変わります
  - 以前の方式でだけ登録されている暗号化キーは復元できません。ログイン時に新しい暗号化キーの登録を案内します。共有プロジェクトは、管理者が暗号化キーを再共有すると開けるようになります
  - 以前の暗号方式のままのプロジェクトは開けません。プロジェクト一覧の「暗号方式の移行」「旧データの変換」は削除しました
  - 以前の暗号方式のまま残っている記録は、プロジェクトを開くときに警告を出さずに読み飛ばします
- iOSでも外部GNSS受信機を使えるようになりました。Bluetooth（BLE / Nordic UART）でつなぎ、内蔵のNTRIPクライアントでRTK測位ができます。USBと従来のBluetooth（SPP）での接続はAndroidのみです
- iOSで、辞書入力欄の音声入力を読み（カタカナ）へ直す処理をOSの機能に置き換え、同梱していた日本語辞書（約50MB）を外しました。アプリのサイズが小さくなります
- Android 14以降で、Bluetooth（BLE）でつないだ外部GNSS受信機にNTRIPの補正を送り始めると、接続が切れる不具合を修正しました
- 新しい暗号化キーを登録する画面（これからPINを決める画面）に「PINをお忘れですか？」が出ていたのを修正しました。中断した登録を再開するときだけ出します
- Web版で、閉じたシートの×にキーボードのフォーカスが移ると、シートが画面に戻って×が効かなくなる不具合を修正しました

## [0.7.0]　- 2026-12-02

- Added a 3D terrain view to the iOS/Android app. Layer data and vector PMTiles are drawn on the terrain and can be tapped to show their attributes, and the compass, GPS location marker and the track being recorded are shown in 3D
- Added track replay and the track summary focus marker to the 3D view
- Added "View from here": open the 3D view from the eye level of a point chosen in the long-press menu (2D or 3D), snapping to your current location or a nearby point. It shows peak names, supports telephoto and wide angle with sharper tiles in the viewing direction, lets you raise the eye height up to 5000 m, and hides the track being recorded. Also available on the web
- Added a mode to "View from here" that turns the view with the direction your device faces (tap the compass), and "View from my spot" now also follows your current location
- Added peak names (▲ name and elevation) to the 3D view and as an option on the 2D map. High peaks such as Mt. Fuji are labeled from far away
- Added the GEBCO bathymetry map in 3D (color relief with seafloor terrain), on iOS/Android and the web
- In the 3D view, the Google standard map and satellite imagery are replaced with the GSI standard map and seamless aerial photos, because Google's map imagery cannot be shown in 3D
- The 2D map can now be rotated with two fingers, as in the 3D view. While rotated, the compass points to the map's north and tapping it returns to north up; the current location marker, line arrows and brush symbols keep their real-world directions. Rotation is disabled while drawing or using tools, and when the 3D view is opened from a rotated map it keeps the direction
- Added support for external GNSS receivers on Android (USB serial and Bluetooth LE / Nordic UART) with a built-in NTRIP client that relays corrections to the receiver for RTK positioning (NTRIP v1/v2, mountpoint list from the source table, optional GGA for VRS). The receiver's position is used for the current location, tracks and points, falling back to the built-in GPS when it stops for 5 seconds. The GPS button shows the fix type (FIX/FLOAT/DGPS/SPP), and a long press shows accuracy, satellites, HDOP, elevation, ellipsoidal height and the NTRIP status. Long-pressing the current location shows the measured elevation and coordinates to 8 decimal places. The app reconnects to the last receiver (and NTRIP) automatically at launch and when returning to the app, unless you disconnected it
- Added position averaging (5–60 epochs, optionally RTK FIX only) when adding a point at the current location or updating a point's position with "Edit position"
- Points recorded with an external receiver keep the fix type, accuracy, measured elevation (antenna height subtracted) and ellipsoidal height. They are shown in the data edit screen and exported as extra columns in CSV/GeoJSON
- Tracks recorded with an external receiver can be thinned by accuracy or by distance and keep the fix type and ellipsoidal height (exported as geoidheight in GPX). The new track layer color type "GNSS quality" colors them by fix type (FIX green / FLOAT orange) in 2D and 3D, and is switched on automatically the first time such a track is saved. Tapping a track point shows the fix type and accuracy
- Added connection to external GNSS receivers over classic Bluetooth (SPP) on Android, for receivers that do not offer Bluetooth LE. Pair the receiver in the Android Bluetooth settings and choose it under "Bluetooth (paired)" in the GPS settings
- Added recording of the raw output of an external GNSS receiver and the NTRIP corrections to files, for post-processing (PPK) with tools such as RTKLIB. Recording is started and stopped in the GPS settings, where the recorded files can be shared as a zip or deleted
- Added distance measurement to the 3D view (iOS/Android and the web). Distance measurement, in 2D as well, now also shows the distance along the terrain, the elevations of the start and end points and their difference
- On the web, maps with "High resolution" turned on are now drawn sharper on high-DPI screens
- Added PMTiles maps (vector, raster and pbf) to PDF export
- Added the recorder's name and line color to the track popup and the track summary, so you can tell whose track it is in a shared project
- Added bulk resharing of encryption keys: administrators can find the members who reset their key in all the projects they manage and reshare the key with them at once from the key button in the project list
- Before the encryption key is reset, the app now shows how many shared projects will not open until the key is reshared and how many of your own projects can never be decrypted again. "Forgot your encryption password (PIN)?" is now a separate link from the login password reset
- Administrators can now remove members from a shared project. Previously only the owner could
- Changed encryption key management: keys for new registrations and key resets are now created on the device, and the key check at login no longer waits for the external key service, so logging in is not held up when that service is slow. Logging in no longer shows the "encryption key restored" message
- Added bulk conversion of data left in the old encryption format on the web. "Convert old data" and "Migrate encryption" in the project list convert it without opening each project; the migration can be run by owners and administrators
- Added a connection to Claude Desktop on the web (read-only). With the EcorisMap extension, Claude on your PC can read your shared projects, and the data is decrypted on that PC. Set it up from "Connect with Claude desktop" in the account settings
- Improved track export: before starting, it shows the number of points and photos and lets you include photos or export the track only, and it can be cancelled with progress shown. Export from the data list also asks for confirmation, shows progress and can be cancelled
- Improved elevation data by unifying the source to Mapterhorn and decoding it natively, which makes the 3D view, viewshed and long-press elevation much faster
- Improved elevation data downloads to also fetch the surrounding area used for the distant view in 3D
- Improved the project edit screen to show the progress indicator immediately after pressing Save. Previously it appeared only after the member lookup (Functions/Virgil) had finished, so the screen looked frozen for several seconds
- Updated the background location library (react-native-background-geolocation 5.1.1 → 5.8.2, native SDK 4.1 → 4.7.8 on Android / 4.8.2 on iOS). This brings upstream fixes for a freeze (ANR) at launch on Android, and for tracking that could stop on Android (foreground service start/stop races, the activity being recreated being mistaken for app termination, duplicated event listeners, re-registering location subscriptions Play Services had dropped, memory growing with every recorded location during long tracking, and locations piling up without limit after the app was reopened while tracking continued in the background) and on iOS (a future-stamped fix blocking all later locations until restart, tracking stuck stationary after a failed location request). Only the location permission is now requested, so iOS no longer asks for Motion & Fitness
- Changed how tiles are stored for maps with "Y-axis inversion (TMS)" turned on, so that their downloaded tiles are shown correctly offline. On iOS/Android, the tiles already downloaded or cached for these maps are deleted once after the update and their downloaded areas are removed. Likewise, hillshade and color relief maps that used the old elevation source are switched to Mapterhorn, and their downloaded or cached tiles and downloaded areas are deleted once. Download those areas again if you need them offline. PDF maps and PMTiles are not affected
- The Delete button for a project is now shown only to the project owner, and only the owner can delete it. Deleting a project now also deletes its photos and PDF maps in the cloud
- In shared projects, only administrators can now edit or delete other members' records and template records, and their edits and deletions now reach every member (previously a deleted record came back at the next sync)
- While a track is being recorded, switching or closing a project, logging out, restoring or opening data in the settings screen, and moving to the Project, Settings or Login screen now ask you to stop and save the track first. Previously, moving to those screens could drop track points
- Restoring a backup or clearing data now keeps device settings such as the GNSS antenna height and turns off location sharing. The automatic backup made before a restore is kept apart from the five backup generations, and the app asks before continuing if that backup could not be made
- Polygons are no longer simplified on import. Only files with more than 50,000 vertices ask whether to simplify them
- Fixed attribute values becoming blank after renaming an attribute in the layer settings. Labels, color coding and sorting that refer to the attribute are also updated, and duplicate attribute names can no longer be saved
- Fixed vector tile styles that use expressions such as match for properties other than color: on iOS the layer disappeared and on Android the whole style fell back to the default
- Fixed changes made just before closing the app (such as settings, layer edits, or dismissing the update info) sometimes not being saved, which made the update info appear again at every launch
- Fixed export on Android getting stuck at "Creating file" because the destination choice could not be tapped
- Fixed the whole screen turning white on the web when a PMTiles style could not be loaded
- Fixed the PDF export window on the web closing without showing the print dialog
- Fixed the photo picker appearing after every shot on Android 14+ when only selected photos are allowed
- Fixed the heading in compass-follow mode wandering on Android when the device is held upright
- Fixed saving in the data edit screen discarding the elevation and accuracy of points recorded at the current location
- Fixed "Current location" in "Edit position" adding a new point instead of setting the position of the point being edited
- Fixed photos possibly being lost when ⇨ (next record) and Save were pressed in quick succession during unsaved edits and "Discard" was chosen afterwards
- When sending data or saving project settings, photos whose files cannot be read on the device are no longer skipped silently: the rest is still sent, and the app then tells you how many photos could not be sent
- Fixed photos not being uploaded to the cloud on iOS. Photo uploads that fail are now reported after saving and retried next time
- Fixed HEIC photos picked from the iPhone library not uploading to the cloud. They are now converted to JPEG, keeping the location, date and orientation
- Fixed photos on iOS showing only as thumbnails, missing from exports or failing to sync after the app was updated
- Fixed other photo issues: deleting rows in cloud data management also deleting photos of the remaining data, clearing the map cache deleting photos, duplicated records and copied templates sharing photos with the original, and photos and input being lost when the camera screen was recreated on Android
- Fixed several cases where shared project data could be lost silently during sync: the cloud data being replaced after a project failed to open or decrypt, edits by another administrator to common data being lost, common data being deleted for everyone when saving project settings, and child records disappearing after reordering. Saving project settings now asks before overwriting settings saved from another device
- Fixed import and export silently changing or losing data: 0 becoming blank, CSV values with line breaks splitting records, map memo stamps and line styles not being restored, and track lines exported white in KML. Imports now report failed, skipped or missing features and photos, and replace-import deletes the existing data only after the file has been converted
- Improved import: GPX routes, KML MultiGeometry and polygon holes, Shift_JIS CSV, points from latitude/longitude columns in CSV, and mixed GeoJSON split into layers by geometry type. ZIP files that expand to more than 500 MB are rejected
- Fixed offline map issues: clearing the cache deleting PDF maps and imported styles, PMTiles downloads saving tiles in the wrong format or zoom range, temporary server errors deleting tiles that were already downloaded, PMTiles on Android not updating when switching between offline and online, maps not updating after their URL was changed (the old tiles are now deleted), and only the first shared style being loaded when opening a project. Downloads now report failed tiles, show incomplete areas with dashed lines and stop as soon as you press Stop. On iOS, the map tile folder, which also holds imported PDF maps, is no longer included in iCloud or device backups. After restoring an iPhone from a backup, import your PDF maps again (keep the original PDF files)
- Importing a PDF map now shows a message while it is being converted, which can take tens of seconds
- Fixed track recording issues and added guidance: when location permission is denied or only approximate location is allowed, when a track with fewer than two points is not saved, and the time recording stopped when the app was closed on iOS. An external receiver that disconnects during recording is reconnected automatically, and GeoJSON export and import keep the elevation and the time and accuracy of each track point
- Fixed data editing issues: a shape returning to its old position when attributes were saved after editing the position, table values being cleared after editing the table's columns, checks moving to other records when the filter in the data list changed, 0 shown as blank in text fields, the input error message appearing twice when Save was pressed with an invalid value, and the drawing buttons disappearing when "Edit position" was pressed again right after finishing it. Changing a field's type now asks for confirmation with the number of values that will change or be lost, and serial numbers continue from the largest number in the whole layer
- Fixed a quick drag of a line or polygon vertex deleting the vertex instead of moving it (or finishing the polygon when dragging its first vertex)
- Fixed project and account issues: settings mode staying on after opening another project so that the administrator's own records were distributed as templates, members being unable to open a project after the pending member check, and the project list becoming empty on reload. If a project fails to open, it is now closed with a message, signing in with a different account asks before closing the previous user's project, and an expired session is detected
- The app now warns when data cannot be saved because the device is low on storage. On the web, opening a new tab no longer deletes PDF maps and PMTiles imported in other tabs
- Fixed the proximity alert voice not playing while the iPhone screen is locked
- Fixed differences between the web and mobile versions, such as date and time values saved in a locale-specific format on mobile, arrowheads and brush symbols pointing the wrong way on a rotated map on the web, and the layer edit panel on the web shifting after choosing from a picker so that Save could not be pressed
- Fixed the screen no longer responding to taps on iOS after downloading a photo from the photo viewer
- Fixed PMTiles maps registered by URL disappearing when zoomed in beyond their maximum zoom. The maximum zoom is now read from the file when the map is saved
- Fixed importing a broken style JSON making the map disappear without any message, and a loaded style replacing the current one even when you left the map edit screen without saving. A style that cannot be read is now rejected with a message, and the style is written only when the map is saved
- Fixed saving project settings from an out-of-date project list overwriting member changes made on another device. The app now checks the cloud before saving and asks you to refresh the list
- Fixed saving project settings failing right after the app was launched
- Fixed the bottom sheet opening again by itself when it was closed right after being opened
- Fixed points near the edge of the screen not being drawn on the web until the map was moved after launch, and a point or stroke being drawn under the map's zoom buttons when they were pressed while a drawing tool was active
- Fixed opening a project without a connection replacing the records on the device with old or empty data instead of failing. The app now checks the connection before opening
- Fixed points on the screen flickering constantly on iOS while the current location marker was turning with the device's heading
- Fixed GeoJSON and GPX files imported with the file picker on iOS being imported again at the next launch
- Fixed the current location follow mode turning off by itself on the web, and choosing a color swatch on the web making the color opaque
- Fixed the OK and Cancel buttons of several dialogs (such as the proximity alert settings) both being gray and hard to tell apart. Confirm is now blue, and the order is Cancel on the left and confirm on the right
- Fixed bulk resharing of encryption keys showing an ID instead of the e-mail address for members of archived projects
- Fixed many other issues found in code reviews
- Fixed several security issues found in a security review

- iOS/Androidアプリに3D地形表示を追加しました。レイヤのデータとベクタのPMTilesを地形の上に描き、タップで属性を表示できます。コンパス、GPSの現在地マーカー、記録中の軌跡も3Dで表示します
- 3D表示に軌跡のリプレイと、軌跡サマリーのフォーカスマーカーを追加しました
- 「ここからの眺望」を追加しました。2D・3Dの長押しメニューで選んだ地点（現在地や近くのポイントへスナップ）に立った目線で3D表示します。山名の表示、望遠・広角（見ている方向は細かいタイルで描画）、5000mまでの視点の高さ変更に対応し、記録中の軌跡は描きません。Web版でも使えます
- 眺望で、コンパスをタップすると視線が端末の向きに追従するモードを追加しました。「現在地からの眺望」は立ち位置も現在地に追従します
- 3D表示に山名（▲＋山名＋標高）を表示し、2Dの地図にも表示できるようにしました。富士山など高い山は遠くからでも山名を出します
- GEBCO海底地形図を3Dで表示できるようにしました（段彩＋海底の起伏、iOS/Android・Web）
- 3D表示では、Googleの標準地図・衛星写真を地理院の標準地図・シームレス空中写真に置き換えて表示します（Googleの地図画像は3Dに表示できないため）
- 2Dの地図も3D表示と同じく2本指で回転できるようにしました。回転中はコンパスが地図の北を指し、タップすると北が上に戻ります。現在地マーカー・線の矢印・ブラシ記号は回転しても実際の方角を向きます。作図やツールの使用中は回転しません。回転した地図から3D表示に切り替えると向きを引き継ぎます
- Androidで外部GNSS受信機（USBシリアル、Bluetooth LE／Nordic UART）に対応し、NTRIPクライアントで補正を受信機へ中継してRTK測位できるようにしました（NTRIP v1/v2、ソーステーブルからのマウントポイント選択、VRS向けのGGA送信）。受信機の位置を現在地・軌跡・ポイント記録に使い、5秒途絶えると内蔵GPSに戻ります。GPSボタンにFix種別（FIX/FLOAT/DGPS/SPP）を表示し、長押しで精度・衛星数・HDOP・標高・楕円体高・NTRIPの状態を確認できます。現在地の長押しでは測位標高と小数8桁の緯度経度を表示します。最後に接続した受信機（とNTRIP）には、起動時やアプリに戻ったときに自動で接続し直します（「切断」を押した場合を除く）
- 現在地ポイントの追加と「位置を編集」での位置の更新に、平均化測位（5〜60エポック、RTK FIXのみの採用も可）を追加しました
- 外部GNSS受信機で記録したポイントに、Fix種別・精度・測位標高（アンテナ高を差し引いた値）・楕円体高を残すようにしました。データ編集画面に表示し、CSV/GeoJSONのエクスポートでは列として出力します
- 外部GNSS受信機での軌跡は、精度または距離で間引いて記録できるようにし、Fix種別と楕円体高も残すようにしました（GPXではgeoidheightとして出力）。軌跡レイヤのカラータイプに「測位品質」を追加し、2D・3DでFix種別ごとに色分け（FIXは緑、FLOATは橙）できます。外部GNSSの軌跡を初めて保存したときに自動でこのカラータイプに切り替わります。軌跡の点をタップするとFix種別と精度を表示します
- Androidで、Bluetooth LEを持たない外部GNSS受信機にBluetooth（SPP）で接続できるようにしました。AndroidのBluetooth設定で受信機とペアリングし、GPSの設定の「Bluetooth（ペアリング済み）」から選びます
- 外部GNSS受信機のRAWデータとNTRIPの補正データをファイルに記録できるようにしました。RTKLIBなどでの後処理（PPK）に使えます。GPSの設定で記録を開始・停止し、記録したファイルをzipで共有・削除できます
- 3D表示で距離を測定できるようにしました（iOS/Android・Web）。2Dの距離測定も含め、起伏に沿った距離、起点・終点の標高と標高差を表示します
- Web版で、「高解像度」をオンにした地図を高解像度の画面でよりくっきり表示するようにしました
- PDF出力にPMTiles（ベクタ・ラスタ・pbf）の地図を含めるようにしました
- 軌跡のポップアップと軌跡サマリーに、記録者の名前と線の色を表示するようにしました。共有プロジェクトで誰の軌跡か分かります
- 暗号化キーの一括再共有を追加しました。管理者は、プロジェクト一覧の鍵ボタンから、管理している全プロジェクトで鍵をリセットしたメンバーを探し、まとめて再共有できます
- 暗号化キーをリセットする前に、再共有されるまで開けなくなる共有プロジェクトの数と、二度と復号できなくなる自分だけのプロジェクトの数を示すようにしました。「暗号化パスワード（PIN）をお忘れですか？」をログインパスワードの再設定とは別のリンクにしました
- 管理者も共有プロジェクトのメンバーを外せるようにしました。これまではオーナーだけでした
- 暗号化キーの管理方法を変更しました。新規登録と暗号化キーのリセットでは鍵を端末内で作り、ログイン時の鍵の確認で外部の鍵管理サービスの応答を待たないようにしました（そのサービスが遅いときにログインが止まりません）。ログイン時の「暗号化キーを復元しました」の表示もやめました
- Web版に、古い暗号方式のまま残るデータの一括変換を追加しました。プロジェクト一覧の「旧データの変換」「暗号方式の移行」で、プロジェクトを1つずつ開かずに変換できます。移行はオーナーと管理者が実行できます
- Web版に、Claudeデスクトップとの接続を追加しました（読み取りのみ）。EcorisMapの拡張機能を入れると、パソコンのClaudeから共有プロジェクトを読めます。データの復号はそのパソコンの中で行います。アカウント設定の「Claudeデスクトップと接続」から設定します
- 軌跡のエクスポートで、開始前に点数と写真の枚数を示し、写真を含めるか軌跡のみにするかを選べるようにしました。進捗を表示し、途中で中止もできます。データ一覧のエクスポートにも開始前の確認・進捗表示・中止を追加しました
- 標高データの取得元をMapterhornに統一し、デコードをネイティブ化しました。3D表示・可視領域・長押しの標高表示が大幅に速くなります
- 標高データのダウンロードで、3Dの遠景に使う周辺の範囲も取得するようにしました
- プロジェクト編集で保存ボタンを押した直後にインジケータを出すようにしました。これまではメンバーの照会（Functions/Virgil）が終わるまで表示されず、数秒間固まったように見えていました
- バックグラウンド位置情報ライブラリを更新しました（react-native-background-geolocation 5.1.1 → 5.8.2、ネイティブSDK 4.1 → Android 4.7.8／iOS 4.8.2）。Androidの起動時に固まる（ANR）問題、Androidで追跡が止まり得た問題（フォアグラウンドサービスの起動・停止の競合、画面の再生成をアプリ終了と誤判定、イベントリスナーの多重登録、Play Servicesが止めた位置購読の再登録、長時間の記録で位置ごとにメモリが増え続ける、バックグラウンドで記録を続けたままアプリを開き直すと位置が際限なく溜まる）と、iOSの問題（未来の時刻を持つ位置が以後の全位置を再起動まで止める、位置取得失敗後に静止状態から復帰できない）の上流修正を含みます。権限要求は位置のみにしたため、iOSでモーション（Motion & Fitness）の許可を求めなくなりました
- 「Y軸反転（TMS形式）」をオンにした地図のタイルの保存方法を変え、ダウンロードしたタイルがオフラインで正しく表示されるようにしました。iOS/Androidでは、更新後に一度だけ、これらの地図のダウンロード済み・閲覧済みのタイルを削除し、ダウンロード範囲の記録も外します。同様に、古い標高データを使っていた陰影起伏・段彩の地図はMapterhornに切り替え、ダウンロード済み・閲覧済みのタイルとダウンロード範囲の記録を一度だけ削除します。オフラインで使う範囲はダウンロードし直してください。PDF地図とPMTilesは影響しません
- プロジェクトの削除ボタンはオーナーにだけ表示し、削除できるのもオーナーだけにしました。プロジェクトを削除すると、クラウドの写真とPDF地図も削除します
- 共有プロジェクトで、他のメンバーの記録やテンプレートの記録を編集・削除できるのは管理者だけにし、その編集・削除が全メンバーに反映されるようにしました（これまでは削除した記録が次の同期で戻っていました）
- 軌跡の記録中に、プロジェクトの切り替え・閉じる・ログアウト、設定画面での復元やファイルを開く操作、「プロジェクト」「設定」「ログイン」画面への移動をすると、先に記録を止めて保存するか確認するようにしました。これまではこれらの画面へ移ると軌跡の点が欠けることがありました
- バックアップの復元やデータのクリアで、外部GNSSのアンテナ高などの端末の設定は今の値を引き継ぎ、位置共有はオフにするようにしました。復元前の自動バックアップは5世代とは別に残し、作れなかったときは続けるか確認します
- インポートでポリゴンを既定では簡略化しないようにしました。頂点の合計が5万点を超えるファイルだけ、簡略化するか確認します
- レイヤ設定で属性名を変更すると、その属性の値が空白になる問題を修正しました。属性を参照するラベル・色分け・並び替えも新しい名前に付け替え、同じ属性名が重複している場合は保存できないようにしました
- 色以外のプロパティにmatch等の式を使ったベクタタイルのスタイルで、iOSではレイヤが消え、Androidではスタイル全体が既定に戻る問題を修正しました
- アプリを閉じる直前に行った変更（設定・レイヤの編集・更新情報のOKなど）が保存されないことがあり、起動のたびに更新情報が出る問題を修正しました
- Androidのエクスポートで、保存先の選択肢が押せず「ファイルを作成中」のまま進めない問題を修正しました
- Web版でPMTilesのスタイルを読み込めないと画面全体が白くなる問題を修正しました
- Web版のPDF出力で、印刷ダイアログが出ずにウィンドウが閉じる問題を修正しました
- Android 14以降で「選択した写真のみ許可」にしていると、撮影のたびに写真選択画面が出る問題を修正しました
- Androidで端末を立てると、コンパス追従の方位がふらつく問題を修正しました
- データ編集画面で保存すると、現在地で記録したポイントの標高や精度が消える問題を修正しました
- 「位置を編集」の現在地ボタンで、編集中のポイントの位置にならず新しいポイントが追加される問題を修正しました
- 未保存の編集中に「⇨」（次の記録）と「保存」を続けて押し、あとから出る確認で「破棄」を選ぶと、写真が失われることがある問題を修正しました
- 送信や設定の保存で、端末で読めなかった写真を黙って飛ばしていたのをやめ、残りを送ったあとに送れなかった写真の枚数を知らせるようにしました
- iOSで写真がクラウドにアップロードされない問題を修正しました。写真のアップロードに失敗したときは保存後に知らせ、次回にやり直します
- iPhoneのライブラリから選んだHEIC写真がクラウドに上がらない問題を修正しました。撮影位置・日時・向きを残したままJPEGに変換します
- iOSでアプリを更新すると、写真がサムネイルでしか表示されない・エクスポートから落ちる・同期できなくなる問題を修正しました
- 写真のその他の問題を修正しました（クラウドデータ管理で行を消すと残すデータの写真まで消える、地図のキャッシュのクリアで写真も消える、複製した記録やテンプレートの写しが元と写真を共有する、Androidでカメラ中に画面が作り直されると写真や入力内容が失われる）
- 共有プロジェクトの同期で、データが黙って失われることがある問題を修正しました（プロジェクトを開けない・復号できないときにクラウドのデータが置き換わる、別の管理者による共通データの編集が消える、設定の保存で全員分の共通データが消える、並べ替えで子の記録が消える）。設定の保存では、開いた後に別の端末で設定が保存されていれば、上書きするか確認します
- インポート/エクスポートで、データが黙って変わる・消える問題を修正しました（0が空欄になる、改行を含むCSVの値で記録が分かれる、マップメモのスタンプや線のスタイルが戻らない、KMLで軌跡の線が白くなる）。インポートで失敗・除外・欠落した地物や写真を知らせ、置き換えのインポートは変換に成功してから既存のデータを消すようにしました
- インポートを改善しました（GPXのルート、KMLのMultiGeometryとポリゴンの穴、Shift_JISのCSV、CSVの緯度経度列からのポイント作成、種類が混在するGeoJSONの種類ごとのレイヤ分け）。展開後のサイズが500MBを超えるZIPは取り込みません
- オフライン地図の問題を修正しました（キャッシュのクリアでPDF地図や取り込んだスタイルまで消える、PMTilesのダウンロードで保存形式やズーム範囲が誤る、サーバーの一時的なエラーでダウンロード済みのタイルが消える、Androidでオフラインとオンラインを切り替えてもPMTilesが更新されない、地図のURLを変えても表示が変わらない（古いタイルは削除するようにしました）、プロジェクトを開くと共有スタイルが最初の1つしか取り込まれない）。ダウンロードで取得に失敗したタイルの数を知らせ、未完了の範囲を破線で示し、「停止」ですぐ止まるようにしました。iOSでは、地図のタイルのフォルダをiCloud・端末のバックアップに含めないようにしました。このフォルダには取り込んだPDF地図も入るため、バックアップからiPhoneを復元したあとはPDF地図を取り込み直してください（元のPDFファイルは残しておいてください）
- PDF地図の取り込みで、変換中（数十秒かかります）であることを表示するようにしました
- 軌跡の記録の問題を修正し、案内を加えました（位置の許可が無いときやおおよその位置しか許可されていないときの案内、2点未満で保存しなかったときの通知、iOSでアプリを終了したときに記録が中断した時刻の表示）。記録中に外部受信機が切れたら自動で接続し直し、GeoJSONのエクスポートとインポートで軌跡の標高と点ごとの時刻・精度を残すようにしました
- データ編集の問題を修正しました（位置を直したあと属性を保存すると形が元に戻る、表（TABLE）の列を編集すると表の値が消える、データ一覧で絞り込みを変えるとチェックが別の記録へ移る、文字列の欄で0が空欄に見える、値に誤りのあるまま保存を押すと入力エラーの確認が2回出る、「位置を編集」を終えた直後に押し直すと作図のボタンが消える）。属性の形式を変えるときは、値が変わる・消える件数を示して確認し、連番はレイヤ全体の最大値の次から振るようにしました
- 線・ポリゴンの頂点を素早くドラッグすると、移動せずに頂点が消える（ポリゴンの始点では確定してしまう）問題を修正しました
- プロジェクトとアカウントの問題を修正しました（別のプロジェクトを開いても設定モードが残り、管理者自身の記録がテンプレートとして配られる、保留メンバーの再確認のあと一般メンバーがプロジェクトを開けない、一覧の再読み込みで一覧が空になる）。プロジェクトを開くのに失敗したときは閉じて知らせ、別のアカウントでログインしたときは前のユーザーのプロジェクトを閉じる前に確認し、ログインの有効期限切れを検知するようにしました
- 端末の空き容量不足でデータを保存できていないときに知らせるようにしました。Web版で新しいタブを開くと、ほかのタブで取り込んだPDF地図やPMTilesが消える問題を修正しました
- iPhoneの画面ロック中に接近通知の音声が出ない問題を修正しました
- Web版とスマホ版の違いを修正しました（スマホで日時が端末の地域の書式で保存される、Web版で回転した地図の矢印やブラシ記号の向きがずれる、Web版でピッカーを選ぶとレイヤ編集パネルがずれて保存を押せなくなる など）
- iOSで、写真の表示画面から写真をダウンロードすると画面のタップが効かなくなる問題を修正しました
- URLで登録したPMTilesの地図が、最大ズームを超えて拡大すると消える問題を修正しました。地図を保存するときに、最大ズームをファイルから読み取ります
- 壊れたスタイルJSONを取り込むと地図が何も知らせずに消える問題と、読み込んだスタイルが地図の編集画面を保存せずに戻っても反映される問題を修正しました。読めないスタイルは案内を出して取り込まず、スタイルは地図を保存したときにだけ書き込みます
- 古いプロジェクト一覧から開いた画面でプロジェクト設定を保存すると、ほかの端末で行ったメンバーの変更を上書きする問題を修正しました。保存の前にクラウドと照合し、一覧の更新を案内します
- アプリを起動した直後にプロジェクト設定を保存すると失敗する問題を修正しました
- ボトムシートを開いてすぐ閉じると、勝手に開き直る問題を修正しました
- Webで、起動してから地図を動かすまで画面の端寄りのポイントが表示されない問題と、作図の道具を持ったまま地図の拡大・縮小ボタンを押すとボタンの位置に点や線が描かれる問題を修正しました
- 通信できないときにプロジェクトを開くと、失敗にならず、端末の記録が古いデータや空のデータに置き換わる問題を修正しました。開く前に接続を確かめます
- iOSで、現在地マーカーが端末の向きに合わせて回っている間、画面内のポイントが絶えずちらつく問題を修正しました
- iOSで、ファイル選択から取り込んだGeoJSON・GPXが次の起動でもう一度取り込まれる問題を修正しました
- Web版で、現在地の追従がひとりでに外れる問題と、色の見本を選ぶと不透明になる問題を修正しました
- 接近通知の設定などのダイアログで、OKとキャンセルがどちらも灰色で区別しにくい問題を修正しました。決定は青、並びは左がキャンセル・右が決定に統一しました
- 暗号化キーの一括再共有で、アーカイブ済みプロジェクトのメンバーがメールアドレスではなくIDで表示される問題を修正しました
- コードレビューで見つかったそのほか多くの問題を修正しました
- セキュリティレビューで見つかった複数の問題を修正しました

## [0.6.9]　- Unreleased

- Fixed track recording not resuming after a long GPS outage (no satellite fix) and track recording never starting when tracking was turned on without a GPS fix, even after turning it off and on again; only killing the app recovered it. The location service's switch to moving mode was failing with a timeout while no fix was available, which left the recording flag off so every later position was discarded. The recording flag is now set before the service transition, the timeout is retried once and no longer treated as fatal, and a stuck service call can no longer block all later GPS/track toggles

- 衛星を捕捉できない状態が続いたあとGPSが復帰しても軌跡の記録が再開されず、軌跡をオフ・オンし直しても記録されない（アプリを終了するまで直らない）問題を修正しました。位置を捕捉できない間に位置情報サービスの移動モード切替がタイムアウトで失敗すると記録フラグがオフのまま残り、その後に届いた位置がすべて破棄されていました。記録フラグをサービス切替より先に確定し、タイムアウトは1回やり直して致命扱いにせず、サービス呼び出しが返らない場合でも以後のGPS・軌跡の切替が止まらないようにしました

## [0.6.8]　- 2026-10-15

- Fixed photos taken with the camera button in a photo field not being attached to the record (since 0.6.0). Saving to the camera roll could fail silently and the captured photo was discarded; the photo is now kept even if the camera roll copy fails
- Fixed the bottom sheet closing instead of returning to the data edit screen after taking a photo on Android, which also lost the photo. This happens when the system destroys the app's activity while the camera is open (low memory, or "Don't keep activities"); the captured photo is now recovered, attached to the record and the edit screen is reopened (includes a patch to expo-modules-core so pending activity results are delivered after in-process activity recreation)
- Fixed the delete and close buttons of the photo viewer in the data edit screen overlapping the status bar on iPhone, which made them impossible to tap. The photo viewer now also lets you swipe between the photos of the same field, with a counter at the top

- 写真フィールドのカメラボタンで撮影した写真がレコードに保存されない問題を修正しました（0.6.0以降）。カメラロールへのコピーに失敗すると撮影した写真ごと破棄されていたため、コピーに失敗しても写真を残すようにしました
- Androidで撮影後にデータ編集画面へ戻らずボトムシートが閉じ、写真も失われる問題を修正しました。カメラ起動中にシステムがアプリの画面を破棄した場合（メモリ不足や「アクティビティを保持しない」）に起きていたもので、撮影結果を回収してレコードに保存し、編集画面を開き直すようにしました（同一プロセス内の画面再生成後に結果が届くようexpo-modules-coreへのパッチを含む）
- データ編集の写真表示で、削除・閉じるボタンがiPhoneのステータスバーと重なって押せない問題を修正しました。あわせて、同じフィールドの写真を左右スワイプで切り替えられるようにし、上部に枚数を表示するようにしました

## [0.6.7]　- 2026-10-14

- Point labels no longer overlap. Labels of points at the same place or close together are placed around the point with leader lines (all points at the same place get a leader line), labels are drawn on a single line without wrapping (very long labels are truncated with an ellipsis), and overlapping labels are thinned out when zoomed out

- ポイントのラベルが重ならないようにしました。同じ場所や近くにあるポイントのラベルは引き出し線で周囲に配置し（同じ地点のポイントは全て引き出し線）、ラベルは折り返さず1行で表示（長すぎる場合は末尾を…で省略）、縮小時は重なるラベルを間引きます

## [0.6.6]　- 2026-10-11

- Fixed tracks and features being selected unintentionally when you drag the map, stop, and then lift your finger. A touch is now treated as a tap only when the finger has not moved since it touched down, and a single tap right after a two-finger gesture is ignored
- Fixed distance measurement not starting from the long-press menu while the drawing panel is open with no tool selected
- Distance measurement now snaps the start and end points to a nearby visible point feature (within 40px), so distances between points can be measured directly
- Fixed custom markers (measurement points, track summary cursor, viewshed observer, track photos) being drawn slightly below and to the right of their coordinates on Android
- Improved the distance measurement line with a white outline so it stays visible on any base map

- 地図をドラッグして指を止めてから離すと、指の真下の軌跡や地物が選択されてしまう問題を修正。指が触れてから動いていない場合だけタップとして扱い、2本指操作の直後の単発タップは無視するようにしました
- 作図パネルを開いたまま（ツール未選択）で長押しメニューから距離測定を始められなかった問題を修正
- 距離測定の起点・終点を、近く（40px以内）にある表示中のポイントへスナップするようにしました。ポイント間の距離をそのまま測れます
- Androidで測定点・軌跡サマリーのカーソル・可視領域の観測点・軌跡の写真マーカーが座標より少し右下に描かれていた問題を修正
- 距離測定の線に白い縁取りを付け、どの背景地図でも見やすくしました

## [0.6.5]　- 2026-10-07

- Fixed smaller polygons inside or overlapping larger ones not being selectable by tap since 0.6.0. When several polygons contain the tapped point, the smallest one is now selected (editing, info tool and 3D view, across layers)

- 0.6.0以降、大きいポリゴンの中にある（または重なる）小さいポリゴンをタップで選択できなかった問題を修正。複数のポリゴンがタップ位置に当たるときは面積が最小のものを選ぶようにしました（編集選択・情報ツール・3D表示、レイヤをまたぐ場合も含む）

## [0.6.4]　- 2026-09-29

- Improved PDF export to match what is shown on the map: hidden records and layers are no longer drawn, line widths and stamp sizes follow the map zoom, labels and the drawing order are corrected, and an error message is now shown when export fails
- Improved PDF export on iOS/Android to download map tiles in parallel, with a progress indicator and a cancel button. Temporary files are now deleted after export
- Improved PDF printing on the web to wait until map tiles have finished loading
- Improved the all-direction hillshade to include directional shading and to be blended over the base map by multiplication
- Improved the color refresh button in style settings to reassign random colors each time it is pressed
- Fixed PMTiles tiles on iOS sometimes staying blank while the map was being moved until the layer was toggled off and on
- Fixed the member registration status icons in project settings blending into their background
- Fixed the save/discard buttons overlapping the editing layer label while editing project settings
- Fixed a triangular hole in the PDF area frame on the web
- Fixed the GEBCO bathymetry map not being colored on the web

- PDF出力を地図の表示どおりに改善。非表示のレコード・レイヤを描かない、線幅やスタンプの大きさを地図のズームに合わせる、ラベルや重なり順を修正、失敗時にエラーを表示するようにしました
- iOS/AndroidのPDF作成で地図タイルを並列に取得し、進捗表示と中止ボタンを追加。作成後に一時ファイルを削除するようにしました
- Web版のPDF印刷で、地図タイルの読み込み完了を待つようにしました
- 全方位陰影に方向陰影を内蔵し、下地の地図に乗算で重なるようにしました
- スタイル設定の色の更新ボタンを押すたびに、色をランダムに振り直すようにしました
- iOSでPMTilesを表示中に地図を動かすと、一部のタイルが表示の切り替えまで空白のまま残ることがある問題を修正
- プロジェクト設定でメンバーの登録状態アイコンが背景に溶けて見えない問題を修正
- プロジェクト設定中に保存・破棄ボタンと編集レイヤのラベルが重なる問題を修正
- Web版でPDF範囲の枠に三角の穴が開く問題を修正
- Web版でGEBCO海底地形図に段彩が塗られない問題を修正

## [0.6.3]　- 2026-09-28

- Fixed outline-only polygons (transparent fill) being selected by tapping inside them. They now respond only to taps near their outline

- 枠だけ（塗りなし）のポリゴンが内側のタップでも選択されていた問題を修正。枠線付近をタップしたときだけ反応するようにしました

## [0.6.2]　- 2026-09-24

- Fixed vector PMTiles not being displayed in the Android release build

- Androidのリリース版でベクタ形式のPMTilesが表示されない問題を修正

## [0.6.1]　- 2026-09-20

- Added a group creation button to the map and layer lists, with a dialog for entering the group name. Map groups can now also be deleted from the settings screen
- Improved drawing tool buttons to stay visible and greyed out instead of disappearing while editing, so it is clear which tools are unavailable and how to get back
- Improved the map-move button into a toggle that returns to the previous tool, and kept the confirm/cancel bar visible while the map is being moved
- Improved tool buttons and tool palettes to be disabled while a lasso selection is being moved or rotated, and while a standalone behavior position is being placed
- Improved two-finger map operation to be ignored while an unsaved drawing is on screen, so work in progress is never lost to an accidental pinch
- Improved flight-record symbols and line arrows to be sized by a fixed reference zoom, so symbols drawn at different zoom levels no longer appear at different sizes
- Improved flight-record drawing so behavior positions can only be placed on the flight line when a line is present, and symbols attached to a line select the line instead of themselves
- Removed map memo line editing by long press: lines are now corrected with the partial eraser and redrawing, which is safer and easier to follow
- Improved the encryption PIN to accept six or more digits when newly set (existing four-digit PINs continue to work)
- Improved sessions where the encryption key was never registered to guide the user to the registration form instead of showing an error
- Improved project saving so that members who have not signed up yet or have deleted their account can be kept as pending without blocking the save, with their status rechecked when the settings screen is opened
- Improved the account creation password field to work with the browser's password generator and the iOS keychain suggestion
- Improved the Android release build with code shrinking enabled, and replaced the encryption native libraries with 16 KB page size compatible builds
- Fixed the object being edited disappearing (leaving only the confirm button) when the map was touched with two fingers during plot editing
- Fixed an unsaved drawing staying hidden after a map-move tap, a zoom button, or a pinch
- Fixed an unsaved drawing being redrawn at the wrong position after the map was moved
- Fixed an unsaved drawing being silently discarded when track recording was started while drawing
- Fixed the "Discard changes?" confirmation appearing when there was nothing to discard
- Fixed the confirm/cancel bar disappearing after undo/redo while editing a point
- Fixed a record being saved without a location when the coordinates had not been finalized, and fixed the record link being lost when editing the location of a record with no location
- Fixed serial numbering restarting from 1, by numbering from the maximum value instead of the last record
- Fixed taps in editing selection being treated as a lasso when the finger moved slightly
- Fixed behavior symbols being left behind when the flight line was redrawn before saving
- Fixed the mating (star) symbol being drawn off the recorded position
- Fixed the pen settings of the flight-record palette remaining after switching to a normal line layer
- Fixed crashes and data corruption in undo/redo (out-of-range access, and bulk transform undo rewriting unrelated features)
- Fixed map memo strokes waiting to be saved being lost or saved late when the eraser or undo was used
- Fixed drawing history and unsaved drawings being carried over when switching projects
- Fixed several display inconsistencies while drawing (polygon fill disappearing with the map-move tool, leftover ghost dashed lines, lines staying grey)

- 地図・レイヤ一覧にグループ作成ボタンを追加（名前を入力して直接作成。地図グループは設定画面から削除できるようにも改善）
- 作図の道具ボタンを、編集中に消すのではなくグレーで無効表示するように改善（今使えない道具と戻り方が分かるように）
- 地図移動ボタンをトグル化し、もう一度押すと元の道具へ戻るように改善。地図移動中も確定・キャンセルバーを表示
- なげなわで選んで移動・回転している間と、単独の行動位置を置いている間は、関係のないボタンとツールパレットを無効にするように改善
- 描きかけがある間は2本指の地図操作を無効にし、誤ったピンチで未保存の内容が失われないように改善
- 行動記号と飛翔線の矢印の大きさを基準ズームで決めるように改善（どのズームで描いても同じ大きさになる）
- 飛翔線があるときは線の上にだけ行動位置を置けるように改善。線に付いた記号をタップしたときはその飛翔線が選ばれる
- マップメモの長押しによる線の編集を廃止（誤爆で既存の線が切り詰められるため。修正は部分消去＋描き足しに一本化）
- 暗号化パスワード（PIN）を新規設定時に6桁以上で設定できるように改善（既存の4桁PINはそのまま使えます）
- 暗号化キーの登録を完了していない場合に、エラー表示ではなく登録フォームへ誘導するように改善
- アカウント未登録・退会済みのメンバーがいても「保留」のままプロジェクトを保存できるように改善（設定画面を開いたときに登録状況を再チェック）
- アカウント作成のパスワード欄でブラウザのパスワード自動生成やiOSキーチェーンの提案を使えるように改善
- Androidのリリースビルドでコードの難読化を有効にし、暗号化ライブラリを16KBページ対応版に差し替え
- プロット編集中に2本指で地図を触ると編集中のオブジェクトが消え、確定ボタンだけが残る問題を修正
- 地図移動のタップ・ズームボタン・ピンチのあとに描きかけが非表示のまま固着する問題を修正
- 地図を移動したあとに描きかけの表示位置がずれる問題を修正
- 作図中に軌跡の記録を開始すると描きかけが黙って破棄される問題を修正
- 破棄するものが無いのに「変更を破棄しますか？」が出る問題を修正
- ポイントの編集中に元に戻す・やり直すをすると確定・キャンセルバーが消える問題を修正
- 座標が未確定のまま保存されて位置なしレコードができる問題と、位置なしレコードの位置編集中にレコードの紐付きが失われる問題を修正
- 連番（SERIAL）の採番が1に戻る問題を修正（末尾レコード基準から最大値＋1へ変更）
- 編集選択で指がわずかに揺れるとタップがなげなわ扱いになり選択できない問題を修正
- 確定前に飛翔線を描き直すと行動記号が取り残される問題を修正
- 交尾（★）の記号が記録位置からずれて描かれる問題を修正
- 飛翔図のレイヤから普通のラインレイヤへ移ってもペンの設定（矢印・太さ・色）が残る問題を修正
- 元に戻す・やり直すでのクラッシュと、一括変形の取り消しで無関係の地物の座標が書き換わる問題を修正
- マップメモの保存待ちの線が、消しゴムや元に戻すの操作で失われたり後から保存されたりする問題を修正
- プロジェクトを切り替えたときに作図の履歴と描きかけが持ち越される問題を修正
- 作図中の表示の不整合を修正（地図移動ツールでポリゴンの塗りが消える、指の軌跡の破線が残る、線が灰色のままになる）

## [0.6.0]　- 2026-09-17

- Added personal project management using Google Drive
- Added unified login with two methods: Google account link and organization account
- Removed the feature purchase and license restrictions
- Added member addition by project admins with a new encryption key scheme, including key recovery paths
- Added migration of existing projects to the new encryption key scheme (bulk migration, and automatic migration when opening a project)
- Changed the encryption key protection to EcorisMap's own infrastructure: public keys are kept in a Firestore ledger and the key backup is protected by a PIN with server-side rate limiting (Cloud KMS), removing the dependency on the Virgil service. Existing users are migrated automatically at sign-in and keep their current PIN
- Improved the encryption PIN to require 6 digits when newly set or changed
- Added automatic guidance to key restore when signing in on a device without a local key, with a consistency check between local keys and the ledger
- Added a "re-share required" badge in project member settings for members who have reset their encryption key
- Improved sign-out to delete the local encryption keys
- Added automatic backup before data deletion and a restore feature, with individual and bulk deletion of backups
- Changed backup file extension to standard .zip (deprecated the .ecorismap extension)
- Changed data upload to a generation-based scheme, removing the 5 MB per-user limit, with guidance to delete old tracks when data grows too large
- Added a one-tap location on/off toggle when adding data from the dictionary in the data list. The toggle is off by default, turns itself off again once a record is saved with a location, and opens that record's edit screen so the remaining fields can be filled in. A warning is shown if the toggle is on but GPS is off. A lock button keeps the toggle on for continuous recording
- Improved the data list to shade the rows of records that have no location, so records with a location stand out
- Added a filter to the data list: an entry button, an optional target column, filtering by blank values, candidate selection, a User column for shared projects, and a button to show only the filtered records on the map
- Added elevation and coordinates (with tap-to-copy) to the long-press and POI popups
- Added straight-line distance from the current location to the long-pressed point in the map popup when GPS is on
- Added hillshade with omnidirectional shading (SVF) and red relief map styles, unified across iOS, Android, and Web
- Added preset selection to map and layer editing, including terrain visualization presets
- Added a relief:// map protocol (alongside hillshade://) that renders color relief with omnidirectional shading and burned-in depth contours from elevation tiles, unified across iOS, Android, and Web
- Changed the hillshade preset source to the GSJ integrated land-sea DEM so seafloor terrain is also shaded (sea data is reliable up to z8; above that the sea shading degrades or becomes transparent while land stays accurate up to z15)
- Added a global GEBCO seafloor relief preset that reproduces shiwaku's gebco-2025-grid-tile-on-maplibre demo. On web it uses the same MapLibre layer stack as the demo (color-relief, hillshade, maplibre-contour depth contours with numeric labels, and island/undersea feature names from MSIL); on iOS/Android it renders a close raster approximation of the relief and contour lines, with place names and contour labels shown as crisp upright markers
- Added support for GSJ elev2 elevation sources (512px WebP tiles, e.g. Cabinet Office Nankai Trough bathymetry up to z11) in the relief:// protocol via manual URL entry
- Added pause and resume for map tile downloads
- Added a viewshed tool that shows the visible area from a chosen point as a temporary overlay, with elevation data attribution and offline DEM tile download
- Added a distance measurement tool between two points
- Added a track summary screen with statistics and an elevation graph, also available live while recording
- Added automatic photo display along tracks: photos taken during recording appear on the track, overlapping photos are grouped and expand on tap, and a full-screen viewer supports swiping between photos
- Added a pass-time popup when tapping a track (iOS, Android, and Web)
- Added more track export formats: GPX with photo waypoints, photo-point CSV/GeoJSON, KMZ for Google Earth including the track, and SVG export of the summary statistics and graph
- Added track layer sharing: the sharing scope can be changed in layer settings, and per-user coloring switches automatically when sharing is turned on or off
- Added a freehand pen tool to the LINE and POLYGON tabs, unifying handwriting and plotted drawing, with a style modal and two-way conversion between handwritten and plotted shapes
- Added lasso selection with bulk move, rotate, and delete for points, lines, polygons, and map memos
- Added Redo to the drawing tools, with Undo/Redo buttons indicating when they are unavailable
- Added a partial eraser tool for map memos
- Added an option to link map memo stroke width to the zoom level
- Added an editing-layer button at the top of the map screen that shows the current target layer, switches layers, and asks for a layer when none is selected
- Added purpose-specific tool palettes for the editing layer (vegetation classification palette, flight-record palette)
- Added flight-record drawing with preselected attributes and behavior symbols: symbols follow line edits, behaviors can be deleted individually, and behavior symbols are linked to the record's attribute fields
- Added linking of choice values and codes as a layer setting
- Added a language switch to the settings screen
- Added project archiving, with sorting by owner and archive status in the project list (the ordering is kept after navigating away)
- Improved track recording reliability and battery consumption during long recordings
- Improved GPS on/off responsiveness, follow mode, and notification behavior
- Improved GPS settings to open inside the bottom sheet
- Improved map rendering performance with large datasets
- Improved responsiveness with large numbers of records and fields
- Improved upload speed by removing an unnecessary data re-download during conflict detection
- Improved group display design in the layer and map lists
- Improved account-related screen navigation
- Improved dictionary voice input (updated to Expo 56 / React Native 0.85)
- Improved hillshade to fall back to coarser zoom levels where elevation tiles are unavailable
- Improved export file names to include the layer name
- Improved drawing precision: coordinates are now the source of truth and only edited vertices are updated, so repeated editing no longer degrades shapes
- Improved freehand drawing to convert to coordinates continuously, so the map can be panned and zoomed while drawing
- Improved map memo pen drawing: latitude/longitude based (strokes survive pinch and zoom), stroke stabilization, and smoothing with simplification on save
- Improved map memo tools into a single button with tab-integrated settings (first tap opens settings, later taps toggle the tool)
- Improved freehand editing to smooth connection points and polygon closures automatically based on the stroke angle
- Improved number, letter, and text stamps to draw the record's label
- Improved the vegetation preset: the classification field is now first with a dedicated palette, and the reselect flow was streamlined
- Improved confirmation dialogs with a redesigned custom modal style
- Improved the compass button into a compass-rose design that also rotates in north-up mode, with the bearing line toggled by a long press and faster map rotation
- Improved map tiles to fall back to cached tiles when the connection is poor
- Improved the map download limit from a fixed zoom level to an estimated tile count
- Improved the Web 3D terrain elevation tiles (moved to Mapterhorn)
- Improved layer settings: "Permission" is renamed to "Sharing scope" with explanations, and fields are reordered with up/down buttons
- Improved the saving flow to return to the previous screen after saving, with a unified save destination selection
- Improved import validation (SQLite table names, GeoJSON coordinates)
- Fixed lines and polygons being hidden under tile maps on Android
- Fixed the current location showing a stale cached position on iOS
- Fixed data loss when uploading from multiple devices with the same account
- Fixed backup zip files failing to extract on Windows with long layer names
- Fixed record numbering when adding data while columns are sorted
- Fixed the dictionary input box appearing on layers without a dictionary field
- Fixed an issue where the downloaded area was not saved per map in bulk map download
- Fixed an issue where a feature was selected at the same time as the long-press popup
- Fixed project update dates being overwritten by the encryption key scheme migration
- Fixed another user's automatic backup being restorable while signed in as a different user
- Fixed decryption not recovering until re-login after an encryption key was re-shared
- Fixed encryption groups remaining for archived projects when an account was deleted
- Fixed the map download area not following map panning on iOS
- Fixed the current location marker appearing very small on Android
- Fixed the update date in the project list not refreshing after saving project settings
- Fixed the bearing line jittering in compass mode and not appearing on iOS
- Fixed group data failing to decrypt because of an internal identity mix-up
- Fixed canceling the encryption key restore at sign-in leaving the screen looking signed in
- Fixed the key restore dialog showing "6 digits" for users with a 4-digit PIN
- Fixed location sharing not uploading at the intended 60-second interval
- Fixed users without a registered color appearing transparent in per-user coloring
- Fixed markers at identical coordinates flickering and per-frame marker redraws causing high CPU and battery drain on iOS
- Fixed a crash when tapping a track containing Live Photos on iOS, and Live Photo previews in the photo viewer
- Fixed map memos overwriting the layer's color and label settings
- Fixed PDF output when relief:// maps are shown and at high zoom levels
- Fixed PMTiles with encoded URLs not displaying on iOS
- Fixed the scale bar length when the map is rotated
- Fixed export on Android saving to Download even when canceled
- Fixed CSV import leaving values unset when columns are missing
- Fixed values disappearing when changing a field format to check, list, or radio
- Fixed a crash when clicking records with unset values
- Fixed columns added later showing "Invalid Date" or 0
- Fixed dynamic dictionary input not being confirmed with Enter on Web
- Fixed dialogs not appearing during or right after modals on iOS
- Fixed saving while the keyboard is open on iOS and bottom-sheet closing issues
- Fixed dictionary candidate selection needing a double tap while the keyboard is open
- Fixed serial numbering breaking when dragging rows while sorted
- Fixed objects drawn right after clearing data being saved at their initial position
- Fixed template data not being selectable for editing on the map
- Fixed two-finger touches adding stray points while drawing
- Fixed polygons with individual colors rendering black on Web
- Fixed the GPX export timezone and element order
- Fixed a GPS permission alert appearing on every tab return on Web
- Added usage analytics (Firebase Analytics)
- Other minor bug fixes

- Google Drive による個人プロジェクト管理機能を追加
- ログイン機能を単一ビルドに統合し、Google 連携と組織アカウントの 2 系統ログインに対応
- 機能購入とライセンス制限を廃止
- 管理者によるメンバー追加を新しい暗号鍵方式で追加（鍵喪失時の復旧経路も追加）
- 既存プロジェクトを新しい暗号鍵方式へ移行する機能を追加（一括移行と、プロジェクトを開いたときの自動移行）
- 暗号鍵の保護方式を自前基盤へ移行（公開鍵は Firestore の台帳で管理、鍵バックアップは PIN ＋サーバー側レート制限（Cloud KMS）で保護）。Virgil サービスへの依存を解消。既存ユーザーはログイン時に自動移行され、これまでの PIN を継続利用可能
- 暗号化 PIN を新規設定・変更時に 6 桁必須に強化
- ローカル鍵がない端末でのログイン時に鍵復元へ自動誘導し、残存鍵は台帳との整合チェックを実施
- 鍵をリセットしたメンバーにプロジェクト設定で「要再共有」バッジを表示
- ログアウト時にローカルの暗号化キーを削除するように改善
- データ破棄直前の自動バックアップと復元機能を追加（バックアップの個別・一括削除にも対応）
- 保存ファイルの拡張子を標準的な zip に統一（ecorismap 拡張子を廃止）
- データアップロードを世代方式に変更し 5MB 上限を撤廃（サイズ超過時は古い軌跡の削除を案内）
- データ一覧に辞書からのデータ追加時の位置あり/なしワンタッチ切替トグルを追加
- データ一覧で位置なしレコードの行を薄色表示し、位置ありレコードを見分けやすく改善
- データ一覧に絞り込み機能を追加（入口ボタン・対象列選択・空白フィルタ・候補選択・共有プロジェクトの User 列・絞り込んだレコードのみ地図表示）
- 長押し・POI ポップアップに標高と緯度経度（タップでコピー）を表示するように追加
- GPS が ON のとき、地図長押しのポップアップに現在地からの直線距離を表示するように追加
- 陰影起伏図を全方位対応（SVF）に刷新し、赤色立体地図などの表現を追加（iOS / Android / Web で同じ方式に統一）
- 地図・レイヤ編集にプリセット選択機能を追加（立体図のプリセットを含む）
- 標高タイルから全方位陰影付きカラー段彩と等深線を描く relief:// 地図プロトコルを追加（iOS / Android / Web 共通）
- 陰影起伏図プリセットの標高源を産総研の陸海統合 DEM に変更し、海底地形も陰影表示（海域のデータは z8 まで有効）
- GEBCO の全球海底地形図プリセットを追加（カラー段彩・陰影・数値ラベル付き等深線・海底地形名を表示）
- relief:// で GSJ elev2 形式の標高タイル（512px WebP、内閣府南海トラフ海底地形など）に対応
- 地図タイルダウンロードの中断・再開機能を追加
- 可視領域（ビューシェッド）作成機能を追加（一時表示・標高データ出典表示・DEM タイルのオフラインダウンロード対応）
- 二点間の距離測定機能を追加
- 軌跡サマリー画面（統計と標高グラフ）を追加。記録中もライブ表示可能
- 軌跡上に撮影した写真を自動表示（重なる写真はグループ化しタップで展開、拡大表示は左右スワイプで切替）
- 軌跡タップで通過時刻をポップアップ表示（iOS / Android / Web）
- 軌跡エクスポートを拡充（写真ウェイポイント付き GPX、写真ポイントの CSV / GeoJSON、Google Earth 用 KMZ、統計・グラフの SVG 出力）
- 軌跡レイヤの共有設定を追加（レイヤ設定で共有範囲を変更可能、共有 ON/OFF でユーザー別色分けを自動切替）
- LINE / POLYGON タブに手書きペンツールを追加（手書きとプロット作図を統合、スタイル設定と手書き⇔プロットの相互変換に対応）
- なげなわ選択による一括移動・回転・削除を追加（ポイント・ライン・ポリゴン・マップメモ）
- 作図ツールに Redo を追加（Undo / Redo ボタンは使用不可時にグレー表示）
- マップメモに部分消去ツールを追加
- マップメモの線太さをズーム連動にするオプションを追加
- 編集レイヤボタンを画面上部に追加（現在の編集対象の表示・切替、未選択時はレイヤ選択ダイアログを表示）
- 編集レイヤの用途に応じたツールパレットを追加（植生区分パレット・飛翔図パレット）
- 飛翔図を事前選択の属性と行動記号で描く方式に刷新（記号は線の修正に追従、行動の個別削除、行動記号と属性の連動）
- 選択肢の値とコードの連動をレイヤ設定に追加
- 設定画面からの言語切り替えを追加
- プロジェクトのアーカイブ機能を追加（一覧のオーナー・アーカイブ列で並べ替え可能、並び順は画面遷移後も維持）
- GPS 軌跡記録の不具合と長時間記録時の電池消費を改善（react-native-background-geolocation v5 へ更新）
- GPS の ON/OFF 応答性・追従モード・通知まわりを改善
- GPS 設定をボトムシート内で開くように改善
- 大量データ表示時の地図のパフォーマンスを改善
- レコード・項目数が多いときの動作を軽量化
- アップロード時の衝突チェックで不要なデータ再取得が起きていたのを解消し、アップロードを高速化
- レイヤ一覧・地図一覧のグループ表示デザインを刷新
- アカウント関連の画面遷移を改善
- 辞書の音声入力を刷新（Expo 56 / React Native 0.85 へ移行）
- 標高タイルが無いズームでは粗いズームの標高から陰影を描くように改善
- エクスポートのファイル名にレイヤ名を含めるように改善
- 作図編集の座標精度劣化を解消（緯度経度を真とし変更した頂点のみ更新）
- フリーハンド作図を逐次緯度経度化し、描画中も地図の移動・ズームが可能に
- マップメモのペン描画を緯度経度ベースに変更（ピンチ・ズームをまたいで描画継続）。手ぶれ補正と保存時の平滑化・間引きを追加
- マップメモのツールボタンを 1 つに集約し、設定をタブ統合（初回タップで設定・以降はトグル）
- フリーハンド修正の接続部とポリゴンの閉じ目を、なぞり方の角度で自動的に平滑化
- 数字・英字・文字スタンプがレコードのラベルを描くように改善
- 植生図プリセットを改善（植生区分フィールドを先頭に移動し専用パレットを追加、選び直しフローを整理）
- 確認ダイアログをカスタムデザインのモーダルに刷新
- コンパスボタンを方位盤デザインに刷新（ノースアップ時も回転、方角線の切り替えは長押し、地図回転の反応を高速化）
- 電波不良時に地図タイルをキャッシュから代替表示するように改善
- 地図ダウンロードの可否判定をズーム固定から推定タイル数に変更
- Web 版 3D 地形の標高タイルを Mapterhorn へ移行
- レイヤ設定を改善（「権限」を「共有範囲」に改称し説明を追加、フィールドの並べ替えを上下ボタンに変更）
- データ保存後に元の画面へ戻るように変更し、保存先の選択を一本化
- インポート時の検証を強化（SQLite テーブル名・GeoJSON 座標値）
- Android でライン・ポリゴンがタイル地図の下に隠れる不具合を修正
- iOS で現在地がキャッシュされた古い位置になる不具合を修正
- 同一アカウント・複数端末でのアップロードでデータが消失する不具合を修正
- 長いレイヤ名のバックアップ zip が Windows で解凍できない不具合を修正
- 列を並べ替えた状態でのデータ追加時の連番採番を修正
- 辞書未設定のレイヤに辞書入力欄が表示される不具合を修正
- 地図の一括ダウンロードで取得範囲が地図ごとに記録されない不具合を修正
- 長押しポップアップ表示時にフィーチャー選択が同時に起きる不具合を修正
- 暗号鍵方式の移行でプロジェクトの更新日時が書き換わる不具合を修正
- 別ユーザーのログイン中に他ユーザーの自動バックアップを復元できる不具合を修正
- 暗号化キーの再共有後、再ログインしないと復号できない不具合を修正
- アカウント削除時にアーカイブ済みプロジェクトの暗号化グループが残る不具合を修正
- iOS で地図のダウンロード範囲が地図のパンに追従しない不具合を修正
- Android で現在地マーカーが極端に小さく表示される不具合を修正
- プロジェクト設定の保存後に一覧の更新日時が反映されない不具合を修正
- コンパスモードで方角線が揺れる不具合と、iOS で方角線が表示されない不具合を修正
- グループ暗号の照会名義の誤りで復号に失敗する不具合を修正
- ログイン時の暗号化キー復元をキャンセルするとログイン済みに見える不具合を修正
- 4 桁 PIN ユーザーの鍵復元時に「6 桁」と表示される不具合を修正
- 現在地共有のアップロードが 60 秒間隔で行われない不具合を修正
- ユーザー別色分けで色未登録のユーザーが透明になり見えない不具合を修正
- iOS で同一座標のマーカーが点滅する不具合と、毎フレーム再描画による CPU・電池消費を修正
- iOS で Live Photo を含む軌跡のタップでクラッシュする不具合と、拡大表示のプレビューを修正
- マップメモがレイヤの色分け・ラベル設定を上書きする不具合を修正
- relief:// 地図の表示中や高ズームで PDF に地図が出ない不具合を修正
- iOS でエンコード済み URL の PMTiles が表示されない不具合を修正
- 地図回転時にスケールバーの長さが狂う不具合を修正
- Android のエクスポートでキャンセルしても Download へ保存される不具合を修正
- CSV インポートで列が足りないと値が未設定になる不具合を修正
- チェック・リスト・ラジオへの形式変更で値が消える不具合を修正
- 値が未設定のレコードのクリックでクラッシュする不具合を修正
- 後から追加した列が Invalid Date や 0 で表示される不具合を修正
- Web 版で動的辞書の入力が Enter で確定されない不具合を修正
- iOS でモーダル表示中・直後のダイアログが表示されない不具合を修正
- iOS でキーボード表示中に保存できない不具合とボトムシートの閉じ方を修正
- キーボード表示中に辞書候補の選択がダブルタップになる不具合を修正
- 列ソート中のドラッグで連番採番が壊れる不具合を修正
- データクリア直後に描いたオブジェクトが初期位置に保存される不具合を修正
- テンプレートのデータが地図で編集選択できない不具合を修正
- 描画中の 2 本指タッチで点が追加される不具合を修正
- 色分けが個別のポリゴンが Web で黒く表示される不具合を修正
- GPX エクスポートの時刻のタイムゾーンずれと要素順を修正
- Web 版でタブ切替から復帰するたび GPS 権限アラートが出る不具合を修正
- アクセス解析（Firebase Analytics）を導入
- その他細かなバグ修正

## [0.5.5]　- 2026-04-26

- Fixed proximity notification audio to play through the speaker on iOS
- Fixed map panning not disabling GPS follow mode on iOS

- iOS で近接通知の音声がスピーカーから出ない不具合を修正
- iOS で地図のドラッグ操作で GPS 追従モードが解除されない不具合を修正

## [0.5.4]　- 2026-04-20

- Improved track recording with low-accuracy GPS data
- Improved line/polygon drawing tool UI
- Fixed COMMON layer to be editable when not joined to a project

- ライン・ポリゴンツールの UI を改善
- ポイント位置編集モードの動作を改善
- プロジェクト未参加時に COMMON レイヤを編集できない不具合を修正

## [0.5.3]　- 2025-12-27

- Fixed a bug in layer display
- Other minor bug fixes
- レイヤ表示のバグ修正
- その他細かなバグ修正

## [0.5.2]　- 2025-12-24

- Added proximity voice notification feature
- Improved operation of the draw tool
- Modified to allow data replacement during import
- Fixed a bug where track recording did not resume after being killed (Android)
- Other minor bug fixes

- 近接音声通知の機能追加
- ドローツールの操作を改善
- インポート時にデータの置換えができるように修正
- 軌跡の記録が kill 後に再開されない不具合を修正(Android)
- その他細かなバグ修正

## [0.5.1] - 2025-12-14

- Fixed an instability issue in information display
- Fixed bugs in the draw tool

- 情報表示で不安定になる不具合を修正
- ドローツールの不具合を修正

## [0.5.0] - 2025-12-11

- Fixed a bug that map layers and data lists could not be scrolled
- レイヤ一覧やデータ一覧がスクロールできなくなる不具合を修正

## [0.4.9] - 2025-12-10

- Added bulk map download feature
- Fixed track recording issue on Android

- 地図の一括ダウンロード機能を追加
- Android における軌跡の記録の不具合を修正（react-native-background-geolocation を導入）

## [0.4.8] - 2025-9-29

- Removed the selection button and changed to always selectable
- Added a jump-to-Google Maps feature by long-pressing on the map or selecting a POI
- Added support for a dynamic dictionary format
- Modified to include time in trajectory data

  - Added update information display

- 選択ボタンを廃止して、常時選択可能に変更
- 地図の長押し or POI 選択で google maps へジャンプ機能を追加
- 動的辞書フォーマットを追加
- 軌跡のデータに時間を追加するように修正
- 更新情報の表示を追加

## [0.4.7] - 2025-9-24

不備があったため、一旦リリースを取り下げました。

## [0.4.6] - 2025-8-23

- Support export previous storage system data

- 旧ストレージのデータのエクスポートに対応

## [0.4.5] - 2025-8-22

- Revamped internal storage
- Fixed tracking log bug

- 内部ストレージを刷新
- トラッキングログのバグを修正

## [0.4.3] - 2025-8-5

- Add dictionary input functionality
- Fix the eraser bug in map memos
- Fix the bug where cache remains even after changing the map URL
- Fixed an issue where display slowed down when tiles were not available (Android)
- Added map groups
- Added KML to data export options

- 辞書入力の機能を追加
- マップメモの消しゴムの不具合を修正
- 地図の URL を変更してもキャッシュが残る不具合を修正
- タイルがない場合に表示が遅くなる問題を修正（Android）
- 地図グループを追加
- データのエクスポートに KML を追加

## [0.4.1] - 2024-8-22

- Update terms of use.
- Fix import data bug (iOS).

- 利用規約を更新
- データのインポートのバグを修正（iOS）

## [0.4.0] - 2024-8-17

- Added support for exporting Geospatial PDF
- Added support for importing Geospatial PDF
- Added settings for GPS accuracy and battery usage
- Added stamp and brush features to map memos
- Added support for importing local PMTiles
- Added layer grouping functionality
- Fixed minor bugs and improved various features

- Geospatial PDF の書き出しに対応
- Geospatial PDF のインポートに対応
- GPS の精度とバッテリーの設定を追加
- マップメモのスタンプ、ブラシ機能を追加
- ローカルの PMTiles のインポートに対応
- レイヤーのグループ化機能を追加
- 細かなバグと機能を修正

## [0.3.13] - 2023-12-18

- Support for data sorting
- Fixed minor bugs and features

- データの並び替えに対応
- 細かなバグと機能を修正

## [0.3.11] - 2023-11-29

- Change the iOS picker.
- Add a copy function for data.
- Add a lock feature for Apple Pencil in the drawing tool.
- Change the layout for tablets in landscape mode.
- Modify to disable landscape mode usage on smartphones.
- Fix minor bugs and adjust features.

- iOS のピッカーを変更
- データのコピー機能を追加
- ドローツールに Apple Pencil 用のロック機能を追加
- タブレットの横向きの配置を変更
- スマホの横向き利用はできないように変更
- 細かなバグと機能を修正

## [0.3.9] - 2023-11-23

- Fixed a bug that prevented downloading maps for offline use
- Added support for downloading PMTiles (raster)

- オフライン用の地図をダウンロードできないバグを修正
- PMTiles(ラスター)のダウンロードに対応

## [0.3.7] - 2023-11-21

- Fix the bug that prevents editing with the draw tool.
- Fix the bug that causes freezing with PMTiles(iOS).

- ドローツールで編集できなくなるバグを修正
- PMTiles でフリーズするバグを修正(iOS)

## [0.3.5] - 2023-10-27

- Improved data display speed.
- Enhanced drawing process of MapMemo.
- Fixed vector tile loading bug on Android.

- データの表示速度を改善
- MapMemo のドロー処理を改善
- Android のベクトルタイルの読み込みバグを修正

## [0.3.3] - 2023-10-16

- Added support for displaying PMTiles and vector tiles in pbf format
- Added a tool to write notes on the map
- Added support for importing and exporting map settings
- Modified split-screen display
- Discontinued the function to load map settings via the internet
- Fixed numerous bugs

- PMTiles と pbf 形式のベクタータイルの表示に対応
- 地図上にメモを書き込めるツールを追加
- 地図設定のインポート、エクスポート対応
- 画面の分割表示を変更
- 地図設定のネット経由の読み込み機能の廃止
- 多くのバグを修正

## [0.2.0] - 2023-4-6

#### Common

- Updated to expo47
- Support for editing polygons
- Changes to draw tools in general
- Support for loading GeoJSON with layer settings
- Support for color settings in multiple fields
- Support for loading PMTiles (raster)
- Fixed performance drop bug in point data editing
- Minor bug fixes

- expo47 に更新
- ポリゴンの編集に対応
- ドローツール全般の変更
- レイヤ設定付き GeoJSON の読み込みに対応
- 複数フィールドでの色設定に対応
- PMTiles（ラスタ）の読み込みに対応
- ポイントデータの編集でパフォーマンスが落ちるバグ修正
- 細かなバグ修正

#### Android

- Fixed a bug that the date could not be changed in dark mode
- ダークモードで日付を変更できない不具合修正

## [0.1.10] - 2022-12-01

#### Common

- Remove unnecessary code for development.
- Change color when selecting features.
- fix stop tracking on startup.

#### Android

- Support for Android API level 31.

#### Web

- Eliminated averaging algorithm for line creation.
- Fixed color selection layout corruption.
- Support for hover and selection of polygons and lines.

## [0.1.9] - 2022-11-13

- App Release.
  [0.6.1]: https://github.com/ecorismap/ecorismap/compare/7a0ebd1c...bb439a2f
  [0.6.0]: https://github.com/ecorismap/ecorismap/compare/b0753cddf1b8db8d05f540a32a621f37eff9c741...7a0ebd1c
  [0.5.5]: https://github.com/ecorismap/ecorismap/compare/030e239c0bc4f548926c3eba796cc67d48e96a95...b0753cddf1b8db8d05f540a32a621f37eff9c741
  [0.5.4]: https://github.com/ecorismap/ecorismap/compare/a400ef19c0a56fff902837d4d8f5da31d1dde4a4...030e239c0bc4f548926c3eba796cc67d48e96a95
  [0.5.3]: https://github.com/ecorismap/ecorismap/compare/57c4b971f94c6eff41fd857d81ee7fa48af2709b...a400ef19c0a56fff902837d4d8f5da31d1dde4a4
  [0.5.2]: https://github.com/ecorismap/ecorismap/compare/bd97c8c1fe1cf029bee991ba56bbe9ebbc77d0fc...57c4b971f94c6eff41fd857d81ee7fa48af2709b
  [0.5.1]: https://github.com/ecorismap/ecorismap/compare/169ec0287a8129c93c38d0d826170176242bd8ed...bd97c8c1fe1cf029bee991ba56bbe9ebbc77d0fc
  [0.5.0]: https://github.com/ecorismap/ecorismap/compare/3e9b5a093965d8dd68a53b66b83962ad6a4cf594...169ec0287a8129c93c38d0d826170176242bd8ed
  [0.4.9]: https://github.com/ecorismap/ecorismap/compare/65c311635ef12f2d6d22842e1872ecfaa2064bcb...3e9b5a093965d8dd68a53b66b83962ad6a4cf594
  [0.4.8]: https://github.com/ecorismap/ecorismap/compare/7425433d6bae566e48067b2c8a36eacf27bd562e...65c311635ef12f2d6d22842e1872ecfaa2064bcb
  [0.4.6]: https://github.com/ecorismap/ecorismap/compare/6196449453febecc5eb2adcc21be183db21d73b8...7425433d6bae566e48067b2c8a36eacf27bd562e
  [0.4.5]: https://github.com/ecorismap/ecorismap/compare/27e5e0da2bfe9c67ae496efda7a9dbe8ff7d2b12...6196449453febecc5eb2adcc21be183db21d73b8
  [0.4.3]: https://github.com/ecorismap/ecorismap/compare/7ca59c7d5e9678397af39bd4eda43a7c9e83f4e8...27e5e0da2bfe9c67ae496efda7a9dbe8ff7d2b12
  [0.4.1]: https://github.com/ecorismap/ecorismap/compare/12f64c2289ebf291339f453d4cba33920120ae9a...0d9d02a29c54c21277cffa2ef8173144c993ad6a
  [0.4.0]: https://github.com/ecorismap/ecorismap/compare/12f64c2289ebf291339f453d4cba33920120ae9a...d3538ad56fd23f6b3293c54706576d57856356eb
  [0.3.13]: https://github.com/ecorismap/ecorismap/compare/80638642cfe69f9fa27464d8e6deb58bbcd698d0...12f64c2289ebf291339f453d4cba33920120ae9a
  [0.3.11]: https://github.com/ecorismap/ecorismap/compare/996dcffdb7baf6a08d2e4056920585422f26bd6f...80638642cfe69f9fa27464d8e6deb58bbcd698d0
  [0.3.9]: https://github.com/ecorismap/ecorismap/compare/8410b80fb75dcb65e214b431d4ddfadcd9afe9d4...996dcffdb7baf6a08d2e4056920585422f26bd6f
  [0.3.7]: https://github.com/ecorismap/ecorismap/compare/5b421a6fd52393b90b9f2c14adb536daa19639c0...8410b80fb75dcb65e214b431d4ddfadcd9afe9d4
  [0.3.5]: https://github.com/ecorismap/ecorismap/compare/d642a3f85075c51679cfe795b96b443b793ab605...5b421a6fd52393b90b9f2c14adb536daa19639c0
  [0.3.3]: https://github.com/ecorismap/ecorismap/compare/37e4fe928b7728a191e87b7538cbfd92554bfc6b...d642a3f85075c51679cfe795b96b443b793ab605
  [0.2.0]: https://github.com/ecorismap/ecorismap/compare/69d133b13d58a12f9ee4dbe406e1212560721551...37e4fe928b7728a191e87b7538cbfd92554bfc6b
  [0.1.10]: https://github.com/ecorismap/ecorismap/tree/69d133b13d58a12f9ee4dbe406e1212560721551
