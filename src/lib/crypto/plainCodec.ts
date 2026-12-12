import { gzip, unzip } from '../../utils/Zip';

/**
 * 暗号なしモード（FUNC_ENCRYPTION=false。Firebaseエミュレータにつないだ開発・E2E）の符号化。
 * 暗号化の代わりに gzip だけを掛ける。本番では使わない。
 */
export const encodePlain = (data: unknown): string[] => [gzip(JSON.stringify(data))];

export const decodePlain = (encdata: string[]): unknown => JSON.parse(unzip(encdata[0]));
