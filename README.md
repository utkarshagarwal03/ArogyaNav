# ArogyaNav

A React + Vite prototype for QR-based indoor hospital wayfinding, department search, doctor availability, and map editing.

## Run locally

```sh
npm ci
npm run dev
```

Run the production build and focused logic tests with:

```sh
npm run build
npm test
npm run lint
```

Firebase sync is optional. Configure the `VITE_FIREBASE_*` variables referenced in `src/data/firebase.js` in your local environment. The app falls back to browser storage when Firebase is not configured.

## Prototype limitations

- Map distances, walking times, floor layouts, and some hospital directory details are illustrative. Do not rely on them for real patient navigation until verified against approved floor plans and on-site measurements.
- Navi AI is a wayfinding helper, not a medical diagnostic or triage service. For urgent symptoms, go to Emergency or contact local emergency services.
- Admin PIN login is demo-only client-side access control. It does not authenticate users or secure Firebase data. Do not use it to protect production or patient information.
- Firebase Firestore security rules and production authentication must be configured separately before deploying with real data.
