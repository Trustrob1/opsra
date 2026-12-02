/**
 * frontend/src/shared/cameraSupport.js
 * SCAN-1 — true when this browser can scan barcodes with the camera (its own BarcodeDetector + a camera).
 */
export const cameraScanSupported = () => typeof window !== 'undefined' && 'BarcodeDetector' in window
  && typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia
