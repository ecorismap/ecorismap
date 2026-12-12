import React from 'react';
import { PanResponderInstance } from 'react-native';
import MapView, { Region } from 'react-native-maps';
import { MapRef, ViewState } from 'react-map-gl/maplibre';
import { LocationStateType, LocationType, PoiInfoType, MapLocationInfoType, TrackPointInfoType } from '../types';

export interface MapViewContextType {
  mapViewRef: React.RefObject<MapView | MapRef | null>;
  mapType: string;
  zoom: number;
  zoomDecimal: number;
  onRegionChangeMapView: (region: Region | ViewState) => void;
  // 移動中（回転操作・アニメーション中）のregionイベント。地図の方位の追従に使う（ネイティブ2Dのみ）
  onRegionChangingMapView: () => void;
  // 2D地図を2本指で回転できるか（ネイティブのみ。Webは常にmaplibre側の設定に従う）
  mapRotateEnabled: boolean;
  onDragMapView: () => void;
  onDrop: (acceptedFiles: File[]) => void;
  pressZoomIn: () => void;
  pressZoomOut: () => void;
  pressCompass: () => void;
  headingUp: boolean;
  azimuth: number;
  currentLocation: {
    latitude: number;
    longitude: number;
    altitude?: number;
    accuracy?: number;
  } | null;
  // currentLocationがキャッシュ由来の古い位置（衛星捕捉中の灰色マーカー表示）かどうか
  isLocationStale: boolean;
  gpsState: LocationStateType;
  pressGPS: () => void;
  // GPSボタンの長押しパネルから外部GNSS受信機の設定（GPSの設定画面）を開く
  openGpsSettings: () => void;
  // Web専用: maplibre GeolocateControl（地図の現在地ボタン）のイベントからアプリのGPS状態を同期する
  updateLocationFromWebGeolocate: (coords: LocationType) => void;
  endWebGeolocate: () => void;
  panResponder: PanResponderInstance;
  isDrawLineVisible: boolean;
  isTerrainActive?: boolean;
  toggleTerrain?: () => void;
  poiInfo: PoiInfoType | null;
  setPoiInfo: (poi: PoiInfoType | null) => void;
  mapLocationInfo: MapLocationInfoType | null;
  setMapLocationInfo: (location: MapLocationInfoType | null) => void;
  // 長押しポップアップから可視領域作成ダイアログを開く
  pressCreateViewshed: (coordinate: LocationType, snapPoint?: { coordinate: LocationType; name: string }) => void;
  trackPointInfo: TrackPointInfoType | null;
  setTrackPointInfo: (info: TrackPointInfoType | null) => void;
}

export const MapViewContext = React.createContext<MapViewContextType>({} as MapViewContextType);
