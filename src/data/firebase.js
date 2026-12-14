import { initializeApp } from "firebase/app";
import { getFirestore } from "firebase/firestore";

// =========================================================================
// 🔥 FIREBASE CONFIGURATION 🔥
// Replace the entire firebaseConfig object below with the one from your 
// Firebase Console (Project Settings -> Web App).
// =========================================================================

const firebaseEnvironment = import.meta.env || {};
const firebaseConfig = {
  apiKey: firebaseEnvironment.VITE_FIREBASE_API_KEY,
  authDomain: firebaseEnvironment.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: firebaseEnvironment.VITE_FIREBASE_PROJECT_ID,
  storageBucket: firebaseEnvironment.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: firebaseEnvironment.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: firebaseEnvironment.VITE_FIREBASE_APP_ID
};

// =========================================================================

let db = null;

// Only initialize if the user has actually pasted their config
if (firebaseConfig.apiKey && firebaseConfig.apiKey !== "PASTE_YOUR_API_KEY_HERE") {
  try {
    db = getFirestore(initializeApp(firebaseConfig));
    console.log("🔥 Firebase initialized successfully!");
  } catch (error) {
    console.error("🔥 Firebase initialization error:", error);
  }
}

export { db };

