import { useState, useEffect } from 'react';
import './index.css';
import QrScannerView    from './components/QrScannerView';
import DestinationView  from './components/DestinationView';
import NavigationView   from './components/NavigationView';
import AiChatbot        from './components/AiChatbot';
import AdminView        from './components/AdminView';
import {
  INITIAL_DOCTORS, injectGraphStore,
  H2_INITIAL_DOCTORS, HOSPITALS, ADMIN_ROLES,
  saveCustomHospitals, saveBuiltinDepartments, getEffectiveDepartments,
} from './data/hospitalData';
import * as mapGraphStore from './data/mapGraphStore';
import { QrCode, MapPin, Navigation, Check, ExternalLink, ShieldAlert } from 'lucide-react';

// Inject Dijkstra graph store into hospitalData so generateRoute uses it
injectGraphStore(mapGraphStore);

const STEPS = [
  { id: 'scan',     label: 'Scan',        icon: QrCode },
  { id: 'select',   label: 'Destination', icon: MapPin },
  { id: 'navigate', label: 'Navigate',    icon: Navigation },
];



function StepBar({ currentStep }) {
  if (currentStep === 'admin') return null;
  const currentIdx = STEPS.findIndex(s => s.id === currentStep);
  return (
    <div className="step-bar" role="navigation" aria-label="Progress">
      {STEPS.map((step, idx) => {
        const status = idx < currentIdx ? 'done' : idx === currentIdx ? 'active' : '';
        const Icon = step.icon;
        return (
          <div key={step.id} className={`step-item ${status}`} aria-current={status === 'active' ? 'step' : undefined}>
            <div className="step-circle">
              {status === 'done' ? <Check size={14} /> : <Icon size={14} />}
            </div>
            <span className="step-label">{step.label}</span>
          </div>
        );
      })}
    </div>
  );
}

// Dynamic location lookup across all hospitals (used by URL QR deep-links)
function getAllLocations() {
  const locs = {};
  Object.values(HOSPITALS).forEach(h => {
    if (h.locations) Object.assign(locs, h.locations);
  });
  return locs;
}

// Dynamic department lookup across all hospitals
function getAllDepartments() {
  const depts = [];
  Object.values(HOSPITALS).forEach(h => {
    if (h.departments) depts.push(...h.departments);
  });
  return depts;
}

function getHospitalIdForLocation(location) {
  if (!location) return null;
  if (location.hospitalId && HOSPITALS[location.hospitalId]) return location.hospitalId;
  const registeredHospitalId = Object.keys(HOSPITALS).find(
    hospitalId => HOSPITALS[hospitalId]?.locations?.[location.id]
  );
  if (registeredHospitalId) return registeredHospitalId;
  return location.id?.startsWith('H2-') ? 'H2' : null;
}

function getInitialState() {
  const isAdmin = window.location.pathname.startsWith('/admin');
  try {
    const params = new URLSearchParams(window.location.search);
    const locId  = params.get('loc') || params.get('from') || params.get('location');
    const deptId = params.get('to')  || params.get('dept');
    const allLocs = getAllLocations();
    const allDepts = getAllDepartments();
    
    if (locId && allLocs[locId]) {
      const loc  = allLocs[locId];
      let   dept = null;
      if (deptId) dept = allDepts.find(d => d.id === deptId || d.shortName.toLowerCase() === deptId.toLowerCase());
      return { screen: dept ? 'navigate' : 'select', location: loc, destination: dept, isAdmin };
    }
  } catch (e) {
    console.warn('Error parsing URL parameters:', e);
  }
  return { screen: 'scan', location: null, destination: null, isAdmin };
}

import {
  pullAllFromCloud, pullDoctorStatusFromCloud, pushDoctorStatusToCloud,
  pushHospitalsToCloud, subscribeDoctorStatus,
} from './data/firebaseSync';

