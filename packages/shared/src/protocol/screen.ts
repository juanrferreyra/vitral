import { rotateScreen, toMat3, type Mat3 } from '../geometry';
import type { DeviceState } from './messages';

/** Homografía vigente de una pantalla: la calibrada, corregida por lo que giró después según sus sensores. */
export function screenHomography(device: DeviceState): Mat3 | undefined {
  const calibrated = device.calibration?.homography;
  if (!calibrated) return undefined;
  const homography = toMat3(calibrated);
  return device.motion?.angle ? rotateScreen(homography, device.motion.angle, device.viewport) : homography;
}
