'use client';

// Trading-setup alerts only. Browser OS notifications appear on the monitor
// where the browser window is open — that is the reliable, simple behaviour.
// Sound is optional and OFF by default.

const KEY_ENABLED = 'alphatrade-desktop-alerts';
// Naya key — purana OFF value migrate na ho, default sound ON rahe.
const KEY_SOUND = 'alphatrade-alert-sound-v2';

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
    // audio blocked — visual notification still works
  }
}

export function isDesktopEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  return localStorage.getItem(KEY_ENABLED) === '1';
}

export function isSoundEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  return localStorage.getItem(KEY_SOUND) === '1';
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
      if (isSoundEnabled()) unlockAudio();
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
      gain.gain.exponentialRampToValueAtTime(0.09, start + 0.02);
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
    // inactive tab / browser policy — silently skip
  }
  playBeep(alert.severity);
}
