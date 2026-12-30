import { initializeApp, getApps } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  getFirestore,
  doc,
  setDoc,
  getDoc,
  deleteDoc,
  collection,
  addDoc,
  getDocs,
  onSnapshot,
  query,
  orderBy,
  limit,
  serverTimestamp,
  runTransaction
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { getSharedFirebaseConfig, getDeviceId } from './rsg-cloud-sync.js';

const SHOP_ID = 'rsg_main';
const FEED_COLLECTION = ['shops', SHOP_ID, 'app_feed'];
const MAX_SAFE_DATA_URL_CHARS = 750000;

function getDb() {
  const cfg = getSharedFirebaseConfig();
  if (!cfg?.projectId) {
    throw new Error('Firebase projectId সেট করুন');
  }
  const app = getApps().length ? getApps()[0] : initializeApp(cfg);
  return getFirestore(app);
}

export function escapeRsgText(str = '') {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function compressToDataUrl(fileOrDataUrl, maxW = 640, quality = 0.65) {
  if (!fileOrDataUrl) return '';
  if (typeof fileOrDataUrl === 'string' && /^https?:\/\//i.test(fileOrDataUrl)) {
    return fileOrDataUrl;
  }

  const levels = [
    { w: maxW, q: quality },
    { w: 480, q: 0.52 },
    { w: 360, q: 0.42 }
  ];

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const done = (val) => resolve(val);

    const renderLevels = () => {
      for (const lvl of levels) {
        const scale = Math.min(1, lvl.w / (img.width || lvl.w));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round((img.width || lvl.w) * scale));
        canvas.height = Math.max(1, Math.round((img.height || lvl.w) * scale));
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const out = canvas.toDataURL('image/jpeg', lvl.q);
        if (out.length <= MAX_SAFE_DATA_URL_CHARS || lvl === levels[levels.length - 1]) {
          done(out);
          return;
        }
      }
    };

    if (typeof fileOrDataUrl === 'string') {
      img.onload = renderLevels;
      img.onerror = () => done(fileOrDataUrl);
      img.src = fileOrDataUrl;
    } else {
      const objectUrl = URL.createObjectURL(fileOrDataUrl);
      img.onload = () => {
        URL.revokeObjectURL(objectUrl);
        renderLevels();
      };
      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        done('');
      };
      img.src = objectUrl;
    }
  });
}

export async function pushMediaToSecondApp({
  id,
  mode,
  title,
  caption,
  imageFile,
  imageDataUrl,
  price = '',
  category = '',
  outOfStock = false,
  shopName = 'রকি স্টিকার ঘর (RSG)',
  maxW = 640,
  quality = 0.65
} = {}) {
  const db = getDb();
  const itemId = String(id || ('rsg_' + Date.now()));

  let finalImage = '';
  const src = imageFile || imageDataUrl;
  if (src) {
    finalImage = await compressToDataUrl(src, maxW, quality);
  }

  const payload = {
    id: itemId,
    shopId: SHOP_ID,
    shop: shopName,
    mode: mode || 'feed',
    title: String(title || ''),
    caption: String(caption || ''),
    price: String(price || ''),
    category: String(category || ''),
    imageDataUrl: finalImage,
    imageUrl: finalImage,
    storageMode: 'firestore_compressed',
    outOfStock: Boolean(outOfStock),
    pushedByDevice: getDeviceId(),
    updatedAt: serverTimestamp()
  };

  await setDoc(doc(db, ...FEED_COLLECTION, itemId), payload, { merge: true });
  return payload;
}

export async function pushStockNoticeToSecondApp({
  id,
  title,
  caption = '',
  price = '',
  outOfStock = false,
  shopName = 'রকি স্টিকার ঘর (RSG)'
} = {}) {
  return pushMediaToSecondApp({
    id: id || ('stock_' + Date.now()),
    mode: outOfStock ? 'out_of_stock' : 'stock_update',
    title,
    caption,
    price,
    outOfStock,
    shopName
  });
}

export async function getMySecondAppVote(itemId) {
  if (!itemId) return { liked: false, rating: 0 };
  const db = getDb();
  const deviceId = getDeviceId();
  const snap = await getDoc(doc(db, ...FEED_COLLECTION, String(itemId), 'votes', deviceId));
  if (!snap.exists()) return { liked: false, rating: 0 };
  const data = snap.data() || {};
  return {
    liked: Boolean(data.liked),
    rating: Number(data.rating || 0)
  };
}

export async function likeSecondAppItem(itemId, { toggle = true } = {}) {
  if (!itemId) throw new Error('itemId আবশ্যক');
  const db = getDb();
  const deviceId = getDeviceId();
  const itemRef = doc(db, ...FEED_COLLECTION, String(itemId));
  const voteRef = doc(db, ...FEED_COLLECTION, String(itemId), 'votes', deviceId);

  return runTransaction(db, async (tx) => {
    const [itemSnap, voteSnap] = await Promise.all([tx.get(itemRef), tx.get(voteRef)]);
    const itemData = itemSnap.exists() ? itemSnap.data() : {};
    const voteData = voteSnap.exists() ? voteSnap.data() : {};

    let likesCount = Number(itemData.likesCount || 0);
    const alreadyLiked = Boolean(voteData.liked);
    let liked = true;

    if (toggle && alreadyLiked) {
      likesCount = Math.max(0, likesCount - 1);
      liked = false;
    } else if (!alreadyLiked) {
      likesCount += 1;
      liked = true;
    }

    tx.set(voteRef, { liked, deviceId, updatedAt: serverTimestamp() }, { merge: true });
    tx.set(itemRef, { likesCount, updatedAt: serverTimestamp() }, { merge: true });

    return { itemId: String(itemId), liked, likesCount };
  });
}

