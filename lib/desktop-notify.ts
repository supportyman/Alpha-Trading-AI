'use client';

// Desktop notifications + short sound for live trading alerts.
// Browser permission sirf user click par mangi jati hai (enable toggle).
// Koi external service ya paid API nahi.

const KEY_ENABLED = 'alphatrade-desktop-alerts';
const KEY_SOUND = 'alphatrade-alert-sound';

type Severity = 'info' | 'success' | 'warning' | 'error';
export interface DesktopAlert {
  title: string;
  body?: string;
  tag?: string;
  severity?: Severity;
}

let audioCtx: AudioContext | null = null;

function unlockAudio() {
  try {
    const AC = window.AudioContext || (window as any).webkitAudioContext;
    if (AC && !audioCtx) audioCtx = new AC();
    void audioCtx?.resume?.();
  } catch {
    // audio blocked — notification still works
  }
}

export function isDesktopEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  return localStorage.getItem(KEY_ENABLED) === '1';
}

export function isSoundEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  return localStorage.getItem(KEY_SOUND) !== '0';
}

export function setSoundEnabled(enabled: boolean) {
  if (typeof window === 'undefined') return;
  localStorage.setItem(KEY_SOUND, enabled ? '1' : '0');
  if (enabled) unlockAudio();
}

export function disableDesktopAlerts() {
  if (typeof window === 'undefined') return;
  localStorage.setItem(KEY_ENABLED, '0');
}

export async function enableDesktopAlerts(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (!('Notification' in window)) return false;
  try {
    let permission = Notification.permission;
    if (permission === 'default') permission = await Notification.requestPermission();
    if (permission === 'granted') {
      localStorage.setItem(KEY_ENABLED, '1');
      unlockAudio();
      return true;
    }
    localStorage.setItem(KEY_ENABLED, '0');
    return false;
  } catch {
    return false;
  }
}

export function playBeep(severity: Severity = 'info') {
  if (!isSoundEnabled()) return;
  try {
    unlockAudio();
    if (!audioCtx) return;
    const freq = severity === 'success' ? 880 : severity === 'warning' ? 660 : severity === 'error' ? 440 : 740;
    const now = audioCtx.currentTime;
    for (let i = 0; i < 2; i++) {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const start = now + i * 0.16;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.12, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.12);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(start);
      osc.stop(start + 0.13);
    }
  } catch {
    // sound is optional
  }
}

export function sendDesktopAlert(alert: DesktopAlert) {
  if (!isDesktopEnabled()) return;
  try {
    if ('Notification' in window && Notification.permission === 'granted') {
      const n = new Notification(alert.title, {
        body: alert.body,
        icon: '/icon.svg',
        tag: alert.tag || alert.title,
      });
      n.onerror = () => undefined;
    }
  } catch {
    // some browsers block notifications in inactive tabs — sound still plays
  }
  playBeep(alert.severity);
}
