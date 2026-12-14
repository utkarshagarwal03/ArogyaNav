import { useRef, useEffect, useState, useCallback } from 'react';
import { HOSPITALS } from '../data/hospitalData';
import { Camera, CheckCircle, AlertCircle, Info, QrCode } from 'lucide-react';

// Unified lookup across all hospitals
function getAllLocations() {
  const locs = {};
  Object.values(HOSPITALS).forEach(h => {
    if (h.locations) Object.assign(locs, h.locations);
  });
  return locs;
}

export default function QrScannerView({ onLocationScanned }) {
  const [feedback, setFeedback]       = useState(null);
  const [scanning, setScanning]       = useState(false);
  const [cameraError, setCameraError] = useState(null);

  // Track whether a scan is already in progress (prevents double-fire)
  const scannedRef  = useRef(false);
  // Hold the Html5Qrcode instance for cleanup
  const scannerRef  = useRef(null);
  const scanTimeoutRef = useRef(null);
  const cameraSupported = !!navigator.mediaDevices?.getUserMedia;
  const fallbackMessage = 'Camera access requires HTTPS or localhost on mobile. Use Demo mode below.';

  // ─── Core scan handler ────────────────────────────────────────────────
  const handleScan = useCallback((rawText) => {
    scannedRef.current = true;

    let locId = rawText.trim();
    // Support URL QR codes (e.g. https://arogyanav.app/?loc=LOC-A1)
    if (locId.includes('?') || locId.startsWith('http')) {
      try {
        const parsedUrl = new URL(locId.startsWith('http') ? locId : `http://dummy.com/${locId}`);
        const extracted = parsedUrl.searchParams.get('loc') || parsedUrl.searchParams.get('from') || parsedUrl.searchParams.get('location');
        if (extracted) locId = extracted;
      } catch (e) {
        console.warn('Could not parse scanned URL:', e);
      }
    }

    const allLocs = getAllLocations();
    const location = allLocs[locId];
    if (location) {
      setFeedback({ type: 'success', message: `📍 Detected: ${location.name}` });
      // Wait briefly so user can see the success state, then navigate
      scanTimeoutRef.current = setTimeout(() => {
        onLocationScanned(location);
      }, 800);
    } else {
      setFeedback({ type: 'error', message: 'Invalid QR code. Please scan a valid ArogyaNav tag.' });
      scanTimeoutRef.current = setTimeout(() => {
        scannedRef.current = false;
        setFeedback(null);
      }, 2500);
    }
  }, [onLocationScanned]);

  useEffect(() => {
    let mounted = true;
    let scanner = null;
    let stopPromise = null;

    function stopScanner() {
      if (!scanner || stopPromise || !scanner.isScanning) return stopPromise;
      stopPromise = scanner.stop().catch(err => {
        console.warn('Could not stop QR scanner:', err);
      });
      return stopPromise;
    }

    if (!cameraSupported) return undefined;

    import('html5-qrcode').then(({ Html5Qrcode }) => {
      if (!mounted) return;
      try {
        const scannerElement = document.getElementById('arogyanav-qr-reader');
        if (!scannerElement) return;

        scanner = new Html5Qrcode('arogyanav-qr-reader');
        scannerRef.current = scanner;

        const qrboxFunction = (viewfinderWidth, viewfinderHeight) => {
          const minEdge = Math.min(viewfinderWidth, viewfinderHeight);
          const boxSize = Math.min(Math.floor(minEdge * 0.7), minEdge);
          return { width: boxSize, height: boxSize };
        };

        scanner.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: qrboxFunction },
          decodedText => {
            if (!scannedRef.current) handleScan(decodedText);
          },
          () => {}
        ).then(() => {
          if (mounted) {
            setScanning(true);
          } else {
            return stopScanner();
          }
        }).catch(err => {
          console.warn('Camera unavailable:', err?.message || err);
          if (mounted) {
            setCameraError('Camera access denied or unavailable. Use Demo mode or Google Lens testing below.');
          }
        });
      } catch (err) {
        console.warn('Scanner init error:', err?.message || err);
        if (mounted) {
          setCameraError('Could not initialise the scanner. Use Demo mode below.');
        }
      }
    }).catch(err => {
      console.warn('Module load error:', err);
      if (mounted) {
        setCameraError('Scanner module failed to load. Use Demo mode below.');
      }
    });

    return () => {
      mounted = false;
      if (scanTimeoutRef.current) clearTimeout(scanTimeoutRef.current);
      if (scannerRef.current) {
        const activeScanner = scannerRef.current;
        scannerRef.current = null;
        if (scanner === activeScanner) stopScanner();
      }
    };
  }, [cameraSupported, handleScan]);

  function handleDemoScan() {
    if (scannedRef.current) return;
    handleScan('LOC-A1');
  }

  const showPlaceholder = !!cameraError || !cameraSupported;

  return (
    <div className="view">
      {/* Title */}
      <div>
        <h2 className="view-title">Scan Your Location</h2>
        <p className="view-subtitle">
          Point your camera at an ArogyaNav QR tag, or scan using Google Lens on your phone.
        </p>
      </div>

      {/* Camera feed — or placeholder when camera is unavailable */}
      <div
        className="scanner-wrapper"
        style={showPlaceholder ? {
          background: 'linear-gradient(160deg, #0a1929, #0d2d4a)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          flexDirection: 'column', gap: 16, minHeight: 280,
        } : {}}
      >
        {!showPlaceholder ? (
          <>
            <div id="arogyanav-qr-reader" style={{ width: '100%', height: '100%' }} />
            <div className="scanner-overlay">
              <div className="scanner-frame">
                <span />
                <div className="scan-line" />
              </div>
            </div>
          </>
        ) : (
          <div style={{
            display: 'flex', flexDirection: 'column', alignItems: 'center',
            gap: 14, padding: 28, textAlign: 'center',
          }}>
            <div style={{
              width: 80, height: 80, borderRadius: '50%',
              background: 'rgba(144,224,239,0.12)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
              <QrCode size={40} color="#90E0EF" />
            </div>
            <p style={{ color: '#90E0EF', fontSize: '1rem', fontWeight: 700 }}>
              Camera Unavailable
            </p>
            <p style={{ color: 'rgba(255,255,255,0.5)', fontSize: '0.82rem', lineHeight: 1.5 }}>
              {cameraError || fallbackMessage}
            </p>
          </div>
        )}
      </div>

      {/* "Align code" tip when live camera is running */}
      {scanning && !feedback && (
        <p className="scanner-tip">🔍 Align the QR code within the frame</p>
      )}

      {/* Camera error banner */}
      {cameraError && (
        <div className="scan-feedback error">
          <AlertCircle size={20} style={{ flexShrink: 0 }} />
          <span style={{ fontSize: '0.85rem' }}>{cameraError}</span>
        </div>
      )}

      {/* Scan result (success / invalid) */}
      {feedback && (
        <div className={`scan-feedback ${feedback.type}`}>
          {feedback.type === 'success'
            ? <CheckCircle size={22} />
            : <AlertCircle size={22} />}
          <span>{feedback.message}</span>
        </div>
      )}

      {/* Info tip + Demo buttons */}
      <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div className="scan-feedback info" style={{ fontSize: '0.82rem', padding: '12px 14px' }}>
          <Info size={18} style={{ flexShrink: 0 }} />
          <span>Scan any wall QR tag in the hospital corridors, lifts, or entrance to detect your position.</span>
        </div>

        <div className="scan-demo-actions" style={{ display: 'flex', gap: 8 }}>
          <button
            className="btn btn-primary pulse"
            onClick={handleDemoScan}
            id="demo-scan-btn"
            style={{ flex: 1, fontSize: '0.82rem' }}
            aria-label="Simulate a Manipal Hospital QR code scan"
          >
            <Camera size={18} />
            Demo: Manipal Hospital
          </button>
          <button
            className="btn btn-primary"
            onClick={() => { if (!scannedRef.current) handleScan('H2-LOC-A1'); }}
            style={{ flex: 1, fontSize: '0.82rem', background: '#059173' }}
            aria-label="Simulate an Apollo Hospital QR code scan"
          >
            <Camera size={18} />
            Demo: Apollo Hospital
          </button>
        </div>
      </div>
    </div>
  );
}