export default function App() {
  const [initialState]                 = useState(getInitialState);
  const [screen, setScreen]            = useState(initialState.screen);
  const [currentLocation, setLocation] = useState(initialState.location);
  const [destination, setDestination]  = useState(initialState.destination);
  const [doctors, setDoctors]          = useState(INITIAL_DOCTORS);
  const [h2Doctors, setH2Doctors]      = useState(H2_INITIAL_DOCTORS);
  // Custom hospitals (H3, H4, …) — keyed by hospitalId
  const [customDoctors, setCustomDoctors] = useState({});
  const [, setDataVersion] = useState(0);
  const refreshData = () => setDataVersion(v => v + 1);

  // Admin auth state
  const [adminRole, setAdminRole]         = useState(null);   // null | 'super' | 'hospital'
  const [adminHospitalId, setAdminHospitalId] = useState(null); // null | 'H1' | 'H2'
  const [showPinModal, setShowPinModal]   = useState(initialState.isAdmin);
  const [selectedRole, setSelectedRole]   = useState('super'); // which role user is trying to log in as
  const [pinInput, setPinInput]           = useState('');
  const [pinError, setPinError]           = useState(false);
  const [isCloudSyncing, setIsCloudSyncing] = useState(true);
  const hospitalIdsForStatus = Object.keys(HOSPITALS).sort().join('|');

  useEffect(() => {
    let cancelled = false;
    async function loadHospitalData() {
      const synced = await pullAllFromCloud();
      const [h1Docs, h2Docs] = await Promise.all([
        pullDoctorStatusFromCloud('H1'),
        pullDoctorStatusFromCloud('H2'),
      ]);
      if (cancelled) return;
      if (h1Docs) setDoctors(h1Docs);
      if (h2Docs) setH2Doctors(h2Docs);

      const customHids = Object.keys(HOSPITALS).filter(hid => hid !== 'H1' && hid !== 'H2');
      const results = await Promise.all(
        customHids.map(async hid => ({
          hid,
          docs: await pullDoctorStatusFromCloud(hid),
        }))
      );
      if (cancelled) return;
      if (results.length > 0) {
        const map = {};
        results.forEach(({ hid, docs }) => {
          const list = docs ?? HOSPITALS[hid]?.doctors ?? [];
          const seen = new Set();
          map[hid] = list.filter(d => {
            const key = d.id || `${d.name?.toLowerCase().trim()}_${d.deptId}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          });
          if (HOSPITALS[hid]) HOSPITALS[hid].doctors = map[hid];
        });
        setCustomDoctors(prev => ({ ...prev, ...map }));
      }

      if (synced) {
        const state = getInitialState();
        setScreen(state.screen);
        setLocation(state.location);
        setDestination(state.destination);
      }
      setIsCloudSyncing(false);
    }

    loadHospitalData().catch(error => {
      console.error('Could not load hospital data:', error);
      if (!cancelled) setIsCloudSyncing(false);
    });

    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (isCloudSyncing) return undefined;
    const hospitalIds = hospitalIdsForStatus ? hospitalIdsForStatus.split('|') : [];
    const unsubscribe = hospitalIds.map(hospitalId =>
      subscribeDoctorStatus(hospitalId, updatedDoctors => {
        if (hospitalId === 'H1') setDoctors(updatedDoctors);
        else if (hospitalId === 'H2') setH2Doctors(updatedDoctors);
        else setCustomDoctors(prev => ({ ...prev, [hospitalId]: updatedDoctors }));
      })
    );
    return () => unsubscribe.forEach(stopListening => stopListening());
  }, [hospitalIdsForStatus, isCloudSyncing]);

  if (isCloudSyncing) {
    return (
      <div style={{ display: 'flex', height: '100vh', width: '100vw', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: '#0f172a', color: '#fff', gap: 16 }}>
        <div style={{ width: 40, height: 40, border: '4px solid #0077B6', borderTopColor: 'transparent', borderRadius: '50%', animation: 'spin 1s linear infinite' }} />
        <p style={{ fontWeight: 600, letterSpacing: '0.05em' }}>Syncing cloud data...</p>
      </div>
    );
  }

  const locationHospitalId = getHospitalIdForLocation(currentLocation);

  function handlePinSubmit(e) {
    e.preventDefault();
    const roleData = ADMIN_ROLES[selectedRole];
    if (roleData && pinInput === roleData.pin) {
      setAdminRole(roleData.role);
      setAdminHospitalId(roleData.hospitalId);
      setShowPinModal(false);
      setScreen('admin');
      setPinError(false);
    } else {
      setPinError(true);
    }
  }

  function handleLocationScanned(loc)    { setLocation(loc); setScreen('select'); }
  function handleDestinationSelected(d)  { setDestination(d); setScreen('navigate'); }
  function handleAiDestinationSelect(d)  {
    if (!currentLocation) return;
    setDestination(d);
    setScreen('navigate');
  }

  // Update doctor status — routes to correct hospital's state
  function handleUpdateDoctorStatus(docId, status, hospitalId) {
    if (hospitalId === 'H1') {
      setDoctors(prev => {
        const next = prev.map(doc => doc.id === docId ? { ...doc, status } : doc);
        pushDoctorStatusToCloud('H1', next);
        return next;
      });
    } else if (hospitalId === 'H2') {
      setH2Doctors(prev => {
        const next = prev.map(doc => doc.id === docId ? { ...doc, status } : doc);
        pushDoctorStatusToCloud('H2', next);
        return next;
      });
    } else {
      // Custom hospital (H3, H4, …)
      setCustomDoctors(prev => {
        const current = prev[hospitalId] || HOSPITALS[hospitalId]?.doctors || [];
        const next = current.map(doc => doc.id === docId ? { ...doc, status } : doc);
        pushDoctorStatusToCloud(hospitalId, next);
        if (HOSPITALS[hospitalId]) {
          HOSPITALS[hospitalId].doctors = next;
          saveCustomHospitals();
          pushHospitalsToCloud();
        }
        return { ...prev, [hospitalId]: next };
      });
    }
  }

  // Add new doctor to a hospital (persisted to Firestore)
  function handleAddDoctor(hospitalId, newDoctor) {
    if (hospitalId === 'H1') {
      setDoctors(prev => {
        if (prev.some(d => d.id === newDoctor.id || (d.name?.toLowerCase().trim() === newDoctor.name?.toLowerCase().trim() && d.deptId === newDoctor.deptId))) {
          return prev;
        }
        const next = [...prev, newDoctor];
        pushDoctorStatusToCloud('H1', next);
        return next;
      });
    } else if (hospitalId === 'H2') {
      setH2Doctors(prev => {
        if (prev.some(d => d.id === newDoctor.id || (d.name?.toLowerCase().trim() === newDoctor.name?.toLowerCase().trim() && d.deptId === newDoctor.deptId))) {
          return prev;
        }
        const next = [...prev, newDoctor];
        pushDoctorStatusToCloud('H2', next);
        return next;
      });
    } else {
      setCustomDoctors(prev => {
        const rawList = prev[hospitalId] || HOSPITALS[hospitalId]?.doctors || [];
        // Deduplicate existing list first
        const seen = new Set();
        const cleaned = rawList.filter(d => {
          const k = d.id || `${d.name?.toLowerCase().trim()}_${d.deptId}`;
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });

        // Do not add if already present
        if (cleaned.some(d => d.id === newDoctor.id || (d.name?.toLowerCase().trim() === newDoctor.name?.toLowerCase().trim() && d.deptId === newDoctor.deptId))) {
          return { ...prev, [hospitalId]: cleaned };
        }

        const next = [...cleaned, newDoctor];
        pushDoctorStatusToCloud(hospitalId, next);
        if (HOSPITALS[hospitalId]) {
          HOSPITALS[hospitalId].doctors = next;
          saveCustomHospitals();
          pushHospitalsToCloud();
        }
        return { ...prev, [hospitalId]: next };
      });
    }
  }

  // Delete doctor from a hospital (persisted to Firestore)
  function handleDeleteDoctor(hospitalId, docId) {
    if (hospitalId === 'H1') {
      setDoctors(prev => {
        const next = prev.filter(d => d.id !== docId);
        pushDoctorStatusToCloud('H1', next);
        return next;
      });
    } else if (hospitalId === 'H2') {
      setH2Doctors(prev => {
        const next = prev.filter(d => d.id !== docId);
        pushDoctorStatusToCloud('H2', next);
        return next;
      });
    } else {
      setCustomDoctors(prev => {
        const rawList = prev[hospitalId] || HOSPITALS[hospitalId]?.doctors || [];
        const target = rawList.find(d => d.id === docId);
        const next = rawList.filter(d => {
          if (d.id === docId) return false;
          // Also clean up any duplicate with identical name and department
          if (target && d.name?.toLowerCase().trim() === target.name?.toLowerCase().trim() && d.deptId === target.deptId) return false;
          return true;
        });
        pushDoctorStatusToCloud(hospitalId, next);
        if (HOSPITALS[hospitalId]) {
          HOSPITALS[hospitalId].doctors = next;
          saveCustomHospitals();
          pushHospitalsToCloud();
        }
        return { ...prev, [hospitalId]: next };
      });
    }
  }

  // Add department to a hospital (persisted to Firestore)
  function handleAddDepartment(hospitalId, newDept) {
    if (HOSPITALS[hospitalId]) {
      if (!HOSPITALS[hospitalId].departments) {
        HOSPITALS[hospitalId].departments = [];
      }
      HOSPITALS[hospitalId].departments = [...HOSPITALS[hospitalId].departments, newDept];
      if (hospitalId === 'H1' || hospitalId === 'H2') {
        saveBuiltinDepartments();
      } else {
        saveCustomHospitals();
      }
      pushHospitalsToCloud();
      refreshData();
    }
  }

  function handleScanAgain() {
    if (window.history.pushState) {
      const clean = window.location.protocol + '//' + window.location.host + window.location.pathname;
      window.history.pushState({ path: clean }, '', clean);
    }
    setLocation(null); setDestination(null); setScreen('scan');
  }

  return (
    <div className={`app-shell${screen === 'admin' || (initialState.isAdmin && showPinModal) ? ' admin-shell' : ''}`}>
      {/* Header */}
      <header className="app-header" role="banner">
        <div className="header-inner" style={{ justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div className="header-logo" aria-hidden="true">🏥</div>
            <div className="header-brand">
              <h1>ArogyaNav</h1>
              <p>Smart Indoor Navigation</p>
            </div>
          </div>


        </div>

        {/* Sub-header */}
        {(() => {
          // Resolve which hospital info to show
          let activeHospitalInfo = null;
          if (adminHospitalId) {
            activeHospitalInfo = HOSPITALS[adminHospitalId]?.info;
          } else if (locationHospitalId) {
            activeHospitalInfo = HOSPITALS[locationHospitalId]?.info;
          }

          if (activeHospitalInfo) {
            return (
              <div style={{
                marginTop: 10, paddingTop: 8, borderTop: '1px solid rgba(255,255,255,0.2)',
                display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '0.76rem',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                  <span>📍 {activeHospitalInfo.name} ({activeHospitalInfo.campus})</span>
                </div>
                <div style={{ display: 'flex', gap: 10 }}>
                  {activeHospitalInfo.mapsLink && (
                    <a href={activeHospitalInfo.mapsLink} target="_blank" rel="noopener noreferrer"
                      style={{ color: '#fff', textDecoration: 'underline', opacity: 0.9, display: 'flex', alignItems: 'center', gap: 3 }}>
                      Google Maps <ExternalLink size={10} />
                    </a>
                  )}
                  {activeHospitalInfo.osmLink && (
                    <a href={activeHospitalInfo.osmLink} target="_blank" rel="noopener noreferrer"
                      style={{ color: '#fff', textDecoration: 'underline', opacity: 0.9, display: 'flex', alignItems: 'center', gap: 3 }}>
                      OSM <ExternalLink size={10} />
                    </a>
                  )}
                </div>
              </div>
            );
          }

          // Generic label for public before scanning / super admin
          return (
            <div style={{
              marginTop: 10, paddingTop: 8, borderTop: '1px solid rgba(255,255,255,0.2)',
              display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '0.76rem',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, opacity: 0.85 }}>
                <span>🏥 Multi-Hospital Indoor Navigation Platform</span>
              </div>
              <div style={{ opacity: 0.7, fontSize: '0.72rem' }}>
                {Object.values(HOSPITALS).map(h => h.info.campus.split(',').pop().trim()).join(' · ')}
              </div>
            </div>
          );
        })()}
      </header>

      <StepBar currentStep={screen} />

      <main id="main-content" style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflowY: 'auto', overflowX: 'hidden' }}>
        {screen === 'scan'     && !showPinModal && <QrScannerView onLocationScanned={handleLocationScanned} />}
        {screen === 'scan'     && showPinModal  && <div style={{ flex: 1, background: '#f8fafc' }} />}
        {screen === 'select'   && (() => {
          // Determine which hospital this location belongs to.
          // First try the HOSPITALS registry (populated from Firestore + rehydration).
          // Fallback: scan every custom hospital's saved map graph for the node id.
          let activeHid = locationHospitalId || 'H1';
          if (currentLocation) {
            if (!locationHospitalId) {
              // Fallback: check map graphs for custom hospitals
              const customHid = Object.keys(HOSPITALS)
                .filter(id => id !== 'H1' && id !== 'H2')
                .find(id => {
                  const graph = mapGraphStore.loadGraph(id);
                  return Object.values(graph.floors || {}).some(floor =>
                    Object.values(floor.nodes || {}).some(
                      n => n.id === currentLocation.id || n.qrCode === currentLocation.id
                    )
                  );
                });
              if (customHid) activeHid = customHid;
            }
          }
          const activeDepts = getEffectiveDepartments(activeHid);
          const activeDoctors =
            activeHid === 'H1' ? doctors
            : activeHid === 'H2' ? h2Doctors
            : (customDoctors[activeHid] || HOSPITALS[activeHid]?.doctors || []);
          return (
            <DestinationView
              hospitalId={activeHid}
              currentLocation={currentLocation}
              onDestinationSelected={handleDestinationSelected}
              departments={activeDepts}
              doctors={activeDoctors}
            />
          );
        })()}
        {screen === 'navigate' && (() => {
          let activeHid = locationHospitalId || 'H1';
          if (currentLocation) {
            if (!locationHospitalId) {
              const customHid = Object.keys(HOSPITALS)
                .filter(id => id !== 'H1' && id !== 'H2')
                .find(id => {
                  const graph = mapGraphStore.loadGraph(id);
                  return Object.values(graph.floors || {}).some(floor =>
                    Object.values(floor.nodes || {}).some(
                      n => n.id === currentLocation.id || n.qrCode === currentLocation.id
                    )
                  );
                });
              if (customHid) activeHid = customHid;
            }
          }
          return (
            <NavigationView
              hospitalId={activeHid}
              currentLocation={currentLocation}
              destination={destination}
              departments={getEffectiveDepartments(activeHid)}
              onScanAgain={handleScanAgain}
            />
          );
        })()}
        {screen === 'admin'    && (
          <AdminView
            adminRole={adminRole}
            adminHospitalId={adminHospitalId}
            doctors={doctors}
            h2Doctors={h2Doctors}
            customDoctors={customDoctors}
            onUpdateDoctorStatus={handleUpdateDoctorStatus}
            onAddDoctor={handleAddDoctor}
            onDeleteDoctor={handleDeleteDoctor}
            onAddDepartment={handleAddDepartment}
            onBackToApp={() => {
              setAdminRole(null);
              setAdminHospitalId(null);
              setLocation(null);
              setDestination(null);
              setScreen('scan');
              if (window.location.pathname.startsWith('/admin') && window.history.pushState) {
                const clean = window.location.protocol + '//' + window.location.host + '/';
                window.history.pushState({ path: clean }, '', clean);
              }
            }}
          />
        )}
      </main>

      {locationHospitalId && (
        <AiChatbot
          key={locationHospitalId}
          currentLocation={currentLocation}
          hospitalId={locationHospitalId}
          onSelectDestination={handleAiDestinationSelect}
          doctors={[...doctors, ...h2Doctors, ...Object.values(customDoctors).flat()]}
        />
      )}

      {/* Admin Login Modal */}
      {showPinModal && (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 99999,
          background: 'rgba(15,23,42,0.8)', backdropFilter: 'blur(4px)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
        }}>
          <div style={{
            background: 'white', borderRadius: 20, maxWidth: 440, width: '100%', padding: 24,
            boxShadow: '0 25px 50px -12px rgba(0,0,0,0.3)',
            display: 'flex', flexDirection: 'column', gap: 16,
          }}>
            {/* Icon + Title */}
            <div style={{ textAlign: 'center' }}>
              <div style={{
                width: 56, height: 56, borderRadius: '50%',
                background: 'linear-gradient(135deg, #0f172a, #0077B6)',
                margin: '0 auto 12px', display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>
                <ShieldAlert size={28} color="#fff" />
              </div>
              <h3 style={{ margin: 0, fontSize: '1.2rem', fontWeight: 800, color: '#0f172a' }}>Admin Login</h3>
              <p style={{ margin: '4px 0 0', fontSize: '0.82rem', color: '#64748b' }}>
                Select your role and enter the PIN
              </p>
              <p className="demo-auth-notice">
                Demo-only access control. This PIN does not secure production data.
              </p>
            </div>

            {/* Role selector — dynamic vertical list */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: '220px', overflowY: 'auto', paddingRight: 4 }}>
              {Object.keys(ADMIN_ROLES).map(roleId => {
                const r = ADMIN_ROLES[roleId];
                const isSuper = r.role === 'super';
                const rId = roleId;
                const icon = isSuper ? '🛡️' : '🏥';
                const desc = isSuper ? 'All Hospitals · Map & QR' : (HOSPITALS[r.hospitalId]?.info?.campus || 'New Hospital');
                
                return (
                  <button
                    key={rId}
                    type="button"
                    onClick={() => { setSelectedRole(rId); setPinError(false); setPinInput(''); }}
                    style={{
                      flex: 1, padding: '10px 12px', borderRadius: 12, cursor: 'pointer', textAlign: 'left',
                      border: selectedRole === rId ? `2px solid ${r.color}` : '2px solid #e2e8f0',
                      background: selectedRole === rId ? `${r.color}11` : '#f8fafc',
                      color: selectedRole === rId ? r.color : '#64748b',
                      transition: 'all 0.15s',
                      display: 'flex', alignItems: 'center', gap: 12
                    }}
                  >
                    <div style={{ fontSize: '1.5rem' }}>{icon}</div>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: '0.85rem' }}>{r.label}</div>
                      <div style={{ fontSize: '0.7rem', opacity: 0.8, marginTop: 2 }}>{desc}</div>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* PIN form */}
            <form onSubmit={handlePinSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <input
                type="password"
                maxLength={6}
                value={pinInput}
                autoFocus
                onChange={e => { setPinInput(e.target.value); setPinError(false); }}
                placeholder={
                  selectedRole === 'super' ? 'Enter Super Admin PIN' :
                  `Enter PIN for ${HOSPITALS[selectedRole]?.info?.campus || 'Hospital'}`
                }
                style={{
                  padding: '12px 16px', fontSize: '1.2rem', textAlign: 'center',
                  letterSpacing: '0.3em', borderRadius: 12, outline: 'none',
                  border: pinError ? '2px solid #ef476f' : '2px solid #cbd5e1',
                }}
              />
              {pinError && (
                <p style={{ margin: 0, color: '#ef476f', fontSize: '0.78rem', fontWeight: 700, textAlign: 'center' }}>
                  Incorrect PIN. Please try again.
                </p>
              )}
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn btn-ghost"
                  onClick={() => {
                    setShowPinModal(false);
                    if (window.location.pathname.startsWith('/admin') && window.history.pushState) {
                      const clean = window.location.protocol + '//' + window.location.host + '/';
                      window.history.pushState({ path: clean }, '', clean);
                    }
                  }}
                  style={{ flex: 1, padding: 12, fontSize: '0.88rem' }}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary"
                  disabled={!pinInput.trim()}
                  style={{ flex: 1, padding: 12, fontSize: '0.88rem' }}>
                  Login
                </button>
              </div>
            </form>


          </div>
        </div>
      )}
    </div>
  );
}
