import { initializeApp, getApps } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  getFirestore, doc, setDoc, getDoc, onSnapshot,
  serverTimestamp, writeBatch
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const SHOP_ID = 'rsg_main';
const DEVICE_KEY = 'rsg_device_id_v1';
const QUEUE_KEY = 'rsg_cloud_queue_v1';

export function getDeviceId() {
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id) {
    id = 'dev_' + Math.random().toString(36).slice(2, 10) + '_' + Date.now().toString(36);
    localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}

export function getSharedFirebaseConfig() {
  if (window.__RSG_FIREBASE_CONFIG__?.projectId) return window.__RSG_FIREBASE_CONFIG__;
  try {
    const saved = JSON.parse(localStorage.getItem('rsg_firebase_cfg_v1') || 'null');
    if (saved?.projectId) return saved;
  } catch (_) {}
  return null;
}

export function initCloudSync({ onRemoteUpdate, onStatusChange }) {
  const cfg = getSharedFirebaseConfig();
  if (!cfg?.projectId) {
    onStatusChange?.('Firebase Config বাকি');
    return null;
  }

  const app = getApps().length ? getApps()[0] : initializeApp(cfg);
  const db = getFirestore(app);
  const deviceId = getDeviceId();
  const stateRef = doc(db, 'shops', SHOP_ID, 'master', 'state');
  const backupRef = doc(db, 'shops', SHOP_ID, 'backups', `daily_${new Date().toISOString().slice(0, 10)}`);

  let applyingRemote = false;
  let pushTimer = null;

  const readQueue = () => {
    try { return JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]'); } catch (_) { return []; }
  };
  const writeQueue = (q) => localStorage.setItem(QUEUE_KEY, JSON.stringify(q));

  async function flushQueue() {
    if (!navigator.onLine) return;
    const queue = readQueue();
    if (!queue.length) return;
    const latest = queue[queue.length - 1];
    try {
      await setDoc(stateRef, { ...latest, syncedAt: serverTimestamp() }, { merge: true });
      writeQueue([]);
      onStatusChange?.('লাইভ সিঙ্ক চালু');
    } catch (_) {
      onStatusChange?.(`কিউ: ${queue.length}`);
    }
  }

  async function pushSnapshot(payload, forceBackup = false) {
    if (applyingRemote) return;
    const envelope = {
      shopId: SHOP_ID,
      updatedByDevice: deviceId,
      clientUpdatedAt: Date.now(),
      updatedAtIso: new Date().toISOString(),
      payload
    };

    const queue = readQueue();
    queue.push(envelope);
    writeQueue(queue.slice(-20));
    onStatusChange?.('সিঙ্ক হচ্ছে...');

    if (!navigator.onLine) {
      onStatusChange?.(`অফলাইন কিউ: ${queue.length}`);
      return;
    }

    try {
      const batch = writeBatch(db);
      batch.set(stateRef, { ...envelope, syncedAt: serverTimestamp() }, { merge: true });
      if (forceBackup) {
        batch.set(backupRef, { ...envelope, backedUpAt: serverTimestamp() }, { merge: true });
      }
      await batch.commit();
      writeQueue([]);
      onStatusChange?.('লাইভ সিঙ্ক চালু');
    } catch (_) {
      onStatusChange?.(`কিউ: ${readQueue().length}`);
    }
  }

  function schedulePush(getPayload) {
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => pushSnapshot(getPayload(), false), 700);
  }

  const unsubscribe = onSnapshot(stateRef, (snap) => {
    if (!snap.exists()) return;
    const data = snap.data();
    if (!data?.payload) return;
    if (data.updatedByDevice === deviceId) return;
    applyingRemote = true;
    try {
      onRemoteUpdate?.(data.payload, data);
      onStatusChange?.('রিমোট আপডেট এসেছে');
    } finally {
      setTimeout(() => { applyingRemote = false; }, 250);
    }
  });

  async function pullOnce() {
    const snap = await getDoc(stateRef);
    if (snap.exists() && snap.data()?.payload) {
      applyingRemote = true;
      try { onRemoteUpdate?.(snap.data().payload, snap.data()); }
      finally { applyingRemote = false; }
    }
  }

  window.addEventListener('online', flushQueue);
  flushQueue();

  return { db, deviceId, pushSnapshot, schedulePush, pullOnce, flushQueue, unsubscribe };
}
