// In your Web Admin firebaseConfig.js
import { initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import { getFirestore } from "firebase/firestore";
import { getStorage } from "firebase/storage";

// Use the SAME config as React Native
const firebaseConfig = {
  apiKey: "AIzaSyA2JGRN-HgcbNgJX0jeDLPPgjeWFORjX0g",
  authDomain: "drivemateapp-89f62.firebaseapp.com",
  projectId: "drivemateapp-89f62",
  storageBucket: "drivemateapp-89f62.appspot.com",
  messagingSenderId: "724130550626",
  appId: "1:724130550626:web:50b002af14248f1072123b"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);

// Export services
export const auth = getAuth(app);
export const db = getFirestore(app);
export const storage = getStorage(app);
export default app;