'use client';

// Trading-setup alerts only. Sound is OFF by default and stays off.
// Second display: a dedicated popup window is opened (on user click) and
// positioned to the right of the primary screen. OS notifications are the
// fallback because browsers cannot choose a physical monitor for them.

const KEY_ENABLED = 'alphatrade-desktop-alerts';
const KEY_SECOND = 'alphatrade-second-display';
const KEY_SOUND = 'alphatrade-alert-sound';
const BOARD_URL = '/alert-board.html';
const BOARD_NAME = 'tradedu-alert-board';

type Severity = 'info' | 'success' | 'warning' | 'error';
export interface DesktopAlert {
  title: string;
  body?: string;
  tag?: string;
  severity?: Severity;
}

let alertWin: Window | null = null;
let boardReady = false;
const pending: DesktopAlert[] = [];
let audioCtx: AudioContext | null = null;

function flushPending() {
  if (!boardReady || !alertWin || alertWin.closed) return;
  while (pending.length) {
    const a = pending.shift()!;
    try {
      alertWin.postMessage({ __tradeduAlert: true, ...a }, window.location.origin);
      playBeep(a.severity);
    } catch {
      // next alert will retry
    }
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('message', (event) => {
    if (event.origin !== window.location.origin) return;
    if (event.data && event.data.__tradeduReady) {
      boardReady = true;
      flushPending();
    }
  });
}

function unlockAudio() {
  try {
    const AC = window.AudioContext || (window as any).webkitAudioContext;
    if (AC && !audioCtx) audioCtx = new AC();
    void audioCtx?.resume?.();
  } catch {
    // audio blocked — alert still works
  }
}

// Default OFF — aap khud toggle se on kar sakte hain.
export function isSoundEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  return localStorage.getItem(KEY_SOUND) === '1';
}

export function setSoundEnabled(enabled: boolean) {
  if (typeof window === 'undefined') return;
  localStorage.setItem(KEY_SOUND, enabled ? '1' : '0');
  if (enabled) unlockAudio();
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
    // sound optional
  }
}

export function isDesktopEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  return localStorage.getItem(KEY_ENABLED) === '1';
}

export function isSecondScreenEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  return localStorage.getItem(KEY_SECOND) === '1';
}

/** Must be called from a user gesture (click) — popup blockers require it. */
export function openSecondScreenAlerts(): boolean {
  if (typeof window === 'undefined') return false;
  if (alertWin && !alertWin.closed) {
    alertWin.focus();
    boardReady = false;
    try {
      alertWin.postMessage({ __tradeduPing: true }, window.location.origin);
    } catch {
      // board will re-announce on load
    }
    return true;
  }
  const left = Math.max(0, window.screen.width + 10);
  const features = `popup=yes,width=390,height=560,left=${left},top=20`;
  const win = window.open(BOARD_URL, BOARD_NAME, features);
  if (!win) return false;
  alertWin = win;
  boardReady = false;
  localStorage.setItem(KEY_SECOND, '1');
  localStorage.setItem(KEY_ENABLED, '1');
  return true;
}

export function closeSecondScreenAlerts() {
  if (alertWin && !alertWin.closed) alertWin.close();
  alertWin = null;
  if (typeof window !== 'undefined') localStorage.setItem(KEY_SECOND, '0');
}

export function disableDesktopAlerts() {
  if (typeof window === 'undefined') return;
  closeSecondScreenAlerts();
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
      return true;
    }
    localStorage.setItem(KEY_ENABLED, '0');
    return false;
  } catch {
    return false;
  }
}

export function sendDesktopAlert(alert: DesktopAlert) {
  if (!isDesktopEnabled()) return;

  // 1) Second-display mode: ONLY the board window. Kabhi bhi OS notification
  //    nahi — warna pehle display par popup aa jata hai (user ka complaint).
  if (isSecondScreenEnabled()) {
    // Purani board window wapas pakdo (page reload ke baad reference kho jata hai).
    if ((!alertWin || alertWin.closed) && typeof window !== 'undefined') {
      try {
        const left = Math.max(0, window.screen.width + 10);
        const recovered = window.open(BOARD_URL, BOARD_NAME, `popup=yes,width=390,height=560,left=${left},top=20`);
        if (recovered && !recovered.closed) {
          alertWin = recovered;
          boardReady = false;
          recovered.postMessage({ __tradeduPing: true }, window.location.origin);
        }
      } catch {
        // popup blocked — queue me reh jayega
      }
    }

    // Board abhi load ho raha ho to message queue me rakho — ready hone par
    // automatically flush hoga. OS notification bilkul nahi (pehla display safe).
    if (boardReady && alertWin && !alertWin.closed) {
      flushPending();
      try {
        alertWin.postMessage({ __tradeduAlert: true, ...alert }, window.location.origin);
        playBeep(alert.severity);
      } catch {
        // ignore
      }
    } else {
      pending.push(alert);
      if (pending.length > 10) pending.shift();
    }
    return;
  }

  // 2) Normal mode: OS notification. Placement OS/browser control karta hai.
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
  playBeep(alert.severity); // sirf tab jab aap ne Sound ON kiya ho
}