export async function rateSecondAppItem(itemId, stars) {
  if (!itemId) throw new Error('itemId আবশ্যক');
  const rating = Math.min(5, Math.max(1, Math.round(Number(stars) || 0)));
  if (!rating) throw new Error('১ থেকে ৫ স্টার দিন');

  const db = getDb();
  const deviceId = getDeviceId();
  const itemRef = doc(db, ...FEED_COLLECTION, String(itemId));
  const voteRef = doc(db, ...FEED_COLLECTION, String(itemId), 'votes', deviceId);

  return runTransaction(db, async (tx) => {
    const [itemSnap, voteSnap] = await Promise.all([tx.get(itemRef), tx.get(voteRef)]);
    const itemData = itemSnap.exists() ? itemSnap.data() : {};
    const voteData = voteSnap.exists() ? voteSnap.data() : {};

    const prevRating = Number(voteData.rating || 0);
    let ratingCount = Number(itemData.ratingCount || 0);
    let ratingSum = Number(itemData.ratingSum || 0);

    if (prevRating >= 1 && prevRating <= 5) {
      ratingSum = Math.max(0, ratingSum - prevRating) + rating;
    } else {
      ratingCount += 1;
      ratingSum += rating;
    }

    const ratingAvg = ratingCount > 0 ? Number((ratingSum / ratingCount).toFixed(1)) : 0;

    tx.set(voteRef, { rating, deviceId, updatedAt: serverTimestamp() }, { merge: true });
    tx.set(
      itemRef,
      { ratingCount, ratingSum, ratingAvg, updatedAt: serverTimestamp() },
      { merge: true }
    );

    return { itemId: String(itemId), myRating: rating, ratingCount, ratingAvg };
  });
}

export function getSecondAppRatingSummary(item = {}) {
  return {
    likesCount: Number(item.likesCount || 0),
    ratingCount: Number(item.ratingCount || 0),
    ratingAvg: Number(item.ratingAvg || 0),
    commentsCount: Number(item.commentsCount || 0)
  };
}

export async function addSecondAppComment(itemId, { author = 'গ্রাহক', text = '', stars = 0 } = {}) {
  if (!itemId) throw new Error('itemId আবশ্যক');
  const cleanText = String(text || '').trim();
  if (!cleanText) throw new Error('মন্তব্য লিখুন');

  const db = getDb();
  const deviceId = getDeviceId();
  const itemRef = doc(db, ...FEED_COLLECTION, String(itemId));
  const commentsCol = collection(db, ...FEED_COLLECTION, String(itemId), 'comments');
  const cleanStars = stars ? Math.min(5, Math.max(1, Math.round(Number(stars)))) : 0;

  const docRef = await addDoc(commentsCol, {
    author: String(author || 'গ্রাহক').slice(0, 60),
    text: cleanText.slice(0, 500),
    stars: cleanStars,
    deviceId,
    createdAt: serverTimestamp()
  });

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(itemRef);
    const data = snap.exists() ? snap.data() : {};
    const commentsCount = Number(data.commentsCount || 0) + 1;
    tx.set(itemRef, { commentsCount, updatedAt: serverTimestamp() }, { merge: true });
  });

  return { id: docRef.id, author, text: cleanText, stars: cleanStars };
}

export function subscribeSecondAppComments(itemId, callback, maxItems = 30) {
  if (!itemId) return () => {};
  const db = getDb();
  const q = query(
    collection(db, ...FEED_COLLECTION, String(itemId), 'comments'),
    orderBy('createdAt', 'desc'),
    limit(maxItems)
  );
  return onSnapshot(q, (snap) => {
    const comments = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    callback(comments);
  });
}

export function buildSecondAppShareUrl(baseUrl, itemId) {
  try {
    const u = new URL(baseUrl || window.location.href);
    if (itemId) u.searchParams.set('item', String(itemId));
    return u.toString();
  } catch {
    return baseUrl || '';
  }
}

export async function listSecondAppFeed(maxItems = 30) {
  const db = getDb();
  const q = query(
    collection(db, ...FEED_COLLECTION),
    orderBy('updatedAt', 'desc'),
    limit(maxItems)
  );
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export function subscribeSecondAppFeed(callback, maxItems = 30) {
  const db = getDb();
  const q = query(
    collection(db, ...FEED_COLLECTION),
    orderBy('updatedAt', 'desc'),
    limit(maxItems)
  );
  return onSnapshot(q, (snap) => {
    const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    callback(items);
  });
}

export async function deleteSecondAppItem(itemId) {
  if (!itemId) throw new Error('itemId আবশ্যক');
  const db = getDb();
  await deleteDoc(doc(db, ...FEED_COLLECTION, String(itemId)));
  return true;
}

if (typeof window !== 'undefined') {
  window.RSGMediaPush = {
    shopId: SHOP_ID,
    escapeRsgText,
    pushMediaToSecondApp,
    pushStockNoticeToSecondApp,
    getMySecondAppVote,
    likeSecondAppItem,
    rateSecondAppItem,
    getSecondAppRatingSummary,
    addSecondAppComment,
    subscribeSecondAppComments,
    buildSecondAppShareUrl,
    listSecondAppFeed,
    subscribeSecondAppFeed,
    deleteSecondAppItem
  };
}
