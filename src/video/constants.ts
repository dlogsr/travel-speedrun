export const WIDTH = 1080;
export const HEIGHT = 1920;
export const FPS = 30;
const KM_TO_MI = 0.621371;
export const miles = (km: number) => Math.round(km * KM_TO_MI);
export const fmt = (n: number) => n.toLocaleString('en-US');
