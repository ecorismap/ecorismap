import { act, renderHook } from '@testing-library/react-hooks';
import { useFeatureStyle } from '../useFeatureStyle';
import { ColorTypesType, LayerType } from '../../types';

const createLayer = (
  colorType: ColorTypesType,
  type: LayerType['type'] = 'POINT',
  toolPalette?: LayerType['toolPalette']
): LayerType => ({
  id: 'L1',
  name: 'Layer 1',
  type,
  toolPalette,
  visible: true,
  active: true,
  permission: 'PRIVATE',
  colorStyle: {
    colorType,
    color: '#ff0000',
    transparency: 0.2,
    fieldName: '',
    customFieldValue: '',
    colorRamp: 'RANDOM',
    colorList: [],
    lineWidth: 1.5,
  },
  label: 'name',
  field: [],
});

// プロジェクトを開いているかどうかをテストごとに切り替える
let mockProjectId: string | undefined;

jest.mock('react-redux', () => ({
  useDispatch: () => jest.fn(),
  useSelector: (selector: (state: any) => unknown) =>
    selector({
      settings: { projectId: mockProjectId },
      dataSet: [],
      layers: [],
    }),
  shallowEqual: jest.fn(),
}));

jest.mock('../../modules/selectors', () => ({
  selectDataSetForLayer: () => [],
}));

//飛翔図パレットは組織アカウント限定のため有効にしておく
jest.mock('../useFeatureFlags', () => ({
  useFeatureFlags: () => ({ hisyouTool: true, mapPresets: true, layerPresets: true }),
}));

describe('useFeatureStyle カラータイプの選択肢', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  test('プロジェクトを開いていないときはユーザー別を除外する', () => {
    mockProjectId = undefined;
    const { result } = renderHook(() => useFeatureStyle(createLayer('SINGLE'), false));

    expect(result.current.colorTypes).not.toContain('USER');
    expect(result.current.colorTypes).toEqual(['SINGLE', 'CATEGORIZED']);
    // ラベルは選択肢と同じ数・同じ並びであること
    expect(result.current.colorTypeLabels).toHaveLength(result.current.colorTypes.length);
  });

  test('用途が飛翔図・植生図のレイヤだけ個別を選べる', () => {
    mockProjectId = 'P1';
    const hisyou = renderHook(() => useFeatureStyle(createLayer('SINGLE', 'LINE', 'HISYOU'), false));
    const vegetation = renderHook(() => useFeatureStyle(createLayer('SINGLE', 'POLYGON', 'VEGETATION'), false));

    expect(hisyou.result.current.colorTypes).toContain('INDIVIDUAL');
    expect(vegetation.result.current.colorTypes).toContain('INDIVIDUAL');
  });

  test('用途が未設定のレイヤは個別を選べない（色を書き込む経路が無くフォールバック色になるため）', () => {
    mockProjectId = 'P1';
    const point = renderHook(() => useFeatureStyle(createLayer('SINGLE', 'POINT'), false));
    const line = renderHook(() => useFeatureStyle(createLayer('SINGLE', 'LINE'), false));
    const polygon = renderHook(() => useFeatureStyle(createLayer('SINGLE', 'POLYGON'), false));

    expect(point.result.current.colorTypes).not.toContain('INDIVIDUAL');
    expect(line.result.current.colorTypes).not.toContain('INDIVIDUAL');
    expect(polygon.result.current.colorTypes).not.toContain('INDIVIDUAL');
  });

  test('個別が設定済みのレイヤは選択肢に残す（切り替えれば消える）', () => {
    mockProjectId = undefined;
    const { result } = renderHook(() => useFeatureStyle(createLayer('INDIVIDUAL', 'POINT'), false));

    // 選択中の値が選択肢から消えるとピッカーの表示が壊れるため残す
    expect(result.current.colorTypes).toContain('INDIVIDUAL');
  });

  test('プロジェクトを開いているときはユーザー別を含む', () => {
    mockProjectId = 'P1';
    const { result } = renderHook(() => useFeatureStyle(createLayer('SINGLE'), false));

    expect(result.current.colorTypes).toContain('USER');
    expect(result.current.colorTypeLabels).toHaveLength(result.current.colorTypes.length);
  });

  test('ユーザー別が設定済みのレイヤは、プロジェクト外でも選択肢に残す', () => {
    mockProjectId = undefined;
    const { result } = renderHook(() => useFeatureStyle(createLayer('USER'), false));

    // 選択中の値が選択肢から消えるとピッカーの表示が壊れるため残す
    expect(result.current.colorTypes).toContain('USER');
  });
});

describe('useFeatureStyle 色の更新ボタン', () => {
  const createCategorizedLayer = (colorList: LayerType['colorStyle']['colorList']): LayerType => {
    const layer = createLayer('CATEGORIZED', 'POLYGON');
    return {
      ...layer,
      colorStyle: { ...layer.colorStyle, fieldName: 'kind', colorList },
      field: [
        {
          id: 'F1',
          name: 'kind',
          format: 'LIST',
          list: [
            { value: 'A', isOther: false, customFieldValue: '' },
            { value: 'B', isOther: false, customFieldValue: '' },
          ],
        },
      ],
    };
  };

  beforeEach(() => {
    mockProjectId = undefined;
  });

  test('区分が増えたときは既存の色を残し、新しい区分だけ色を付ける', () => {
    //レンダーのたびにレイヤを作り直すと、レイヤの変化とみなされて色の状態がリセットされ続ける
    const layer = createCategorizedLayer([{ value: 'A', color: '#111111' }]);
    const { result } = renderHook(() => useFeatureStyle(layer, false));

    act(() => result.current.reloadValue());

    expect(result.current.colorStyle.colorList.map((c) => c.value)).toEqual(['A', 'B']);
    expect(result.current.colorStyle.colorList[0].color).toBe('#111111');
  });

  test('区分が変わらないときは押すたびに全ての色を振り直す', () => {
    const layer = createCategorizedLayer([
      { value: 'A', color: '#111111' },
      { value: 'B', color: '#222222' },
    ]);
    const { result } = renderHook(() => useFeatureStyle(layer, false));

    act(() => result.current.reloadValue());
    const first = result.current.colorStyle.colorList.map((c) => c.color);
    expect(first).not.toEqual(['#111111', '#222222']);

    act(() => result.current.reloadValue());
    expect(result.current.colorStyle.colorList.map((c) => c.color)).not.toEqual(first);
  });
});

describe('useFeatureStyle カラーリストの透過の一括変更', () => {
  const createCategorized = (colors: string[]): LayerType => {
    const layer = createLayer('CATEGORIZED', 'POLYGON');
    layer.colorStyle.colorList = colors.map((color, i) => ({ value: `v${i}`, color }));
    return layer;
  };

  test('色味と値を変えずに、全部の色の透明度を揃える', () => {
    const layer = createCategorized(['#ff0000', 'rgba(0,128,0,0.9)', '#0000FFee']);
    const { result } = renderHook(() => useFeatureStyle(layer, false));
    act(() => result.current.changeColorListTransparency(0.7));
    expect(result.current.colorStyle.colorList).toEqual([
      { value: 'v0', color: 'rgba(255,0,0,0.3)' },
      { value: 'v1', color: 'rgba(0,128,0,0.3)' },
      { value: 'v2', color: 'rgba(0,0,255,0.3)' },
    ]);
    expect(result.current.colorListTransparency).toBe(0.7);
    expect(result.current.isEdited).toBe(true);
    // 単色用の色と、元のレイヤは変えない
    expect(result.current.colorStyle.color).toBe('#ff0000');
    expect(layer.colorStyle.colorList[0].color).toBe('#ff0000');
  });

  test('色ごとに透明度が違うときと、色が無いときは0を示す', () => {
    const mixed = createCategorized(['rgba(0,0,0,0.5)', 'rgba(0,0,0,0.2)']);
    expect(renderHook(() => useFeatureStyle(mixed, false)).result.current.colorListTransparency).toBe(0);
    const empty = createCategorized([]);
    expect(renderHook(() => useFeatureStyle(empty, false)).result.current.colorListTransparency).toBe(0);
  });
});
