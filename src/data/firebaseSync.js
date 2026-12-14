import { db } from './firebase.js';
import { doc, getDoc, setDoc, collection, getDocs, onSnapshot } from 'firebase/firestore';
import {
  HOSPITALS, ADMIN_ROLES, rehydrateCustomLocations,
  saveBuiltinDepartments, restoreBuiltinDepartments,
} from './hospitalData.js';

const LOCAL_DOCTORS_KEY = 'arogyanav_doctors_';

// Push custom hospitals and roles to Firebase
export async function pushHospitalsToCloud() {
  if (!db) return;
  const customHospitals = {};
  const customRoles = {};
  
  Object.keys(HOSPITALS).forEach(hid => {
    if (hid !== 'H1' && hid !== 'H2') customHospitals[hid] = HOSPITALS[hid];
  });
  
  Object.keys(ADMIN_ROLES).forEach(roleId => {
    const r = ADMIN_ROLES[roleId];
    if (r.hospitalId !== 'H1' && r.hospitalId !== 'H2' && r.role !== 'super') {
      customRoles[roleId] = r;
    }
  });
  try {
    const builtinDepartments = saveBuiltinDepartments();
    await setDoc(doc(db, 'global', 'hospitals'), {
      hospitals: customHospitals,
      roles: customRoles,
      builtinDepartments,
    });
  } catch (e) {
    console.error('Error pushing hospitals to cloud', e);
  }
}

// Push a saved map graph to Firebase
export async function pushMapToCloud(hid, graph) {
  if (!db) return false;
  try {
    await setDoc(doc(db, 'maps', hid), { graph });
    return true;
  } catch (e) {
    console.error('Error pushing map to cloud', e);
    return false;
  }
}

// Pull ALL custom hospitals and maps from Firebase on startup
export async function pullAllFromCloud() {
  if (!db) return false;
  try {
    // 1. Pull hospitals
    const hospDoc = await getDoc(doc(db, 'global', 'hospitals'));
    if (hospDoc.exists()) {
      const data = hospDoc.data();
      if (data.hospitals) Object.assign(HOSPITALS, data.hospitals);
      if (data.builtinDepartments) restoreBuiltinDepartments(data.builtinDepartments);
      if (data.roles) {
        Object.entries(data.roles).forEach(([oldKey, r]) => {
          const key = r.role === 'super' ? 'super' : r.hospitalId;
          if (!r.pin) r.pin = oldKey; // Restore the PIN from the old key if missing
          ADMIN_ROLES[key] = r;
        });
      }
      // Sync back to local storage for immediate access next time
      localStorage.setItem('arogyanav_custom_hospitals', JSON.stringify(data));
    }

    // 2. Pull all maps
    const mapsSnap = await getDocs(collection(db, 'maps'));
    mapsSnap.forEach(docSnap => {
      const hid = docSnap.id;
      const graph = docSnap.data().graph;
      localStorage.setItem('arogyanav_map_graph_v2_' + hid, JSON.stringify(graph));
    });
    
    // Now that all maps are saved, rehydrate custom locations for QR scanner
    rehydrateCustomLocations();
    
    return true; // Successfully synced
  } catch (e) {
    console.error('Error pulling from cloud', e);
    return false;
  }
}

export async function pushDoctorStatusToCloud(hid, doctors) {
  try {
    localStorage.setItem(`${LOCAL_DOCTORS_KEY}${hid}`, JSON.stringify(doctors));
  } catch (e) {
    console.error('Error saving doctor status locally', e);
  }
  if (!db) return;
  try {
    await setDoc(doc(db, 'doctors', hid), { doctors });
  } catch (e) {
    console.error('Error pushing doctor status', e);
  }
}

export async function pullDoctorStatusFromCloud(hid) {
  if (db) {
    try {
      const docSnap = await getDoc(doc(db, 'doctors', hid));
      const doctors = docSnap.exists() ? docSnap.data().doctors : null;
      if (Array.isArray(doctors)) return doctors;
    } catch (e) {
      console.error('Error pulling doctor status from cloud', e);
    }
  }

  try {
    const savedDoctors = localStorage.getItem(`${LOCAL_DOCTORS_KEY}${hid}`);
    const doctors = savedDoctors ? JSON.parse(savedDoctors) : null;
    return Array.isArray(doctors) ? doctors : null;
  } catch (e) {
    console.error('Error restoring doctor status locally', e);
    return null;
  }
}

export function subscribeDoctorStatus(hid, onUpdate) {
  if (db) {
    return onSnapshot(
      doc(db, 'doctors', hid),
      snapshot => {
        const doctors = snapshot.exists() ? snapshot.data().doctors : null;
        if (Array.isArray(doctors)) onUpdate(doctors);
      },
      error => console.error(`Error listening for ${hid} doctor status`, error)
    );
  }

  if (typeof window === 'undefined') return () => {};
  const key = `${LOCAL_DOCTORS_KEY}${hid}`;
  function handleStorage(event) {
    if (event.key !== key || !event.newValue) return;
    try {
      const doctors = JSON.parse(event.newValue);
      if (Array.isArray(doctors)) onUpdate(doctors);
    } catch (e) {
      console.error('Error restoring doctor status from another tab', e);
    }
  }
  window.addEventListener('storage', handleStorage);
  return () => window.removeEventListener('storage', handleStorage);
}

