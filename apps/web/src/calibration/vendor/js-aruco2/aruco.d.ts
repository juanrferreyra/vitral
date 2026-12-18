export interface ArucoCorner {
  x: number;
  y: number;
}

export interface ArucoMarker {
  id: number;
  corners: [ArucoCorner, ArucoCorner, ArucoCorner, ArucoCorner];
  hammingDistance: number;
}

export interface ArucoImage {
  width: number;
  height: number;
  data: Uint8ClampedArray | number[];
}

export declare const AR: {
  Detector: new (config?: { dictionaryName?: string; maxHammingDistance?: number }) => {
    detect(image: ArucoImage): ArucoMarker[];
  };
  Dictionary: new (name: string) => {
    codeList: string[];
    markSize: number;
    nBits: number;
  };
};
