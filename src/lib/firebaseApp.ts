import { initializeApp } from 'firebase/app';
import { getFirestore } from 'firebase/firestore';

const firebaseConfig = {
  apiKey: 'AIzaSyBalXAeW2LqmFYc08-gm0ms7Xi1Z9W9ZoU',
  authDomain: 'success-allies-2026-za.firebaseapp.com',
  projectId: 'success-allies-2026-za',
  storageBucket: 'success-allies-2026-za.firebasestorage.app',
  messagingSenderId: '1025891698843',
  appId: '1:1025891698843:web:caf4bc6f80169992085e3e',
};

export const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, 'ai-studio-6cb80c12-e90f-44d4-8773-0da62e0d605d');

export const connectedFirebaseConfig = {
  projectId: firebaseConfig.projectId,
  authDomain: firebaseConfig.authDomain,
  firestoreDatabaseId: 'ai-studio-6cb80c12-e90f-44d4-8773-0da62e0d605d',
};
