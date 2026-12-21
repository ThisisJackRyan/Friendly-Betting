// Google's public sample AdMob IDs, which always serve test ads. The app ships
// real iOS IDs (src/ads/config.js); tests written for the test-ID behavior
// (Pro ignored, sample units after a UMP error) put these back into AD_IDS
// with useSampleAdIds(), and restoreAdIds() puts the shipped ones back.
import { AD_IDS } from '../config';

export const SAMPLE_AD_IDS = {
  ios: {
    appId: 'ca-app-pub-3940256099942544~1458002511',
    interstitial: 'ca-app-pub-3940256099942544/4411468910',
    banner: 'ca-app-pub-3940256099942544/2934735716',
    rewarded: 'ca-app-pub-3940256099942544/1712485313',
  },
  android: {
    appId: 'ca-app-pub-3940256099942544~3347511713',
    interstitial: 'ca-app-pub-3940256099942544/1033173712',
    banner: 'ca-app-pub-3940256099942544/6300978111',
    rewarded: 'ca-app-pub-3940256099942544/5224354917',
  },
};

const SHIPPED = JSON.parse(JSON.stringify(AD_IDS));

function copyInto(source) {
  ['ios', 'android'].forEach((os) => Object.assign(AD_IDS[os], source[os]));
}

export function useSampleAdIds() {
  copyInto(SAMPLE_AD_IDS);
}

export function restoreAdIds() {
  copyInto(SHIPPED);
}
