import { initializeApp, getApps } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getStorage, ref, uploadBytes, getDownloadURL } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-storage.js';
import { getFirestore, doc, setDoc, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { getSharedFirebaseConfig, getDeviceId } from './rsg-cloud-sync.js';

const SHOP_ID = 'rsg_main';

function dataUrlToBlob(dataUrl) {
  const [meta, b64] = dataUrl.split(',');
  const mime = (meta.match(/data:(.*?);base64/) || [])[1] || 'image/jpeg';
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
}

export async function pushMediaToSecondApp({
  id,
  mode,
  title,
  caption,
  imageFile,
  imageDataUrl,
  outOfStock = false,
  shopName = 'রকি স্টিকার ঘর (RSG)'
}) {
  const cfg = getSharedFirebaseConfig();
  if (!cfg?.projectId || !cfg?.storageBucket) {
    throw new Error('Firebase projectId এবং storageBucket সেট করুন');
  }

  const app = getApps().length ? getApps()[0] : initializeApp(cfg);
  const storage = getStorage(app);
  const db = getFirestore(app);

  const itemId = id || ('rsg_' + Date.now());
  let imageUrl = '';

  const blob = imageFile || (imageDataUrl?.startsWith('data:') ? dataUrlToBlob(imageDataUrl) : null);
  if (blob) {
    const storageRef = ref(storage, `shops/${SHOP_ID}/app_feed/${itemId}.jpg`);
    await uploadBytes(storageRef, blob, { contentType: 'image/jpeg' });
    imageUrl = await getDownloadURL(storageRef);
  }

  const payload = {
    id: itemId,
    shopId: SHOP_ID,
    shop: shopName,
    mode: mode || 'feed',
    title: title || '',
    caption: caption || '',
    imageUrl,
    outOfStock: Boolean(outOfStock),
    pushedByDevice: getDeviceId(),
    updatedAt: serverTimestamp()
  };

  await setDoc(doc(db, 'shops', SHOP_ID, 'app_feed', itemId), payload, { merge: true });
  return payload;
}
