declare module 'virtual:firebase-config' {
  export interface FirebaseAppletWebConfig {
    projectId: string;
    appId: string;
    apiKey: string;
    authDomain: string;
    firestoreDatabaseId?: string;
    storageBucket?: string;
    messagingSenderId?: string;
    measurementId?: string;
    oAuthClientId?: string;
    recaptchaSiteKey?: string;
  }

  const firebaseConfig: FirebaseAppletWebConfig;
  export default firebaseConfig;
}
